import { AccountError } from './neteaseAccount'
import { noticeResponse } from '../../shared/mediaValidation'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { interruptible } from './sources/playbackResolver'
import { write as id3Write } from 'node-id3'
import { SourceRegistry, ResolveError } from './sources/registry'
import { Song, UA } from './sources/spi'
import { SettingsStore } from './settings'

export interface DownloadItem {
  id: string
  name: string
  artist: string
  album?: string
  quality: string
  status: 'waiting' | 'resolving' | 'downloading' | 'completed' | 'failed' | 'cancelled'
  progress: number
  received: number
  total: number
  filePath?: string
  error?: string
  sourceId?: string
  platform?: string
  createdAt: number
}

function sanitizeName(s: string): string {
  return s.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export class DownloadManager {
  queue: DownloadItem[] = []
  private songs = new Map<string, Song>()
  private running = false
  private active = new Map<string, AbortController>()

  constructor(
    private registry: SourceRegistry,
    private settings: SettingsStore,
    private emit: (channel: string, payload: any) => void
  ) {}

  enqueue(song: Song, quality: string): DownloadItem {
    const item: DownloadItem = {
      id: 'dl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      name: song.name, artist: song.artist, album: song.album,
      quality, status: 'waiting', progress: 0, received: 0, total: 0,
      createdAt: Date.now()
    }
    this.songs.set(item.id, song)
    this.queue.unshift(item)   // 最新请求优先
    this.emitList()
    void this.pump()
    return item
  }

  cancel(id: string): void {
    const item = this.queue.find(i => i.id === id)
    if (!item || item.status === 'completed') return
    this.active.get(id)?.abort()
    item.status = 'cancelled'
    this.emitList()
  }

  cancelProvider(providerId:string) {
    for(const item of this.queue) {
      if(!['waiting','resolving','downloading'].includes(item.status))continue
      if(item.sourceId===providerId || this.songs.get(item.id)?.origins.some(o=>o.providerId===providerId)) this.cancel(item.id)
    }
  }

  retry(id: string): void {
    const item = this.queue.find(i => i.id === id)
    if (item && (item.status === 'failed' || item.status === 'cancelled')) {
      item.status = 'waiting'; item.error = undefined; item.progress = 0; item.received = 0
      item.filePath = undefined; item.total = 0
      this.emitList(); void this.pump()
    }
  }

  remove(id: string): void {
    this.active.get(id)?.abort()
    this.queue = this.queue.filter(i => i.id !== id)
    this.songs.delete(id)
    this.emitList()
  }

  clearFinished(): void {
    for (const entry of this.queue) if (['completed', 'failed', 'cancelled'].includes(entry.status)) this.songs.delete(entry.id)
    this.queue = this.queue.filter(i => i.status === 'waiting' || i.status === 'resolving' || i.status === 'downloading')
    this.emitList()
  }

  private emitList(): void {
    this.emit('dl:queue', this.queue)
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (true) {
        const next = this.queue.find(i => i.status === 'waiting')
        if (!next) break
        await this.runOne(next)
        // 节流：免费音源明示"频繁请求会封 IP"（Huibq README），单任务间隔由设置控制
        if (this.queue.some(i => i.status === 'waiting')) await sleep(this.settings.get().intervalMs)
      }
    } finally { this.running = false }
  }

  private async runOne(item: DownloadItem): Promise<void> {
    const song = this.songs.get(item.id)
    if (!song) { item.status = 'failed'; item.error = '歌曲数据丢失'; this.emitList(); return }
    const controller = new AbortController()
    const { signal } = controller
    this.active.set(item.id, controller)
    let temporary = ''
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const touch = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => controller.abort(new Error('下载长时间未收到数据')), 30_000)
    }
    try {
      item.status = 'resolving'; this.emitList()
      const res = await this.registry.resolveUrl(song, item.quality, { signal, download:true })
      signal.throwIfAborted()
      item.sourceId = res.providerId; item.platform = res.platform
      item.status = 'downloading'; item.progress = 0; this.emitList()

      const dir = this.settings.get().downloadDir
      fs.mkdirSync(dir, { recursive: true })
      const ext = res.quality === 'flac' ? '.flac' : '.mp3'
      const base = sanitizeName(item.artist + ' - ' + item.name)
      let filePath = path.join(dir, base + ext)
      let n = 1
      while (fs.existsSync(filePath)) { filePath = path.join(dir, base + ' (' + n + ')' + ext); n++ }

      touch()
      const upstream = await fetch(res.url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal })
      if (!upstream.ok || !upstream.body) throw new Error('下载源 HTTP ' + upstream.status)
      const mime = upstream.headers.get('content-type') ?? ''
      if (/text|html|json|xml/i.test(mime)) throw new Error('响应不是音频文件')
      const total = Number(upstream.headers.get('content-length') ?? 0)
      if (noticeResponse({providerId:res.providerId,platform:res.platform,quality:res.quality,expectedMs:res.expectedMs??song.durationMs},
        mime.toLowerCase().split(';')[0].trim(),total,new URL(upstream.url || res.url).pathname)) {
        await upstream.body.cancel()
        throw new ResolveError('已拦截异常音频，未保存文件')
      }
      item.total = total
      const temp = path.join(dir, '.lisn-' + randomUUID() + '.part')
      const fd = fs.openSync(temp, 'wx')
      temporary = temp
      const ws = fs.createWriteStream(temp, { fd })
      const reader = Readable.fromWeb(upstream.body as any)
      let received = 0
      let lastEmit = 0
      reader.on('data', (chunk: Buffer) => {
        if (!received && /^(?:<|\{|\[\s*\{)/.test(chunk.subarray(0, 128).toString('utf8').trimStart())) {
          reader.destroy(new Error('音频内容无效'))
          return
        }
        touch()
        received += chunk.length
        item.received = received
        item.progress = total ? Math.min(received / total, 1) : 0
        if (Date.now() - lastEmit > 300) { lastEmit = Date.now(); this.emitList() }
      })
      await pipeline(reader, ws, { signal })
      clearTimeout(watchdog)
      if (total && total !== received) throw new Error('文件传输不完整')
      if (received < 1000) throw new Error('文件过小，疑似失败（' + received + 'B）')

      // MP3：写入 ID3 标签 + 封面内嵌（flac 跳过标签）
      if (ext === '.mp3') {
        try {
          const tags: any = { title: item.name, artist: item.artist, album: song.album ?? '' }
          const picUrl = await interruptible(signal, () => this.registry.getPic(song)).catch(() => undefined)
          if (picUrl) {
            const pr = await fetch(picUrl, { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
            if (pr.ok) {
              const buf = Buffer.from(await pr.arrayBuffer())
              if (buf.length > 500) tags.image = { mime: picUrl.endsWith('.png') ? 'image/png' : 'image/jpeg', type: 3, description: 'Cover', imageBuffer: buf }
            }
          }
          signal.throwIfAborted()
          id3Write(tags, temporary)
        } catch { /* 标签写入失败不影响音频文件 */ }
      }
      const lrc = await interruptible(signal, () => this.registry.getLyric(song)).catch(() => undefined)
      signal.throwIfAborted()
      // 最后一步发布完整文件。并发出现的同名文件绝不覆盖，异常清理仅针对本任务的临时文件。
      for (;;) {
        try {
          try { fs.linkSync(temporary, filePath) }
          catch (e: any) {
            if (!['ENOTSUP', 'EPERM', 'EACCES', 'EINVAL'].includes(e.code)) throw e
            fs.copyFileSync(temporary, filePath, fs.constants.COPYFILE_EXCL)
          }
          break
        } catch (e: any) {
          if (e.code !== 'EEXIST') throw e
          filePath = path.join(dir, base + ' (' + n++ + ')' + ext)
        }
      }
      item.filePath = filePath
      if (lrc) {
        try { fs.writeFileSync(filePath.replace(/\.(mp3|flac)$/i, '.lrc'), lrc, { encoding: 'utf8', flag: 'wx' }) }
        catch { /* 保留用户已编辑的同名歌词 */ }
      }
      item.status = 'completed'
      item.progress = 1
      item.received = received
      item.total = total || received
      this.emitList()
    } catch (e) {
      if (!signal.aborted || signal.reason?.name !== 'AbortError') {
        item.status = 'failed'
        item.error = e instanceof ResolveError || e instanceof AccountError ? e.message : '文件未能完整保存，请检查网络和目录'
      }
      this.emitList()
    } finally {
      clearTimeout(watchdog)
      controller.abort()
      if (temporary) try { fs.unlinkSync(temporary) } catch { /* 已关闭或由文件系统清理 */ }
      this.active.delete(item.id)
    }
  }
}
