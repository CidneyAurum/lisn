import { backendFor, retired } from '../../../shared/sourcePolicy'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Song, SongOrigin, SourceProvider } from './spi'
import { PLAYBACK_BUDGET_MS, routeKey, type PlaybackOptions, type Route } from '../../../shared/playback'

export interface Resolution extends Route { url: string; resourceId: string; hasAlternative?: boolean }
export interface ResolveOptions extends Partial<PlaybackOptions> {
  pinnedProviderId?: string | null
  signal?: AbortSignal
  hedgeMs?: number
  perAttemptMs?: number
}
export interface Attempt { p: SourceProvider; origin: SongOrigin; route: Route; song: Song }
const context = new AsyncLocalStorage<AbortSignal>()

/** 把本轮取消传到插件内部的 fetch，不干扰并行的搜索、歌词或下载。 */
export function networkSignal(other?: AbortSignal | null): AbortSignal | undefined {
  const signal = context.getStore()
  return signal && other ? AbortSignal.any([signal, other]) : signal ?? other ?? undefined
}

export function resourceId(url: string): string {
  return createHash('sha256').update(url).digest('base64url')
}

/** 有限候选按源分组，避免同一插件的两个音质抢占全部并发槽位。 */
export function plan(providers: SourceProvider[], song: Song, chain: string[], options: ResolveOptions): Attempt[][] {
  const exclude = new Set(options.exclude)
  const excludeProviders = new Set(options.excludeProviders)
  const groups: Attempt[][] = []
  const now = Date.now()
  const rank = (p: SourceProvider) => {
    if (options.preferReliable === false || options.pinnedProviderId) return 0
    const h = p.health
    if (h.lastPlaybackFailureKind === 'notice' && h.lastPlaybackFailure &&
      h.lastPlaybackFailure >= (h.lastPlaybackOk ?? 0) && now - h.lastPlaybackFailure < 300_000) return 3
    if (h.lastPlaybackFailure && h.lastPlaybackFailure > (h.lastPlaybackOk ?? 0) && now - h.lastPlaybackFailure < 60_000) {
      return h.lastPlaybackFailureKind === 'format' ? 2 : 1
    }
    if (h.lastPlaybackOk && now - h.lastPlaybackOk < 600_000) return -2
    return p.caps.canMatchLegacy && song.origins.some(o=>o.providerId===p.id && o.extra?.mfItem) ? -1 : 0
  }
  for (const p of [...providers].sort((a, b) => rank(a) - rank(b))) {
    if (p.caps.metadataOnly || excludeProviders.has(p.id) || retired.has(p.id)) continue
    if (p.health.status === 'disabled' || (options.pinnedProviderId && options.pinnedProviderId !== p.id)) continue
    const group: Attempt[] = []
    const seen = new Set<string>()
    for (const quality of chain) {
      if (!p.caps.qualities.includes(quality)) continue
      // 订阅插件先使用自己的原始条目，缺少时才回查同平台的旧歌单。
      const origins = p.caps.canMatchLegacy ? [...song.origins].sort((a,b) =>
        Number(b.providerId === p.id) - Number(a.providerId === p.id)) : song.origins
      for (const origin of origins) {
        if (origin.platform === 'mg' || !p.caps.platforms.includes(origin.platform as any)) continue
        const supported = p.caps.qualityByPlatform?.[origin.platform]
        if (supported && !supported.includes(quality)) continue
        if (p.kind === 'musicfree-plugin' && !p.caps.canMatchLegacy && (p.id !== origin.providerId || !origin.extra?.mfItem)) continue
        const route = { providerId: p.id, platform: origin.platform, quality }
        const key = routeKey(route)
        const distinct = JSON.stringify([key, origin.songId])
        if (exclude.has(key) || seen.has(distinct)) continue
        seen.add(distinct)
        group.push({ p, origin, route, song })
      }
    }
    if (group.length) groups.push(group)
  }
  if (options.pinnedProviderId || options.preferReliable === false) return groups
  const seenBackends = new Set<string>()
  const independent: Attempt[][] = [], shared: Attempt[][] = []
  for (const group of groups) {
    const key = backendFor(group[0].p.id)
    if (seenBackends.has(key)) shared.push(group)
    else independent.push(group)
    seenBackends.add(key)
  }
  return independent.concat(shared)
}

export async function interruptible<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    Promise.resolve().then(() => { signal.throwIfAborted(); return context.run(signal, run) })
      .then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

/** 先给首选源独占窗口，慢响应时最多两个源同时解析。消费方按真实播放反馈淘汰地址。 */
export async function runPlan(groups: Attempt[][], options: ResolveOptions, deadline: number): Promise<Resolution | null> {
  if (!groups.length) return null
  const controller = new AbortController()
  const combined = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
  const timer = setTimeout(() => controller.abort(new Error('解析超时')), Math.max(1, deadline - Date.now()))
  const unavailable = new Set(options.resources)
  const timeouts: Attempt[] = []
  const cap = options.perAttemptMs ?? 3200
  const worker = async (lag: number): Promise<Resolution> => {
    if (lag) await delay(lag, undefined, { signal: combined })
    while (groups.length && !combined.aborted && Date.now() < deadline) {
      const group = groups.shift()!
      for (const { p, origin, route, song } of group) {
        combined.throwIfAborted()
        const remaining = deadline - Date.now()
        if (remaining <= 0) throw new Error('解析超时')
        const attempt = new AbortController()
        const limit = setTimeout(() => attempt.abort(new Error('解析超时')), Math.min(remaining, cap))
        const signal = AbortSignal.any([combined, attempt.signal])
        try {
          const url = await interruptible(signal, () => p.resolveUrl(origin, route.quality, song))
          const parsed = new URL(url)
          if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) continue
          const id = resourceId(url)
          if (unavailable.has(id)) continue
          return { ...route, url, resourceId: id }
        } catch {
          combined.throwIfAborted()
          // 同一源超时先让出机会，不能让多个低音质重试耗尽预算。
          if (attempt.signal.aborted) {
            timeouts.push({ p, origin, route, song })
            if (groups.length) break
          }
        } finally { clearTimeout(limit) }
      }
    }
    throw new Error('候选已用尽')
  }
  try {
    const hedge = groups.length > 1 && !options.standby && options.preferReliable !== false && !options.pinnedProviderId
    const workers = [worker(0)]
    if (hedge) workers.push(worker(options.hedgeMs ?? 650))
    return await Promise.any(workers)
  } catch {
    combined.throwIfAborted()
    if (timeouts.length) {
      if (!options.standby && options.preferReliable !== false && Date.now() < deadline) {
        const retry = await runPlan([[timeouts[0]]], { ...options, preferReliable: false, signal: combined }, deadline)
        if (retry) return retry
      }
      throw new Error('解析超时')
    }
    return null
  } finally { clearTimeout(timer); controller.abort() }
}

export function resolveDeadline(options: ResolveOptions): number {
  return Date.now() + Math.max(1, Math.min(PLAYBACK_BUDGET_MS, options.remainingMs ?? PLAYBACK_BUDGET_MS))
}
