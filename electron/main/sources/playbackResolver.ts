import { backendFor, retired } from '../../../shared/sourcePolicy'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Song, SongOrigin, SourceProvider } from './spi'
import { PLAYBACK_BUDGET_MS, routeKey, failureScope, type PlaybackOptions, type Route } from '../../../shared/playback'

export interface Resolution extends Route { url: string; localFile?:string; resourceId: string; hasAlternative?: boolean }
export interface ResolveOptions extends Partial<PlaybackOptions> {
  pinnedProviderId?: string | null
  signal?: AbortSignal
  download?: boolean
  hedgeMs?: number
  perAttemptMs?: number
  skipPlatform?:string
  onAccountIssue?: (reason:string, code:number|undefined, fallback:boolean)=>void
  onAttempt?: (info: {provider:string;platform:string;quality:string;outcome:string;elapsed:number;requests:number;statuses:number[];attempts:string[];winner?:string}) => void
}
export interface Attempt { p: SourceProvider; origin: SongOrigin; route: Route; song: Song;
  match?: (signal:AbortSignal) => Promise<SongOrigin | undefined> }
const context = new AsyncLocalStorage<AbortSignal>()
type RequestOutcome='http'|'timeout'|'network'|'cancelled'
interface Metrics {
  attempts:string[]
  results:Map<string,string>
  statuses:number[]
  requests:number
  star:boolean
  expires:number
}
const metrics=new AsyncLocalStorage<Metrics>()

/** Respect the caller's remaining budget and short plugin timeouts. Reserve a slice for the next backend. */
export function scriptWindow(remaining:number,sourceTimeout:number) {
  const available=Math.max(1,Math.trunc(remaining))
  const cap=available>3500?Math.min(4200,Math.round(available*.66)):available
  return Math.max(1,Math.min(cap,Number.isFinite(sourceTimeout)?sourceTimeout:15000))
}

function originLabel(input:string) {
  try {
    const host=new URL(input).hostname.toLowerCase()
    for(const [domain,label] of [['kuwo.cn','kw'],['qq.com','tx'],['music.163.com','wy'],['kugou.com','kg']]){
      if(host===domain||host.endsWith('.'+domain))return label
    }
  }catch{/* Never log untrusted host or URL strings. */}
  return 'other'
}

/** Requests are numbered in dispatch order. A locally aborted fetch never counts as an HTTP 408. */
export function beginSourceRequest(timeout:number, endpoint='') {
  const m=metrics.getStore()
  const index=m?++m.requests:0
  const label=m && index<=12?index+'@'+originLabel(endpoint):''
  const start=Date.now()
  const limit=m?.star?scriptWindow(m.expires-start,timeout):timeout
  if(label)m!.attempts[index-1]=label+':pending'
  return {limit,report:(status:number,outcome:RequestOutcome='http',body?:unknown)=>{
    if(!m||!label)return
    const result=outcome==='http'?String(status):outcome
    m.attempts[index-1]=label+':'+result+'/'+(Date.now()-start)+'ms'
    if(outcome!=='http')return
    if(m.statuses.length<8)m.statuses.push(Number.isFinite(status)?status:0)
    if(!m.star || status<200 || status>=300)return
    // Keep only ephemeral address digests to correlate the winning request; never inspect credentials.
    const value=body as {url?:unknown;data?:{url?:unknown;surl?:unknown}}|undefined
    for(const raw of [body,value?.url,value?.data?.surl,value?.data?.url]){
      if(typeof raw!=='string'||raw.length>8192||!/^https?:\/\//i.test(raw))continue
      const id=resourceId(raw)
      if(!m.results.has(id))m.results.set(id,label)
    }
  }}
}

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
        if (options.choice && (options.choice.providerId!==p.id || options.choice.platform!==origin.platform)) continue
        if (origin.platform === 'mg' || origin.platform===options.skipPlatform || !p.caps.platforms.includes(origin.platform as any)) continue
        const supported = p.caps.qualityByPlatform?.[origin.platform]
        if (supported && !supported.includes(quality)) continue
        if (p.kind === 'musicfree-plugin' && !p.caps.canMatchLegacy && (p.id !== origin.providerId || !origin.extra?.mfItem)) continue
        const route = { providerId: p.id, platform: origin.platform, quality }
        const key = routeKey(route)
        const distinct = JSON.stringify([key, origin.songId])
        if (excludeProviders.has(failureScope(route)) || exclude.has(key) || seen.has(distinct)) continue
        seen.add(distinct)
        group.push({ p, origin, route, song })
      }
    }
    if (p.id === 'lx:pack-xinglan' && group.length && options.preferReliable !== false) {
      // 同一脚本的不同平台有各自的后端。先尝试已有匹配的酷我，保留其他平台。
      const targets = [...new Set(group.map(a => a.origin.platform))].sort((a,b) => Number(b === 'kw') - Number(a === 'kw'))
      for (const target of targets) groups.push(group.filter(a => a.origin.platform === target))
    } else if (group.length) groups.push(group)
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
      for (const [index, { p, origin, route, song, match }] of group.entries()) {
        combined.throwIfAborted()
        const remaining = deadline - Date.now()
        if (remaining <= 0) throw new Error('解析超时')
        const attempt = new AbortController()
        const star = p.id === 'lx:pack-xinglan'
        const attemptCap = star && !options.perAttemptMs ? Math.min(6400,remaining) : cap
        const limit = setTimeout(() => attempt.abort(new Error('解析超时')), Math.min(remaining, attemptCap))
        const started = Date.now()
        const counters:Metrics = { attempts:[],results:new Map(),statuses:[],requests:0,star,
          expires:started+Math.min(remaining,attemptCap) }
        let winner:string|undefined
        let outcome = 'unavailable'
        let matching = !!match
        const signal = AbortSignal.any([combined, attempt.signal])
        try {
          const lookup = match ? AbortSignal.any([signal,AbortSignal.timeout(Math.min(3500,remaining))]) : signal
          const candidate = match ? await interruptible(lookup,()=>match(lookup)) : origin
          if (!candidate || candidate.platform !== route.platform) { outcome = 'no-match'; break }
          matching=false
          const url = await metrics.run(counters, () => interruptible(signal, () => p.resolveUrl(candidate, route.quality, song)))
          const parsed = new URL(url)
          if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) continue
          const id = resourceId(url)
          if(star)winner=counters.results.get(id)??(counters.requests?'unknown':'no-request')
          if (unavailable.has(id)) { outcome='excluded'; continue }
          outcome = 'resolved'
          return { ...route, url, resourceId: id, ...(match ? {crossPlatform:true, note:'同曲匹配'} : {}) }
        } catch {
          combined.throwIfAborted()
          // 同一源超时先让出机会，不能让多个低音质重试耗尽预算。
          if (matching && !attempt.signal.aborted) { outcome='lookup-failed'; break }
          if (attempt.signal.aborted) {
            outcome = 'timeout'
            if (!match) timeouts.push({ p, origin, route, song })
            if (groups.length) break
          }
        } finally {
          clearTimeout(limit)
          if (!combined.aborted) {
            options.onAttempt?.({provider:p.id,platform:String(origin.platform),quality:route.quality,
              outcome,elapsed:Date.now()-started,requests:counters.requests,statuses:[...counters.statuses],
              attempts:[...counters.attempts],winner})
          }
        }
        // 星澜一档会查询多个后端。先给另一平台一次机会，再重试本平台低音质。
        if(star && options.preferReliable!==false && groups.length && group.length>index+1) {
          groups.push(group.slice(index+1))
          break
        }
      }
    }
    throw new Error('候选已用尽')
  }
  try {
    const hedge = groups.length > 1 && !options.standby && options.preferReliable !== false &&
      (!options.pinnedProviderId || options.pinnedProviderId === 'lx:pack-xinglan')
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
