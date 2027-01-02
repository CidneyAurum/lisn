import { RequestCache } from '../requestCache'
import { excludedPreset } from '../../../../shared/sourcePolicy'
import fs from 'node:fs'
import path from 'node:path'
import { ScriptSlots } from '../scriptSlots'
import { readState, writeState } from '../../stateFiles'
import { MusicFreeHost } from './host'
import { legacyLyricItem, matchSong, publisherStream, reviewedPlugins, trackId, verifyPlugin } from './subscription'
import { SourceProvider, Song, SongOrigin, Platform, markOk, markFail, withTimeout } from '../spi'

export interface MfSourceEntry {
  id: string                 // 插件短 id，如 xiaowo
  name: string               // 显示名，如 小蜗音乐(酷我)
  platform: string           // 映射到统一平台的标识 kw/kg/tx/wy/mg
  file: string               // keep-alive 仓库内路径 Music_Free/xiaowo.js
  repo: string
  branch: string
  rawUrl: string
  jsdelivrUrl: string
  enabled: boolean
  version?: string
  remoteDate?: string
}

interface MfConfig { entries: MfSourceEntry[] }

export class MusicFreeManager {
  entries: MfSourceEntry[] = []
  private slots: ScriptSlots<MusicFreeHost>
  get hosts() { return this.slots.active }
  constructor(private dir: string) { this.slots = new ScriptSlots<MusicFreeHost>(dir, 'mf-') }
  snapshot() { return this.entries.map(e => ({ ...e, ...this.slots.status(e.id) })) }

  private configPath(): string { return path.join(this.dir, 'mf-config.json') }

  async init(): Promise<void> {
    fs.mkdirSync(path.join(this.dir, 'scripts'), { recursive: true })
    const cfg = readState<MfConfig>(this.configPath(), 'entries')
    this.entries = (cfg?.entries ?? []).filter(e => e.platform !== 'mg' && !excludedPreset('mf:' + e.id))
    for (const plugin of reviewedPlugins) {
      const old = this.entries.find(e => e.id === plugin.id)
      if (old) Object.assign(old, plugin, {enabled:old.enabled})
      else this.entries.push({...plugin})
    }
    this.save()
  }

  private save(): void {
    writeState(this.configPath(), { entries: this.entries }, 'entries')
  }

  private async fetchCode(entry: MfSourceEntry): Promise<string> {
    const urls = [entry.rawUrl, entry.jsdelivrUrl].filter(Boolean) as string[]
    let lastErr: unknown = null
    for (const u of urls) {
      try {
        const res = await withTimeout(fetch(u, { headers: { 'User-Agent': 'GlassMusic/0.1' }, signal: AbortSignal.timeout(15000) }), 16000)
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const text = await res.text()
        if (text.length < 40 || text.length > 2*1024*1024) throw new Error('内容无效')
        verifyPlugin(entry.id,text)
        return text
      } catch (e) { lastErr = e }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
  }

  async loadAll(onReady?: () => void): Promise<{ ok: string[]; failed: { id: string; err: string }[] }> {
    const ok: string[] = []
    const failed: { id: string; err: string }[] = []
    const pending = this.entries.filter(e => e.enabled && !this.hosts.has(e.id))
    const worker = async () => {
      while (pending.length) {
        const entry = pending.shift()!
        if (!entry.enabled) continue
        const r = await this.reload(entry.id)
        if (r.ok) ok.push(entry.id)
        else failed.push({ id: entry.id, err: r.detail })
        onReady?.()
      }
    }
    await Promise.all([worker(), worker()])
    return { ok, failed }
  }

  setEnabled(id: string, enabled: boolean): void {
    const e = this.entries.find(x => x.id === id)
    if (!e) return
    e.enabled = enabled
    if (!enabled) this.slots.disable(id)
    this.save()
  }

  async checkUpdates(): Promise<void> {
    for (const entry of this.entries) {
      if (!entry.repo || !entry.enabled) continue
      try {
        const u = 'https://api.github.com/repos/' + entry.repo + '/commits?path=' + encodeURIComponent(entry.file) + '&per_page=1'
        const res = await withTimeout(fetch(u, { headers: { 'User-Agent': 'GlassMusic/0.1', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) }), 11000)
        if (!res.ok) continue
        const arr: any = await res.json()
        if (Array.isArray(arr) && arr[0]) entry.remoteDate = arr[0]?.commit?.committer?.date ?? arr[0]?.commit?.author?.date
      } catch { /* 下次再查 */ }
    }
    this.save()
  }

  private async change(id: string, action: 'load' | 'upgrade' | 'rollback') {
    const entry = this.entries.find(e => e.id === id && e.enabled)
    if (!entry) return { ok: false, detail: '请先启用音源' }
    try {
      const host = await this.slots.install(id, action, () => this.fetchCode(entry), async code => {
        verifyPlugin(id,code)
        const candidate = new MusicFreeHost({ id, name: entry.name })
        try { candidate.load(code); return candidate }
        catch (error) { candidate.dispose(); throw error }
      })
      entry.version = host.plugin?.version
      this.save()
      return { ok: true, detail: action === 'rollback' ? '已恢复上一版本' : '已加载并验证插件接口' }
    } catch {
      return { ok: false, detail: this.hosts.has(id) ? '更新失败，保留当前插件' : '插件未就绪，请检查脚本或回退' }
    }
  }

  upgrade(id: string) { return this.change(id, 'upgrade') }
  rollback(id: string) { return this.change(id, 'rollback') }
  reload(id: string) { return this.change(id, 'load') }

  /** 用户在本曲窗口明确选择。只传当前插件自己检索的条目，不接收账号和私人列表。 */
  async tryPublicTrack(origin:SongOrigin,quality:string) {
    const entry=this.entries.find(e=>e.enabled && 'mf:'+e.id===origin.providerId && e.platform===origin.platform &&
      reviewedPlugins.some(p=>p.id===e.id && p.platform===e.platform))
    const host=entry && this.hosts.get(entry.id)
    const data=origin.extra?.mfItem as Record<string,unknown>|undefined
    if(!entry || !host?.plugin?.getMediaSource || !data || trackId(data,entry.platform)!==origin.songId)return
    if(data.freeTrialInfo || data.isTrial || data.canPlay===false || data.isPreview)return
    const q=quality==='flac'?'super':quality==='320k'?'high':'standard'
    const media=await host.plugin.getMediaSource(structuredClone(data),q)
    if(this.hosts.get(entry.id)!==host || !entry.enabled)return
    return publisherStream(media,entry.platform)
  }

  providerFor(entry: MfSourceEntry): SourceProvider | null {
    const host = this.hosts.get(entry.id)
    if (!host) return null
    const self = this
    const platform = entry.platform as Platform
    const fromSubscription = entry.id.startsWith('sub-') && reviewedPlugins.some(e=>e.id===entry.id)
    // 旧歌单经常只有旧插件的条目。绝不把另一家插件的私有结构直接送去取词。
    const matched = new RequestCache<Record<string, unknown> | undefined>(300_000, 12_000, 128)
    const nativeItem = async (origin: SongOrigin, song?: Song) => {
      const item = origin.extra?.mfItem as Record<string, unknown> | undefined
      if (item && origin.providerId === 'mf:' + entry.id && (!fromSubscription || item._src)) return item
      if (!fromSubscription || !song || !song.name || !song.artist || song.key.startsWith('local:')) return
      const host = self.hosts.get(entry.id)
      if (!host) return
      const key = JSON.stringify([song.key, origin.platform, origin.songId, song.durationMs, song.album])
      return matched.get(key, async () => {
        const r = await host.searchMusic(song.name + ' ' + song.artist, 1, platform)
        return matchSong(r.items, origin, song)
      })
    }
    const provider: SourceProvider = {
      id: 'mf:' + entry.id,
      name: entry.name,
      kind: 'musicfree-plugin',
      caps: { platforms: [platform], qualities: fromSubscription ? [] : ['320k', '128k'], supportsSearch: true, metadataOnly: fromSubscription,
        canMatchLegacy:fromSubscription },
      health: { status: 'ok', okCount: 0, failCount: 0 },
      async search(keyword: string, page: number): Promise<Song[]> {
        const h = self.hosts.get(entry.id)
        if (!h) throw new Error('插件未加载: ' + entry.id)
        const t0 = Date.now()
        try {
          const r = await h.searchMusic(keyword, page, platform)
          markOk(provider, Date.now() - t0)
          const out: Song[] = []
          for (const it of r.items) {
            if (!it?.title && !it?.name) continue
            const name = String(it.title ?? it.name)
            const artist = String(it.artist ?? '未知歌手')
            const origin: SongOrigin = {
              providerId: provider.id, platform,
              songId: trackId(it,platform),
              hash: platform === 'kg' ? trackId(it,platform) : undefined,
              copyrightId: platform === 'mg' ? trackId(it,platform) : undefined,
              extra: { mfItem: it }
            }
            if (!origin.songId) continue
            out.push({
              key: (name + '|' + artist.split('/')[0]).toLowerCase(),
              name, artist,
              album: it.album ? String(it.album) : undefined,
              durationMs: it.duration ? Number(it.duration) * 1000 : undefined,
              origins: [origin],
              picUrl: typeof it.artwork === 'string' ? it.artwork : undefined
            })
          }
          return out
        } catch (e) { markFail(provider, e); return [] }
      },
      async resolveUrl(origin: SongOrigin, quality: string, song?: Song): Promise<string> {
        if (fromSubscription) throw new Error('此插件只负责检索和歌词')
        const h = self.hosts.get(entry.id)
        if (!h) throw new Error('插件未加载: ' + entry.id)
        const item = await nativeItem(origin, song)
        if (!item) throw new Error('缺少与当前曲目匹配的插件条目')
        // MusicFree quality: low=128k standard=192? high=320k super=flac —— 映射到插件语义
        const q = quality === 'flac' ? 'super' : quality === '320k' ? 'high' : 'low'
        const t0 = Date.now()
        try {
          const url = await h.resolveUrl(item, q)
          markOk(provider, Date.now() - t0)
          return url
        } catch (e) { markFail(provider, e); throw e }
      },
      getLyric: async (origin, song) => {
        const h = self.hosts.get(entry.id)
        if (!h) return undefined
        const original = origin.extra?.mfItem as Record<string,unknown> | undefined
        if (fromSubscription && song && origin.platform === platform &&
            (origin.providerId !== provider.id || !original?._src)) {
          const local = legacyLyricItem(origin, song)
          if (local) {
            const lrc = await h.getLyric(local)
            if (lrc) return lrc
          }
        }
        const item = await nativeItem(origin, song)
        return item ? h.getLyric(item) : undefined
      },
      getPic: async (origin, song) => {
        const item = await nativeItem(origin, song)
        return typeof item?.artwork === 'string' ? item.artwork : undefined
      },
      test: async () => {
        try {
          const r = await this.hosts.get(entry.id)!.searchMusic('晴天', 1, platform)
          return { ok: r.items.length > 0, detail: '搜索返回 ' + r.items.length + ' 条' }
        } catch (e) { return { ok: false, detail: String(e) } }
      },
      dispose: () => self.slots.disable(entry.id)
    }
    return provider
  }
}
