import { interruptible, plan, resolveDeadline, runPlan, type ResolveOptions, type Resolution } from './playbackResolver'
import type { PlaybackReport } from '../../../shared/playback'
import { SourceProvider, Song, SongOrigin, withTimeout } from './spi'
import { HttpGenericProvider, HttpSourceConfig } from './http-generic'
import { LxSourceManager } from './lx-runner/manager'
import { MusicFreeManager } from './musicfree/manager'
import { RequestCache } from './requestCache'
import { lyricHasTimeline } from '../../../shared/lrc'

export class ResolveError extends Error {
  constructor(msg: string, public code: 'all-failed' | 'manual-blocked' = 'all-failed') { super(msg) }
}

export type ResolveResult = Resolution

export interface SearchPage {
  songs: Song[]
  hasMore: boolean
  page: number
}

export const QUALITY_CHAIN: Record<string, string[]> = {
  flac: ['flac', '320k', '128k'],
  '320k': ['320k', '128k'],
  '128k': ['128k', '320k']
}

/** 强归一化:去空白/标点、全角转半角、统一大小写,使不同源的同一首歌合并为一条 */
function normText(s: string): string {
  let out = ''
  for (const ch of String(s ?? '')) {
    const code = ch.codePointAt(0)!
    // 全角 ASCII → 半角
    const c = code >= 0xff01 && code <= 0xff5e ? String.fromCodePoint(code - 0xfee0) : ch
    if (/[\s()（）\[\]【】{}·・\-—–_,.、!！?？'"“”‘’:：;；/\|&+*#~^$@%]/.test(c)) continue
    out += c.toLowerCase()
  }
  return out
}

function normalizeKey(name: string, artist: string): string {
  // 歌手只取第一位(跨源常出现 "A/B" vs "A" 的差异)
  const firstArtist = String(artist ?? '').split(/[/、,&]|feat\.?/i)[0]
  return normText(name) + '|' + normText(firstArtist).slice(0, 8)
}

function mergeSongs(target: Map<string, Song>, list: Song[]): number {
  let added = 0
  for (const raw of list) {
    const origins = raw.origins.filter(o => o.platform !== 'mg')
    if (!origins.length && raw.origins.length) continue
    const s = origins.length === raw.origins.length ? raw : { ...raw, origins }
    if (!s?.name) continue
    const key = normalizeKey(s.name, s.artist)
    const found = target.get(key)
    if (found) {
      for (const o of s.origins) {
        if (!found.origins.some(x => x.providerId === o.providerId && x.platform === o.platform && x.songId === o.songId)) found.origins.push(o)
      }
      if (!found.album && s.album) found.album = s.album
      if (!found.durationMs && s.durationMs) found.durationMs = s.durationMs
      if (!found.picUrl && s.picUrl) found.picUrl = s.picUrl
    } else {
      target.set(key, { ...s, key, origins: [...s.origins] })
      added++
    }
  }
  return added
}

export class SourceRegistry {
  providers: SourceProvider[] = []
  mode: 'auto' | 'manual' = 'auto'
  private picCache = new RequestCache<string | undefined>()
  private lyricCache = new RequestCache<string | undefined>()

  constructor(public lx: LxSourceManager, public mf?: MusicFreeManager) {}

  rebuild(httpTemplates: HttpSourceConfig[] = []): void {
    const list: SourceProvider[] = []
    for (const entry of this.lx.entries) {
      if (!entry.enabled) continue
      const p = this.lx.providerFor(entry)
      if (p) list.push(p)
    }
    for (const entry of this.mf?.entries ?? []) {
      if (!entry.enabled) continue
      const p = this.mf?.providerFor(entry)
      if (p) list.push(p)
    }
    for (const t of httpTemplates) {
      const platforms = t.platforms.filter(p => p !== 'mg')
      if (t.enabled !== false && platforms.length) list.push(new HttpGenericProvider({ ...t, platforms }))
    }
    const order = this.lx.resolveOrder ?? []
    list.sort((a, b) => {
      const ia = order.indexOf(a.id); const ib = order.indexOf(b.id)
      return (ia === -1 ? 9999 : ia) - (ib === -1 ? 9999 : ib)
    })
    for (const p of list) {
      const previous = this.providers.find(old => old.id === p.id)
      if (previous) p.health = previous.health
    }
    this.providers = list
    this.picCache.clear()
    this.lyricCache.clear()
  }

  snapshot() {
    return this.providers.map(p => ({ id: p.id, name: p.name, kind: p.kind, caps: p.caps, health: p.health }))
  }

  /**
   * 聚合分页搜索：
   * - GD（wy/kw）：count=75 × pages=N
   * - MusicFree 插件（kw/kg/tx/wy...）：各平台官方接口原生翻页
   * 每次只合并本页，由调用方累计分页，推荐搜索不会污染搜索页。
   */
  async search(keyword: string, page = 1): Promise<SearchPage> {
    const searchers = this.providers.filter(p => p.search && p.health.status !== 'disabled')
    const lists = await Promise.all(searchers.map(p => withTimeout(p.search!(keyword, page), 12000).catch(() => [] as Song[])))
    const mergedSongs = new Map<string, Song>()
    mergeSongs(mergedSongs, lists.flat())
    const songs = [...mergedSongs.values()]
    const totalThisPage = lists.reduce((n, l) => n + l.length, 0)
    // hasMore：本页任一源还有数据（GD 75/页满页视为还有；插件 isEnd 信息在 provider 内部已消化——返回条数>0 即可能还有）
    const hasMore = totalThisPage >= 20
    return { songs, hasMore, page }
  }

  reportPlayback(report: PlaybackReport): void {
    const health = this.providers.find(p => p.id === report.providerId)?.health
    if (!health) return
    if (report.status === 'playing') {
      health.lastPlaybackOk = Date.now()
      health.playbackOk = (health.playbackOk ?? 0) + 1
    } else {
      health.lastPlaybackFailure = Date.now()
      health.lastPlaybackFailureKind = report.kind
      health.playbackFailures = (health.playbackFailures ?? 0) + 1
    }
  }

  async resolveUrl(song: Song, quality: string, opts: ResolveOptions = {}): Promise<ResolveResult> {
    const chain = QUALITY_CHAIN[quality] ?? ['320k', '128k']
    const deadline = resolveDeadline(opts)
    const available = this.providers
    const groups = plan(available, song, chain, opts)
    const candidates = groups.length
    const result = await runPlan(groups, opts, deadline)
    if (result) {
      if (candidates > 1 && !opts.pinnedProviderId && opts.preferReliable !== false) result.hasAlternative = true
      return result
    }
    if (opts.standby) throw new ResolveError('无备用候选')
    if (opts.pinnedProviderId) throw new ResolveError('锁定音源解析失败', 'manual-blocked')
    opts.signal?.throwIfAborted()
    // 兼容旧歌单，只匹配同名、同主唱且时长相近的版本，不能用同名翻唱顶替。
    const gd = available.find(p => p.id === 'gd' && p.health.status !== 'disabled')
    if (gd?.search && !opts.excludeProviders?.includes(gd.id) && song.artist && song.artist !== '未知歌手' && Date.now() < deadline) {
      const time = AbortSignal.timeout(Math.max(1, deadline - Date.now()))
      const signal = opts.signal ? AbortSignal.any([opts.signal, time]) : time
      const hits = await interruptible(signal, () => gd.search!(song.name.trim() + ' ' + song.artist.trim(), 1))
        .catch(() => [] as Song[])
      opts.signal?.throwIfAborted()
      const artist = (s: Song) => normText(s.artist.split(/[/、,&]|feat\.?/i)[0])
      const hit = hits.find(h => normText(h.name) === normText(song.name) && artist(h) === artist(song) &&
        (!h.durationMs || !song.durationMs || Math.abs(h.durationMs - song.durationMs) <= 4000))
      if (hit) {
        const r = await runPlan(plan([gd], hit, chain, opts), opts, deadline)
        if (r) return { ...r, crossPlatform: true, note: '同曲匹配' }
      }
    }
    throw new ResolveError(Date.now() >= deadline ? '解析超时' : '所有音源均无法解析')
  }

  async getPic(song: Song): Promise<string | undefined> {
    if (song.origins.length && song.origins.every(o => o.platform === 'mg')) return undefined
    if (song.picUrl) return song.picUrl
    return this.picCache.get(this.metadataKey(song), () => this.loadPic(song))
  }

  private async loadPic(song: Song): Promise<string | undefined> {
    for (const o of song.origins) {
      if (o.platform === 'mg') continue
      for (const p of this.providers) {
        if (!p.getPic || !p.caps.platforms.includes(o.platform as any) || p.health.status === 'disabled') continue
        try {
          const url = await withTimeout(p.getPic(o, song), 4200)
          if (url) return url
        } catch { /* next */ }
      }
    }
    return undefined
  }

  async getLyric(song: Song): Promise<string | undefined> {
    return this.lyricCache.get(this.metadataKey(song), () => this.loadLyric(song))
  }

  private metadataKey(song: Song): string {
    return JSON.stringify([song.key, song.durationMs, song.album, song.origins.map(o => [o.providerId, o.platform, o.songId])])
  }

  private async loadLyric(song: Song): Promise<string | undefined> {
    if (song.key.startsWith('local:')) return
    const origins = song.origins.filter(o => o.platform !== 'mg')
    const sources = this.providers.filter(p => p.getLyric && p.health.status !== 'disabled')
    const tasks: { provider: SourceProvider; origin: SongOrigin; priority: number }[] = []
    for (const p of sources) {
      const compatible = origins.filter(o => p.caps.platforms.some(platform => platform === o.platform))
      const own = compatible.find(o => o.providerId === p.id)
      if (own) tasks.push({provider:p, origin:own, priority:0})
      if (p.caps.metadataOnly) {
        if (own) continue
        // 跨平台不复用编号，只允许唯一且专辑或时长吻合的同名同歌手记录。
        if (compatible[0]) tasks.push({provider:p, origin:compatible[0], priority:1})
        else if (origins.length && (song.album || song.durationMs) && p.caps.platforms[0]) {
          tasks.push({provider:p, origin:{providerId:'lookup',platform:p.caps.platforms[0],songId:''}, priority:2})
        }
      } else {
        for (const o of compatible) if (o !== own) tasks.push({provider:p,origin:o,priority:1})
      }
    }
    if (!tasks.length) return
    tasks.sort((a,b)=>a.priority-b.priority)
    const gate = new AbortController()
    const timeout = setTimeout(() => gate.abort(), 10_000)
    const worker = async (lag: number) => {
      if (lag) await new Promise<void>(resolve => setTimeout(resolve, lag))
      while (tasks.length && !gate.signal.aborted) {
        const {provider, origin} = tasks.shift()!
        try {
          const text = await interruptible(gate.signal, () => withTimeout(provider.getLyric!(origin,song), 6500))
          if (text && lyricHasTimeline(text) && this.lyricMatchesSong(text, song)) return text
        } catch { /* 下一份匹配记录 */ }
      }
      throw new Error('没有同步歌词')
    }
    try { return await Promise.any(tasks.length > 1 ? [worker(0),worker(280)] : [worker(0)]) }
    catch { return undefined }
    finally { clearTimeout(timeout); gate.abort() }
  }

  /** 歌词质量门:歌名非现场版但歌词头部标注 现场/Live → 视为错版,换源 */
  private lyricMatchesSong(raw: string, song: Song): boolean {
    const n = song.name
    if (/现场|演唱会|live/i.test(n)) return true
    const head = raw.split('\n').slice(0, 6).join('\n')
    // 普通英文歌词里的 live 不是现场版标记。
    return !/(?:现场版|演唱会|[\[(（【]\s*live(?:\s+version)?\s*[\])）】])/i.test(head)
  }

}
