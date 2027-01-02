import http from 'node:http'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { rescueFlac,type FileIdentity } from './localFlac'
import { UA } from './sources/spi'
import { noticeResponse, mediaFormat, type MediaIdentity } from '../../shared/mediaValidation'

export interface MediaServerOptions {
  onDiagnostic?: (message: string) => void
  headerTimeoutMs?: number
  stallTimeoutMs?: number
  maxAttempts?: number
  retryDelayMs?: number
}

interface MediaTicket extends MediaIdentity {
  target: string
  local: boolean
  id: string
  lastUse: number
  total?: number
  validator?: string
  mime?: string
  format?: string
  original?:FileIdentity
  wave?:Buffer
  failure?: 'network' | 'format' | 'notice'
}
class InvalidMedia extends Error {}

interface ByteRange { start?: number; end?: number; suffix?: number }
interface ContentRange { start: number; end: number; total?: number }

function parseRange(value: string): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim())
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : undefined
  const end = match[2] ? Number(match[2]) : undefined
  if ([start, end].some(n => n !== undefined && !Number.isSafeInteger(n))) return null
  if (start === undefined) return end! > 0 ? { suffix: end } : null
  return end !== undefined && end < start ? null : { start, end }
}

function parseContentRange(value: string | null): ContentRange | null {
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(value ?? '')
  if (!match) return null
  const start = Number(match[1]); const end = Number(match[2])
  const total = match[3] === '*' ? undefined : Number(match[3])
  if (![start, end, total].every(n => n === undefined || Number.isSafeInteger(n)) || end < start || (total !== undefined && end >= total)) return null
  return { start, end, total }
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('stream cancelled')
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortReason(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(abortReason(signal)) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function waitForDrain(res: http.ServerResponse, signal: AbortSignal): Promise<void> {
  if (res.destroyed || signal.aborted) return Promise.reject(abortReason(signal))
  if (!res.writableNeedDrain) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      res.removeListener('drain', onDrain); res.removeListener('close', onClose); res.removeListener('error', onError)
      signal.removeEventListener('abort', onClose)
    }
    const onDrain = () => { cleanup(); resolve() }
    const onError = (error: Error) => { cleanup(); reject(error) }
    const onClose = () => { cleanup(); reject(abortReason(signal)) }
    res.once('drain', onDrain); res.once('close', onClose); res.once('error', onError)
    signal.addEventListener('abort', onClose, { once: true })
  })
}

/** 按上游域名给出合理 Referer(部分 CDN 校验来源) */
function refererFor(url: string): string | undefined {
  try {
    const h = new URL(url).hostname
    if (h.includes('126.net') || h.includes('163.com')) return 'https://music.163.com/'
    if (h.includes('qq.com') || h.includes('qqmusic')) return 'https://y.qq.com/'
    if (h.includes('kuwo')) return 'https://www.kuwo.cn/'
    if (h.includes('kugou')) return 'https://www.kugou.com/'
    if (h.includes('migu')) return 'https://music.migu.cn/'
    return undefined
  } catch { return undefined }
}

export class MediaServer {
  private server: http.Server | null = null
  private clients = new Map<AbortController,MediaTicket>()
  private readonly options: Required<MediaServerOptions>
  port = 0
  private tickets = new Map<string, MediaTicket>()
  private repair?:{source:string;abort:AbortController;token?:string}

  constructor(options: MediaServerOptions = {}) {
    this.options = { onDiagnostic: () => {}, headerTimeoutMs: 3800, stallTimeoutMs: 6500, maxAttempts: 2, retryDelayMs: 150, ...options }
  }

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch(() => { try { res.destroy() } catch { /* ignore */ } })
    })
    // 长音频流不被 Node 默认超时掐断(默认 requestTimeout 5 分钟)
    this.server.requestTimeout = 0
    this.server.timeout = 0
    this.server.headersTimeout = 60_000
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(0, '127.0.0.1', () => {
        this.server!.removeListener('error', reject)
        this.port = (this.server!.address() as { port: number }).port
        resolve()
      })
    })
  }

  // 只接受本进程签发的临时地址，不把上游 URL、文件路径或歌单拼进本地请求。
  private issue(target: string, local: boolean, requestId?: string, media?: MediaIdentity): string {
    const now = Date.now()
    for (const [k, t] of this.tickets) if (now - t.lastUse > 12 * 3600_000) {
      this.tickets.delete(k)
      if(this.repair?.token===k)this.dropRecovery()
    }
    while (this.tickets.size >= 64) {
      const expired=this.tickets.keys().next().value!
      this.tickets.delete(expired)
      if(this.repair?.token===expired)this.dropRecovery()
    }
    const token = randomUUID()
    this.tickets.set(token, { ...media, target, local, lastUse: now, id: requestId?.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || token.slice(0, 8) })
    return 'http://127.0.0.1:' + this.port + '/media/' + token
  }

  streamUrlFor(target: string, ctx?: MediaIdentity & { requestId?: string }): string {
    const url = new URL(target)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('无效音频地址')
    return this.issue(target, false, ctx?.requestId, ctx)
  }

  localUrlFor(filePath: string): string { return this.issue(filePath, true) }

  private token(url:string):string|undefined{
    const prefix='http://127.0.0.1:'+this.port+'/media/'
    if(typeof url==='string'&&url.startsWith(prefix))return url.slice(prefix.length)
  }

  dropRecovery(url?:string){
    const task=this.repair
    if(!task)return
    if(url!==undefined && url!==task.source && (!task.token || this.token(url)!==task.token))return
    this.repair=undefined
    task.abort.abort()
    if(task.token)this.tickets.delete(task.token)
  }

  /** Keep only the active song's recovery buffer. Never accept a renderer-supplied filesystem path. */
  async recoverLocal(url:string,authorize:(path:string)=>string) {
    const token=this.token(url)
    const old=token&&this.tickets.get(token)
    if(!old || !old.local || old.wave || !old.original || !/\.flac$/i.test(old.target) ||
      Date.now()-old.lastUse>12*3600_000 || authorize(old.target)!==old.target)return
    this.dropRecovery()
    const task:NonNullable<MediaServer['repair']>={source:url,abort:new AbortController()}
    this.repair=task
    try{
      const result=await rescueFlac(old.target,old.original,task.abort.signal)
      if(!result || this.repair!==task || task.abort.signal.aborted || authorize(old.target)!==old.target)return
      const next=this.localUrlFor(old.target)
      task.token=this.token(next)!
      const copy=this.tickets.get(task.token)!
      copy.original=old.original
      copy.wave=result.wave
      copy.format='PCM'
      this.options.onDiagnostic('local-recovery missingMs='+result.missingMs+' warnings='+result.errors)
      return {streamUrl:next,missingMs:result.missingMs}
    }finally{
      if(this.repair===task&&!task.token)this.dropRecovery()
    }
  }

  revokeProvider(providerId:string) {
    for (const [key,ticket] of this.tickets) if(ticket.providerId===providerId)this.tickets.delete(key)
    for (const [client,ticket] of this.clients) if(ticket.providerId===providerId)client.abort()
  }

  formatFor(streamUrl:string):string|undefined {
    const prefix='http://127.0.0.1:'+this.port+'/media/'
    if(!streamUrl.startsWith(prefix))return
    const item=this.tickets.get(streamUrl.slice(prefix.length))
    return item && !item.failure ? item.format??mediaFormat(item.mime??'') : undefined
  }

  failureFor(streamUrl: string): MediaTicket['failure'] {
    const prefix = 'http://127.0.0.1:' + this.port + '/media/'
    if (!streamUrl.startsWith(prefix)) return undefined
    return this.tickets.get(streamUrl.slice(prefix.length))?.failure
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const token = /^\/media\/([a-f0-9-]+)$/.exec(req.url ?? '')?.[1]
    const ticket = token && this.tickets.get(token)
    if (req.headers.host !== '127.0.0.1:' + this.port || !ticket || Date.now() - ticket.lastUse > 12 * 3600_000) {
      res.writeHead(404); res.end(); return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return }
    ticket.lastUse = Date.now()
    res.setHeader('Cache-Control', 'private, no-store')
    if (!ticket.local) { await this.proxyStream(ticket, req, res); return }
    if (ticket.local) {
      const p = ticket.target
      if (!/\.(mp3|flac|lrc|wav|ogg|opus|aac|m4a)$/i.test(p) || !fs.existsSync(p)) { res.writeHead(404); res.end(); return }
      const source=fs.lstatSync(p)
      if (!source.isFile()) { res.writeHead(404); res.end(); return }
      if(ticket.original && (ticket.original.size!==source.size || ticket.original.mtimeMs!==source.mtimeMs)) {
        res.writeHead(409);res.end();return
      }
      ticket.original??={size:source.size,mtimeMs:source.mtimeMs}
      const stat=ticket.wave?{size:ticket.wave.length}:source
      const ext=ticket.wave?'wav':p.split('.').pop()!.toLowerCase()
      const ctype=({flac:'audio/flac',wav:'audio/wav',ogg:'audio/ogg',opus:'audio/ogg',aac:'audio/aac',
        m4a:'audio/mp4',lrc:'text/plain; charset=utf-8'} as Record<string,string>)[ext] ?? 'audio/mpeg'
      let start = 0; let end = stat.size - 1
      if (req.headers.range) {
        const range = parseRange(req.headers.range)
        if (!range || !stat.size || (range.start !== undefined && range.start >= stat.size)) {
          res.writeHead(416, { 'Content-Range': 'bytes */' + stat.size, 'Accept-Ranges': 'bytes' }); res.end(); return
        }
        start = range.suffix !== undefined ? Math.max(0, stat.size - range.suffix) : range.start!
        end = Math.min(range.end ?? end, end)
      }
      const headers: Record<string, string | number> = { 'Content-Type': ctype, 'Content-Length': Math.max(0, end - start + 1), 'Accept-Ranges': 'bytes' }
      if (req.headers.range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + stat.size
      res.writeHead(req.headers.range ? 206 : 200, headers)
      if (req.method === 'HEAD' || !stat.size) { res.end(); return }
      if(ticket.wave){res.end(ticket.wave.subarray(start,end+1));return}
      const file = fs.createReadStream(p, { start, end })
      const cancel = () => file.destroy()
      res.once('close', cancel)
      file.once('error', () => res.destroy())
      file.once('close', () => res.removeListener('close', cancel))
      file.pipe(res)
      return
    }
    res.writeHead(404); res.end()
  }

  /**
   * 无缝上游代理:上游断开/卡死时,用 Range 从已发送字节处续拉;
   * 若重新解析改变地址,交给播放器按时间点恢复,避免拼接不同音频的字节。
   */
  private async proxyStream(ticket: MediaTicket, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const clientRange = req.headers.range
    const requestedRange = clientRange ? parseRange(clientRange) : undefined
    if (clientRange && !requestedRange) { res.writeHead(416); res.end(); return }
    const client = new AbortController()
    const onClose = () => client.abort(new Error('client disconnected'))
    this.clients.set(client,ticket)
    req.once('aborted', onClose)
    res.once('close', onClose)
    const url = ticket.target
    let sent = 0
    let baseOffset = 0
    let responseEnd: number | undefined
    let expectedBytes: number | undefined
    let totalSize: number | undefined
    let headersWritten = false
    const diagnostic = (event: string) => this.options.onDiagnostic(`id=${ticket.id} ${event} sent=${sent}`)

    try {
      for (let attempt = 1; attempt <= this.options.maxAttempts; attempt++) {
        const controller = new AbortController()
        const cancelUpstream = () => controller.abort(abortReason(client.signal))
        client.signal.addEventListener('abort', cancelUpstream, { once: true })
        let upstream: Response | undefined
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
        try {
          client.signal.throwIfAborted()
          const headers: Record<string, string> = {
            'User-Agent': UA, Accept: '*/*', 'Accept-Encoding': 'identity'
          }
          const referer = refererFor(url)
          if (referer) headers.Referer = referer
          if (headersWritten) headers.Range = 'bytes=' + (baseOffset + sent) + '-' + (responseEnd ?? '')
          else if (clientRange) headers.Range = clientRange
          if (headers.Range && ticket.validator) headers['If-Range'] = ticket.validator
          // This deadline covers response headers only. A whole-body timeout cuts every long song.
          const startup = ticket.hasAlternative && !headersWritten && sent === 0 && baseOffset === 0
          const headerTimer = setTimeout(() => controller.abort(new Error('upstream headers timed out')),
            startup ? Math.min(this.options.headerTimeoutMs, 3300) : this.options.headerTimeoutMs)
          try { upstream = await fetch(url, { headers, redirect: ticket.providerId==='library:navidrome'||ticket.providerId?.startsWith('mf:sub-')?'error':'follow', signal: controller.signal }) }
          finally { clearTimeout(headerTimer) }
          diagnostic('attempt=' + attempt + ' status=' + upstream.status)
          if (upstream.status >= 400 && upstream.status < 500 && upstream.status !== 416) throw new InvalidMedia('http-' + upstream.status)
          if (upstream.status === 416 && !headersWritten) {
            const rangeHeader = upstream.headers.get('content-range')
            res.writeHead(416, rangeHeader ? { 'Content-Range': rangeHeader } : {}); res.end(); return
          }
          if (upstream.status !== 200 && upstream.status !== 206) throw new Error('upstream status ' + upstream.status)
          if (!upstream.body) throw new Error('upstream no body')
          const ctype = upstream.headers.get('content-type') ?? ''
          const mime = ctype.toLowerCase().split(';')[0].trim()
          if (mime && !/^(audio\/|application\/(octet-stream|ogg|x-flac)$|video\/(mp4|webm)$|binary\/octet-stream$)/.test(mime)) {
            throw new InvalidMedia('non-audio')
          }
          const etag = upstream.headers.get('etag')
          const validator = etag && !etag.startsWith('W/') ? etag : upstream.headers.get('last-modified') ?? undefined
          if (ticket.validator && validator !== ticket.validator) throw new InvalidMedia('identity-changed')
          if (ticket.mime && mime && ticket.mime !== mime) throw new InvalidMedia('type-changed')
          const contentRange = upstream.status === 206 ? parseContentRange(upstream.headers.get('content-range')) : null
          if (upstream.status === 206 && !contentRange) throw new Error('invalid upstream content-range')
          const rawLength = upstream.headers.get('content-length')
          const contentLength = rawLength !== null && /^\d+$/.test(rawLength) && Number.isSafeInteger(Number(rawLength)) ? Number(rawLength) : undefined
          const total = contentRange ? contentRange.total : contentLength
          const file = new URL(upstream.url || url).pathname + ' ' + (upstream.headers.get('content-disposition') ?? '')
          if (noticeResponse(ticket, mime, total, file)) {
            diagnostic('rejected-before-body type='+ (mediaFormat(mime)??'unknown')+' total='+(total??'?')+' expectedMs='+(ticket.expectedMs??'?'))
            throw new InvalidMedia('notice')
          }
          if (ticket.total !== undefined && total !== undefined && ticket.total !== total) throw new InvalidMedia('length-changed')
          if (contentLength === 0) throw new InvalidMedia('empty')
          if (contentRange && contentLength != null && contentLength !== contentRange.end - contentRange.start + 1) throw new InvalidMedia('range-length')
          ticket.validator ??= validator
          ticket.total ??= total
          ticket.mime ||= mime
          diagnostic('type=' + (mime.startsWith('audio/') ? mime.replace(/[^a-z0-9/+.\-]/g, '').slice(0, 32) : 'binary') + ' start=' + (contentRange?.start ?? 0) + ' total=' + (total ?? '?'))
          let skip = 0
          if (!headersWritten) {
            if (contentRange) {
              const wantedStart = requestedRange?.start ?? (requestedRange?.suffix !== undefined && contentRange.total !== undefined
                ? Math.max(0, contentRange.total - requestedRange.suffix) : contentRange.start)
              if (contentRange.start !== wantedStart || (!requestedRange && contentRange.start !== 0)) throw new Error('upstream range starts at wrong offset')
              if (requestedRange?.end !== undefined && contentRange.end > requestedRange.end) throw new Error('upstream range exceeds request')
              if (contentLength !== undefined && contentLength !== contentRange.end - contentRange.start + 1) throw new Error('upstream range length mismatch')
              baseOffset = contentRange.start
              responseEnd = contentRange.end
              totalSize = contentRange.total
              expectedBytes = contentRange.end - contentRange.start + 1
            } else {
              // A server may ignore the initial Range and return the entire file as HTTP 200.
              baseOffset = 0
              expectedBytes = contentLength
              responseEnd = contentLength !== undefined ? contentLength - 1 : undefined
              totalSize = contentLength
            }
            const h: Record<string, string> = { 'Content-Type': ctype || 'application/octet-stream', 'Accept-Ranges': 'bytes' }
            if (contentRange) h['Content-Range'] = 'bytes ' + contentRange.start + '-' + contentRange.end + '/' + (contentRange.total ?? '*')
            if (expectedBytes !== undefined) h['Content-Length'] = String(expectedBytes)
            res.writeHead(upstream.status, h)
            headersWritten = true
          } else if (contentRange) {
            const wanted = baseOffset + sent
            if (contentRange.start !== wanted || (totalSize !== undefined && contentRange.total !== undefined && totalSize !== contentRange.total)) {
              throw new Error('range mismatch: got ' + contentRange.start + ' want ' + wanted)
            }
          } else {
            // A retry ignored Range. Skip the absolute file offset, including the client's seek.
            skip = baseOffset + sent
          }
          if (req.method === 'HEAD' || expectedBytes === 0) { res.end(); return }
          reader = upstream.body.getReader()
          for (;;) {
            client.signal.throwIfAborted()
            const stallTimer = setTimeout(() => controller.abort(new Error('upstream stalled')), this.options.stallTimeoutMs)
            let chunk: ReadableStreamReadResult<Uint8Array>
            try { chunk = await reader.read() }
            finally { clearTimeout(stallTimer) }
            controller.signal.throwIfAborted()
            if (chunk.done) {
              if (skip > 0 || (expectedBytes !== undefined && sent < expectedBytes)) throw new Error('upstream ended before the requested bytes arrived')
              res.end(); return
            }
            let value = chunk.value
            if (!sent && !baseOffset && !skip) {
              ticket.format=mediaFormat(mime,value)
              const head = Buffer.from(value.subarray(0, 128)).toString('utf8').trimStart()
              if (/^(?:<!doctype|<html|<head|<body|<\?xml|\{\s*"|\[\s*\{)/i.test(head)) throw new InvalidMedia('non-audio-body')
            }
            if (skip > 0) {
              const skipped = Math.min(skip, value.length)
              value = value.subarray(skipped)
              skip -= skipped
            }
            if (expectedBytes !== undefined) value = value.subarray(0, Math.max(0, expectedBytes - sent))
            if (value.length) {
              sent += value.length
              if (!res.write(Buffer.from(value))) await waitForDrain(res, client.signal)
            }
            if (expectedBytes !== undefined && sent >= expectedBytes) { res.end(); return }
          }
        } catch (e) {
          if (client.signal.aborted || res.writableEnded || res.destroyed) return
          diagnostic('failure=' + (e instanceof InvalidMedia ? e.message : 'transport'))
          // 启动尚无音频字节时把机会交给备用来源。已经有字节时仍校验续传。
          const coldFailure = ticket.hasAlternative && !headersWritten && sent === 0
          if (e instanceof InvalidMedia || coldFailure || attempt >= this.options.maxAttempts) {
            ticket.failure = e instanceof InvalidMedia && e.message === 'notice' ? 'notice' :
              e instanceof InvalidMedia && !/^http-(401|403|408|410|429)$/.test(e.message) ? 'format' : 'network'
            if (!headersWritten) { res.writeHead(502); res.end() }
            else res.destroy()
            return
          }
        } finally {
          client.signal.removeEventListener('abort', cancelUpstream)
          controller.abort()
          try { if (reader) await reader.cancel(); else await upstream?.body?.cancel() } catch { /* already closed */ }
          finally { try { reader?.releaseLock() } catch { /* already released */ } }
        }
        await sleep(this.options.retryDelayMs * attempt, client.signal)
      }
    } finally {
      client.abort()
      this.clients.delete(client)
      req.removeListener('aborted', onClose)
      res.removeListener('close', onClose)
    }
  }

  stop(): void {
    this.dropRecovery()
    this.tickets.clear()
    for (const client of this.clients.keys()) client.abort(new Error('media server stopped'))
    this.server?.close()
    this.server?.closeAllConnections()
    this.server = null
  }
}
