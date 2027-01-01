import fs from 'node:fs'
import path from 'node:path'
import { ScriptSlots } from '../scriptSlots'
import { readState, writeState } from '../../stateFiles'
import { MusicFreeHost } from './host'
import { matchSong, reviewedPlugins, trackId, verifyPlugin } from './subscription'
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

/** keep-alive 的 5 个 MusicFree 插件（搜索走各平台官方接口，取流走 Huibq 后端） */
export const DEFAULT_MF_SOURCES: MfSourceEntry[] = [
  {
    id: 'xiaowo', name: '小蜗音乐（酷我）', platform: 'kw', enabled: true,
    file: 'Music_Free/xiaowo.js', repo: 'Huibq/keep-alive', branch: 'master',
    rawUrl: 'https://raw.githubusercontent.com/Huibq/keep-alive/master/Music_Free/xiaowo.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/Huibq/keep-alive@master/Music_Free/xiaowo.js'
  },
  {
    id: 'xiaogou', name: '小蜗·狗（酷狗）', platform: 'kg', enabled: true,
    file: 'Music_Free/xiaogou.js', repo: 'Huibq/keep-alive', branch: 'master',
    rawUrl: 'https://raw.githubusercontent.com/Huibq/keep-alive/master/Music_Free/xiaogou.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/Huibq/keep-alive@master/Music_Free/xiaogou.js'
  },
  {
    id: 'xiaoqiu', name: '小秋音乐（QQ音乐）', platform: 'tx', enabled: true,
    file: 'Music_Free/xiaoqiu.js', repo: 'Huibq/keep-alive', branch: 'master',
    rawUrl: 'https://raw.githubusercontent.com/Huibq/keep-alive/master/Music_Free/xiaoqiu.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/Huibq/keep-alive@master/Music_Free/xiaoqiu.js'
  },
  {
    id: 'xiaoyun', name: '小芸音乐（网易云）', platform: 'wy', enabled: true,
    file: 'Music_Free/xiaoyun.js', repo: 'Huibq/keep-alive', branch: 'master',
    rawUrl: 'https://raw.githubusercontent.com/Huibq/keep-alive/master/Music_Free/xiaoyun.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/Huibq/keep-alive@master/Music_Free/xiaoyun.js'
  },
  {
    id: 'xiaomi', name: '小蜜音乐（咪咕）', platform: 'mg', enabled: true,
    file: 'Music_Free/xiaomi.js', repo: 'Huibq/keep-alive', branch: 'master',
    rawUrl: 'https://raw.githubusercontent.com/Huibq/keep-alive/master/Music_Free/xiaomi.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/Huibq/keep-alive@master/Music_Free/xiaomi.js'
  }
]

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
    this.entries = cfg?.entries?.length ? cfg.entries : JSON.parse(JSON.stringify(DEFAULT_MF_SOURCES))
    for (const d of DEFAULT_MF_SOURCES) {
      if (!this.entries.some(e => e.id === d.id)) this.entries.push(JSON.parse(JSON.stringify(d)))
    }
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

  providerFor(entry: MfSourceEntry): SourceProvider | null {
    const host = this.hosts.get(entry.id)
    if (!host) return null
    const self = this
    const platform = entry.platform as Platform
    const fromSubscription = entry.id.startsWith('sub-') && reviewedPlugins.some(e=>e.id===entry.id)
    const provider: SourceProvider = {
      id: 'mf:' + entry.id,
      name: entry.name,
      kind: 'musicfree-plugin',
      caps: { platforms: [platform], qualities: ['320k', '128k'], supportsSearch: true,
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
        const h = self.hosts.get(entry.id)
        if (!h) throw new Error('插件未加载: ' + entry.id)
        let item = origin.providerId === provider.id ? origin.extra?.mfItem : undefined
        if (!item && fromSubscription && song && platform === origin.platform) {
          const r = await h.searchMusic(song.name+' '+song.artist,1,platform)
          item = matchSong(r.items,origin,song)
        }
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
      getLyric: async (origin: SongOrigin) => {
        const h = self.hosts.get(entry.id)
        const item = (origin.extra as any)?.mfItem
        if (!h || !item) return undefined
        return h.getLyric(item)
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
