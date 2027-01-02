import { platformId, qqMediaId } from '../../../../shared/trackIdentity'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import catalog from '../../../../shared/lx-catalog.json'
import path from 'node:path'
import { ScriptSlots } from '../scriptSlots'
import { readState, writeState } from '../../stateFiles'
import { LxScriptHost } from './host'
import { retired, blockedScriptURL, excludedPreset, invalidPlaybackPin } from '../../../../shared/sourcePolicy'
import type { Song } from '../spi'
import { SourceProvider, SongOrigin, Platform, markOk, markFail, withTimeout } from '../spi'

export interface LxSourceEntry {
  id: string
  name: string
  rawUrl: string
  jsdelivrUrl?: string
  repo?: string        // GitHub 同步升级：owner/repo
  file?: string        // 仓库内文件路径
  branch?: string
  enabled: boolean
  localVersion?: string
  sha?: string         // 最近一次加载脚本的 commit sha
  remoteDate?: string
}

interface PersistShape {
  entries: LxSourceEntry[]
  resolveOrder: string[]   // URL 解析优先级（provider id 列表）
}

function parseScriptMeta(code: string): { name?: string; version?: string } {
  const m = code.slice(0, 600)
  const name = (m.match(/@name\s+([^\r\n*]+)/) || [])[1]?.trim()
  const version = (m.match(/@version\s+([^\r\n*]+)/) || [])[1]?.trim()
  return { name, version }
}

/** lx musicInfo 字段约定（实测 render_api.js: songId = musicInfo.hash ?? musicInfo.songmid） */
export function buildMusicInfo(origin: SongOrigin, song?: Song, quality = '128k'): any {
  const raw = origin.extra?.mfItem as Record<string, unknown> | undefined
  const field = (name: string) => {
    const value = raw?.[name]
    return (typeof value === 'string' || typeof value === 'number') && String(value).trim() ? String(value) : undefined
  }
  const mid = platformId(origin)
  const mi: any = { songmid: mid, source: origin.platform }
  if (origin.platform === 'mg') mi.copyrightId = origin.copyrightId ?? field('copyrightId') ?? origin.songId
  if (origin.platform === 'kg') {
    const native = (raw?._src as any)?.kugou
    const hashName = quality === 'flac' ? 'SQFileHash' : quality === '320k' ? 'HQFileHash' : 'FileHash'
    const value = field(hashName) ?? native?.[hashName] ?? (raw?._types as any)?.[quality]?.hash
    mi.hash = typeof value === 'string' && /^[a-f0-9]{32}$/i.test(value) ? value :
      origin.hash ?? field('hash') ?? field('FileHash') ?? origin.songId
    mi.songmid = field('Audioid') ?? field('audioId') ?? mid
    mi.albumAudioId = field('MixSongID') ?? field('albumAudioId')
  }
  if (song) {
    const numeric = field('songId') ?? field('songid') ?? field('id')
    const seconds = Math.max(0, Math.floor((song.durationMs ?? 0) / 1000))
    if (seconds) {
      mi._interval = seconds
      mi.interval = String(Math.floor(seconds / 60)).padStart(2,'0') + ':' + String(seconds % 60).padStart(2,'0')
    }
    mi.albumId = field('albumId') ?? field('albumid') ?? origin.extra?.albumId
    mi.albumMid = field('albumMid') ?? field('albummid')
    mi.type = quality
    const id = origin.platform === 'wy' ? mid
      : origin.platform === 'tx' && !/^\d+$/.test(numeric ?? '') ? mid : numeric ?? origin.songId
    Object.assign(mi, { name: song.name, singer: song.artist, albumName: song.album ?? '', album: song.album ?? '',
      mid, id, songId: id, durationMs: song.durationMs })
    if (origin.platform === 'kw') { mi.rid = mid; mi.id = mid; mi.songId = mid }
    if (origin.platform === 'tx') {
      const songid = /^\d+$/.test(id) ? id : undefined
      mi.meta = { mid, songid, qq: { mid, songid } }
      mi.strMediaMid = qqMediaId(origin) || mid
    }
  }
  return mi
}

export class LxSourceManager {
  entries: LxSourceEntry[] = []

  resolveOrder: string[] = []
  private slots: ScriptSlots<LxScriptHost>
  get hosts() { return this.slots.active }
  constructor(private dir: string) { this.slots = new ScriptSlots<LxScriptHost>(dir) }

  snapshot() { return this.entries.map(e => ({ ...e, ...this.slots.status(e.id) })) }

  private configPath(): string { return path.join(this.dir, 'lx-config.json') }

  async init(): Promise<void> {
    fs.mkdirSync(path.join(this.dir, 'scripts'), { recursive: true })
    fs.mkdirSync(path.join(this.dir, 'backup'), { recursive: true })
    const persisted = readState<PersistShape>(this.configPath(), 'entries')
    // 旧配置可能只有内置标识，缺失的地址由下面的固定清单恢复。
    this.entries = (persisted?.entries ?? []).filter(e =>
      e && typeof e.id === 'string' && !excludedPreset('lx:' + e.id) &&
      (catalog.some(row=>row.id===e.id) || (typeof e.rawUrl==='string' && !blockedScriptURL(e.rawUrl))))
    for (const row of catalog) {
      const preset: LxSourceEntry = {
        id:row.id, name:row.name, repo:row.repo, file:row.file, branch:row.revision, enabled:false,
        rawUrl:'https://raw.githubusercontent.com/'+row.repo+'/'+row.revision+'/'+row.file,
        jsdelivrUrl:'https://fastly.jsdelivr.net/gh/'+row.repo+'@'+row.revision+'/'+row.file
      }
      const old=this.entries.find(e=>e.id===row.id)
      if (old) Object.assign(old,preset,{enabled:old.enabled})
      else this.entries.push(preset)
    }
    this.resolveOrder = (Array.isArray(persisted?.resolveOrder)?persisted.resolveOrder:[]).filter(id => typeof id==='string' && !invalidPlaybackPin(id))
    this.save()
  }

  private save(): void {
    writeState(this.configPath(), { entries: this.entries, resolveOrder: this.resolveOrder }, 'entries')
  }

  private verify(id: string, code: string): void {
    const reviewed = catalog.find(v=>v.id===id)
    if (reviewed && createHash('sha256').update(code).digest('hex')!==reviewed.sha256) {
      throw new Error('校验失败，未加载新脚本')
    }
  }

  private async fetchScriptCode(entry: LxSourceEntry): Promise<string> {
    const urls = [entry.rawUrl, entry.jsdelivrUrl].filter(Boolean) as string[]
    let lastErr: unknown = null
    for (const u of urls) {
      try {
        const res = await withTimeout(fetch(u, { headers: { 'User-Agent': 'GlassMusic/0.1' }, signal: AbortSignal.timeout(15000) }), 16000)
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const text = await res.text()
        if (text.startsWith('404') || text.length < 40) throw new Error('内容无效')
        this.verify(entry.id,text)
        return text
      } catch (e) { lastErr = e }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
  }

  private async install(entry: LxSourceEntry, action: 'load' | 'upgrade' | 'rollback'): Promise<void> {
    if (retired.has('lx:' + entry.id) || blockedScriptURL(entry.rawUrl)) throw new Error('此来源已归档或下架')
    const host = await this.slots.install(entry.id, action, () => this.fetchScriptCode(entry), async code => {
      this.verify(entry.id,code)
      const meta = parseScriptMeta(code)
      const candidate = new LxScriptHost({ id: entry.id, name: meta.name ?? entry.name, version: meta.version })
      try {
        candidate.run(code)
        await candidate.waitInited(12_000)
        const usable = Object.values(candidate.sources).some(s => Array.isArray(s.qualitys) && s.qualitys.length)
        if (!candidate.requestHandler || !usable) throw new Error('未提供可用的音质或取流接口')
        return candidate
      } catch (e) { candidate.dispose(); throw e }
    })
    entry.localVersion = host.meta.version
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

  providerFor(entry: LxSourceEntry): SourceProvider | null {
    const host = this.hosts.get(entry.id)
    if (!host) return null
    const platforms = Object.keys(host.sources).filter(key => key !== 'mg') as Platform[]
    const qualities = [...new Set(platforms.flatMap(key => host.sources[key].qualitys ?? []))]
    const self = this
    const provider: SourceProvider = {
      id: 'lx:' + entry.id,
      name: entry.name,
      kind: 'lx-script',
      caps: { platforms, qualities, qualityByPlatform: Object.fromEntries(Object.entries(host.sources).map(([k, v]) => [k, v.qualitys ?? []])), supportsSearch: false },
      health: { status: 'ok', okCount: 0, failCount: 0 },
      async resolveUrl(origin: SongOrigin, quality: string, song?: Song): Promise<string> {
        if (origin.platform === 'mg') throw new Error('已停用的平台')
        const h = self.hosts.get(entry.id)
        if (!h) throw new Error('音源未加载: ' + entry.id)
        const t0 = Date.now()
        try {
          const url = await withTimeout(h.resolveMusicUrl(origin.platform, quality, buildMusicInfo(origin, song, quality)), 15000)
          markOk(provider, Date.now() - t0)
          return url
        } catch (e) { markFail(provider, e); throw e }
      },
      test: () => Promise.resolve({ ok: platforms.length > 0, detail: '已加载，平台: ' + platforms.join('/') + '，音质: ' + qualities.join('/') }),
      dispose: () => self.slots.disable(entry.id)
    }
    return provider
  }

  // ---------- GitHub 仓库同步 + 选择性升级 ----------
  async checkUpdates(): Promise<void> {
    for (const entry of this.entries) {
      if (!entry.enabled || retired.has('lx:' + entry.id) || !entry.repo || !entry.file || !entry.branch) continue
      try {
        const u = 'https://api.github.com/repos/' + entry.repo + '/commits?path=' + encodeURIComponent(entry.file) + '&sha=' + entry.branch + '&per_page=1'
        const res = await withTimeout(fetch(u, { headers: { 'User-Agent': 'GlassMusic/0.1', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) }), 11000)
        if (!res.ok) continue
        const arr: any = await res.json()
        if (Array.isArray(arr) && arr[0]) {
          entry.remoteDate = arr[0]?.commit?.committer?.date ?? arr[0]?.commit?.author?.date
        }
      } catch { /* 网络问题静默，下次再查 */ }
    }
    this.save()
  }

  markLoadedSha(id: string, sha: string): void {
    const e = this.entries.find(x => x.id === id)
    if (e) { e.sha = sha; this.save() }
  }

  private async change(id: string, action: 'load' | 'upgrade' | 'rollback') {
    const entry = this.entries.find(e => e.id === id && e.enabled)
    if (!entry) return { ok: false, detail: '请先启用音源' }
    try {
      await this.install(entry, action)
      this.save()
      return { ok: true, detail: action === 'rollback' ? '已恢复上一版本' : '已加载并验证脚本接口' }
    } catch {
      return { ok: false, detail: this.hosts.has(id) ? '更新失败，保留当前音源' : '音源未就绪，请检查脚本或回退' }
    }
  }

  upgrade(id: string) { return this.change(id, 'upgrade') }
  rollback(id: string) { return this.change(id, 'rollback') }
  reload(id: string) { return this.change(id, 'load') }

  setEnabled(id: string, enabled: boolean): void {
    const e = this.entries.find(x => x.id === id)
    if (!e) return
    if (enabled && (retired.has('lx:' + id) || blockedScriptURL(e.rawUrl))) return
    e.enabled = enabled
    if (!enabled) this.slots.disable(id)
    this.save()
  }

  setResolveOrder(order: string[]): void { this.resolveOrder = order.filter(id => !invalidPlaybackPin(id)); this.save() }

  async addCustom(name: string, url: string): Promise<{ ok: boolean; detail: string; id?: string }> {
    if (blockedScriptURL(url)) return { ok: false, detail: '此脚本已由上游归档或下架' }
    if (!/^https:\/\//i.test(url)) return { ok: false, detail: '自定义脚本需使用 HTTPS 地址' }
    const id = 'custom-' + Date.now().toString(36)
    const entry: LxSourceEntry = { id, name: name || '自定义音源', rawUrl: url, enabled: true }
    try {
      await this.install(entry, 'upgrade')
      this.entries.push(entry)
      this.resolveOrder.push('lx:' + id)
      this.save()
      return { ok: true, detail: '已添加并验证脚本接口', id }
    } catch {
      this.slots.disable(id)
      return { ok: false, detail: '脚本下载或初始化失败' }
    }
  }
}
