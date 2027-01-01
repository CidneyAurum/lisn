import fs from 'node:fs'
import { createHash } from 'node:crypto'
import catalog from '../../../../shared/lx-catalog.json'
import path from 'node:path'
import { ScriptSlots } from '../scriptSlots'
import { readState, writeState } from '../../stateFiles'
import { LxScriptHost } from './host'
import { retired, blockedScriptURL } from '../../../../shared/sourcePolicy'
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
  reviewedRevision?: string
}

export const DEFAULT_LX_SOURCES: LxSourceEntry[] = [
  {
    id: 'huibq', name: 'Huibq 音源', enabled: true,
    repo: 'Huibq/keep-alive', file: 'render_api.js', branch: 'master',
    rawUrl: 'https://raw.githubusercontent.com/Huibq/keep-alive/master/render_api.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/Huibq/keep-alive@master/render_api.js'
  },
  {
    id: 'qdy', name: '全豆要聚合音源', enabled: true,
    repo: 'pdone/lx-music-source', file: 'qdy/latest.js', branch: 'main',
    rawUrl: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/qdy/latest.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/pdone/lx-music-source@main/qdy/latest.js'
  },
  {
    id: 'changqing', name: '长青 SVIP 音源', enabled: true,
    repo: 'pdone/lx-music-source', file: 'changqing/latest.js', branch: 'main',
    rawUrl: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/changqing/latest.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/pdone/lx-music-source@main/changqing/latest.js'
  },
  {
    id: 'huanyin', name: '幻音音源', enabled: true,
    repo: 'pdone/lx-music-source', file: 'huanyin/latest.js', branch: 'main',
    rawUrl: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/huanyin/latest.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/pdone/lx-music-source@main/huanyin/latest.js'
  },
  {
    id: 'flower', name: '野花音源', enabled: false,
    repo: 'pdone/lx-music-source', file: 'flower/latest.js', branch: 'main',
    rawUrl: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/flower/latest.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/pdone/lx-music-source@main/flower/latest.js'
  },
  {
    id: 'grass', name: '野草音源', enabled: false,
    repo: 'pdone/lx-music-source', file: 'grass/latest.js', branch: 'main',
    rawUrl: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/grass/latest.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/pdone/lx-music-source@main/grass/latest.js'
  },
  {
    id: 'juhe', name: '聚合 API 音源', enabled: true,
    repo: 'pdone/lx-music-source', file: 'juhe/latest.js', branch: 'main',
    rawUrl: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/juhe/latest.js',
    jsdelivrUrl: 'https://fastly.jsdelivr.net/gh/pdone/lx-music-source@main/juhe/latest.js'
  }
]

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
export function buildMusicInfo(origin: SongOrigin, song?: Song): any {
  const raw = origin.extra?.mfItem as Record<string, unknown> | undefined
  const field = (name: string) => {
    const value = raw?.[name]
    return (typeof value === 'string' || typeof value === 'number') && String(value).trim() ? String(value) : undefined
  }
  const mid = origin.platform === 'tx' ? field('songmid') ?? field('mid') ?? origin.songId : origin.songId
  const mi: any = { songmid: mid, source: origin.platform }
  if (origin.platform === 'kg') mi.hash = origin.hash ?? field('hash') ?? origin.songId
  if (origin.platform === 'mg') mi.copyrightId = origin.copyrightId ?? field('copyrightId') ?? origin.songId
  if (song) {
    const id = field('id') ?? origin.songId
    Object.assign(mi, { name: song.name, singer: song.artist, albumName: song.album ?? '', album: song.album ?? '',
      mid, id, songId: id, durationMs: song.durationMs })
    if (origin.platform === 'kw') mi.rid = mid
    if (origin.platform === 'tx') {
      const songid = /^\d+$/.test(id) ? id : undefined
      mi.meta = { mid, songid, qq: { mid, songid } }
      mi.strMediaMid = field('strMediaMid') ?? field('mediaId') ?? mid
    }
  }
  return mi
}

export class LxSourceManager {
  entries: LxSourceEntry[] = []
  private retained: LxSourceEntry[] = []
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
    this.entries = persisted?.entries?.length ? persisted.entries : JSON.parse(JSON.stringify(DEFAULT_LX_SOURCES))
    for (const d of DEFAULT_LX_SOURCES) {
      if (!this.entries.some(e => e.id === d.id)) this.entries.push(JSON.parse(JSON.stringify(d)))
    }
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
    // 退役项不出现在列表、检查更新或运行候选。用户旧配置随文件保留，不删除脚本。
    this.retained = this.entries.filter(entry => retired.has('lx:' + entry.id) || blockedScriptURL(entry.rawUrl))
    this.entries = this.entries.filter(entry => !this.retained.includes(entry))
    this.resolveOrder = persisted?.resolveOrder?.length
      ? persisted.resolveOrder
      : this.entries.filter(e => e.enabled).map(e => 'lx:' + e.id).concat(['gd'])
    this.resolveOrder = this.resolveOrder.filter(id => !retired.has(id))
    this.save()
  }

  private save(): void {
    writeState(this.configPath(), { entries: [...this.entries, ...this.retained], resolveOrder: this.resolveOrder }, 'entries')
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

  /** 已启用且允许自动检查时，只升级与已核对旧快照逐字节一致的 QDY。
   * 自定义文件、已手动回退、已禁用或者网络失败都沿用现有文件。 */
  async refreshReviewedSnapshot(): Promise<boolean> {
    const entry = this.entries.find(e => e.id === 'qdy' && e.enabled && e.repo === 'pdone/lx-music-source')
    const revision = 'd078706ccc26956d9141044c6e5195ba8e833958'
    if (!entry || !this.hosts.has(entry.id) || entry.reviewedRevision === revision) return false
    const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
    const file = path.join(this.dir, 'scripts', 'qdy.js')
    const prior = '213f73232562b528826dd97601e74212b517014e06fd614b28d8d8aa0dda400c'
    try {
      if (hash(fs.readFileSync(file)) !== prior) return false
      const oldHost = this.hosts.get(entry.id)
      const res = await fetch('https://raw.githubusercontent.com/pdone/lx-music-source/' + revision + '/qdy/latest.js',
        { signal: AbortSignal.timeout(8000), redirect: 'error' })
      if (!res.ok) return false
      const code = await res.text()
      if (hash(code) !== 'ee8470a3752be598b1215209b6f4ffd7fd53af67d54a8b458cebe110e5610911' ||
        !entry.enabled || oldHost !== this.hosts.get(entry.id) || hash(fs.readFileSync(file)) !== prior) return false
      await this.install(entry, 'upgrade', code)
      entry.reviewedRevision = revision
      this.save()
      return true
    } catch { return false }
  }

  private async install(entry: LxSourceEntry, action: 'load' | 'upgrade' | 'rollback', verifiedCode?: string): Promise<void> {
    if (retired.has('lx:' + entry.id) || blockedScriptURL(entry.rawUrl)) throw new Error('此来源已归档或下架')
    const host = await this.slots.install(entry.id, action, () => verifiedCode ? Promise.resolve(verifiedCode) : this.fetchScriptCode(entry), async code => {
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
    const platforms = Object.keys(host.sources) as Platform[]
    const qualities = [...new Set(Object.values(host.sources).flatMap(s => s.qualitys ?? []))]
    const self = this
    const provider: SourceProvider = {
      id: 'lx:' + entry.id,
      name: entry.name,
      kind: 'lx-script',
      caps: { platforms, qualities, qualityByPlatform: Object.fromEntries(Object.entries(host.sources).map(([k, v]) => [k, v.qualitys ?? []])), supportsSearch: false },
      health: { status: 'ok', okCount: 0, failCount: 0 },
      async resolveUrl(origin: SongOrigin, quality: string, song?: Song): Promise<string> {
        const h = self.hosts.get(entry.id)
        if (!h) throw new Error('音源未加载: ' + entry.id)
        const t0 = Date.now()
        try {
          const url = await withTimeout(h.resolveMusicUrl(origin.platform, quality, buildMusicInfo(origin, song)), 15000)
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
      if (action === 'rollback' && entry.id === 'qdy') entry.reviewedRevision = 'd078706ccc26956d9141044c6e5195ba8e833958'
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

  setResolveOrder(order: string[]): void { this.resolveOrder = order; this.save() }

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
