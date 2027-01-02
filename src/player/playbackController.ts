import {catalogIssues} from '../../shared/collections'
import { NETEASE_ID, neteaseMessages } from '../../shared/netease'
import type { Song } from '../types'
import { implausibleDuration } from '../../shared/mediaValidation'
import {
  MAX_OPENS, PLAYBACK_BUDGET_MS, STABLE_SECONDS, failureLabel, routeKey, failureScope,
  type FailureKind, type PlaybackStage, type Route, type StreamTicket, type TrackChoice
} from '../../shared/playback'
import { LatestRequest, waitForMetadata } from '../utils/playerState'

export interface PlayerState {
  current: Song | null
  streamUrl: string | null
  playing: boolean
  loading: boolean
  stage: PlaybackStage
  quality: '128k' | '320k' | 'flac'
  resolveInfo: Route | null
  error: string | null
  playbackError: FailureKind | null
  manualBlocked: Song | null
  pinnedSourceId: string | null
}

type State = PlayerState & {
  playMode: string
  settings: { reliablePlayback?: boolean } | null
  showToast: (text: string) => void
  rememberPlay: (song: Song) => void
  playNext: () => void
}
type Item = StreamTicket & { local?: boolean; repaired?:boolean }
const isLocal = (song: Song) => song.key.startsWith('local:')
const interrupted = () => new DOMException('已取消', 'AbortError')

class MediaFailure extends Error {
  constructor(readonly kind: FailureKind) { super(failureLabel[kind]) }
}
function classify(error: unknown, local: boolean): FailureKind {
  if (error instanceof MediaFailure) return error.kind
  const message = String(error)
  if (/AccountError|CatalogError/.test(message) || [...Object.values(catalogIssues),...Object.values(neteaseMessages)].some(m=>message.includes(m))) return 'account'
  if (/manual-blocked|锁定音源|指定音源/.test(message)) return 'locked'
  if (/Timeout|超时/i.test(message)) return 'timeout'
  if (/NotAllowedError/.test(message)) return 'device'
  if (local) return 'local'
  if (/NotSupported|Format error|decode|demux/i.test(message)) return 'format'
  return 'source'
}

/** 既处理同步 error 事件，也处理 play() 的拒绝，迟到的 Promise 不会再次完成这一轮。 */
function guarded<T>(task: Promise<T>, signal: AbortSignal, ms: number, audio?: HTMLAudioElement): Promise<T> {
  return new Promise((resolve, reject) => {
    const complete = (finish: () => void) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      audio?.removeEventListener('error', fail)
      finish()
    }
    const cancel = () => complete(() => reject(interrupted()))
    const fail = () => { if (audio?.error) complete(() => reject(new MediaFailure(audio.error?.code === 2 ? 'network' : 'format'))) }
    const timer = setTimeout(() => complete(() => reject(new MediaFailure('timeout'))), Math.max(1, ms))
    task.then(value => complete(() => resolve(value)), e => complete(() => reject(e)))
    if (signal.aborted) { cancel(); return }
    signal.addEventListener('abort', cancel, { once: true })
    audio?.addEventListener('error', fail)
    if (audio?.error) fail()
  })
}

let sequence = 0
/** 每次主动点歌拥有独立的候选集合。暂停、切歌、切质量均能使旧请求失效。 */
export class PlaybackController {
  private latest = new LatestRequest()
  private wantsPlay = false
  private loadedKey: string | null = null
  private active: Item | null = null
  private resumeAt = 0
  private reload = false
  private failedRoutes = new Set<string>()
  private failedFiles = new Set<string>()
  private noticeProviders = new Set<string>()
  private slowProviders = new Set<string>()
  private lastProgress = 0
  private lastPos = 0
  private budgetEnd = 0
  private opens = 0
  private reconnectUsed = false
  private troubleAt: number | null = null
  private stable = 0
  private reported = false
  private remembered = false
  private recoveredUrl?:string
  private autoForTrack: string | null = null
  private chosen?:TrackChoice
  private currentPin(){return this.chosen?.providerId??(this.autoForTrack?null:this.read().pinnedSourceId)}
  private intentionalUntil = 0
  private requestId = ''
  private started = 0
  private lastFailure: FailureKind | null = null
  private positionSavedAt = 0

  private savePosition(): void {
    if (!this.loadedKey || !Number.isFinite(this.audio.currentTime)) return
    const seconds = this.audio.currentTime
    try {
      localStorage.setItem('lisn-position', JSON.stringify({
        key: this.loadedKey, seconds: this.audio.duration - seconds < 3 ? 0 : seconds
      }))
      this.positionSavedAt = Date.now()
    } catch { /* 队列仍可恢复 */ }
  }

  private savedPosition(song: Song): number {
    try {
      const saved = JSON.parse(localStorage.getItem('lisn-position') ?? 'null')
      if (saved?.key === song.key && Number.isFinite(saved.seconds)) return Math.max(0, saved.seconds)
    } catch { /* 旧版没有进度记录 */ }
    return 0
  }

  constructor(
    private audio: HTMLAudioElement,
    private read: () => State,
    private write: (p: Partial<PlayerState>) => void
  ) {
    audio.addEventListener('play', () => { if (!this.wantsPlay || !this.loadedKey) audio.pause() })
    audio.addEventListener('pause', () => {
      if (audio.paused && !this.read().loading) this.write({ playing: false })
    })
    audio.addEventListener('timeupdate', () => this.progress())
    audio.addEventListener('ended', () => {
      if (this.ownsAudio() && !audio.loop && !this.read().loading && !audio.error) this.read().playNext()
    })
    audio.addEventListener('error', () => {
      if (audio.error && this.ownsAudio() && !this.read().loading) {
        this.recover(audio.error.code === 2 ? 'network' : 'format')
      }
    })
    audio.addEventListener('abort', () => {
      if (Date.now() >= this.intentionalUntil && !this.read().loading && this.ownsAudio()) this.recover('network')
    })
    audio.addEventListener('waiting', () => {
      if (this.ownsAudio() && !this.read().loading) this.write({ stage: 'buffering' })
    })
    audio.addEventListener('playing', () => {
      if (this.ownsAudio() && !this.read().loading) this.write({ stage: 'playing', playing: true })
    })
    setInterval(() => {
      if (!this.ownsAudio() || this.read().loading || this.audio.paused || this.audio.seeking) return
      if (Date.now() - this.lastProgress > 8000) this.recover('timeout')
    }, 1000)
  }

  markLoad(): void { this.intentionalUntil = Date.now() + 4000 }

  private ownsAudio(): boolean {
    return this.wantsPlay && this.loadedKey === this.read().current?.key && !this.latest.signal.aborted
  }

  private trace(event: string): void {
    window.glass.diag?.('[playback] id=' + this.requestId + ' ms=' + (Date.now() - this.started) + ' ' + event)
  }

  private report(status: 'failed' | 'playing', kind?: FailureKind): void {
    const route = this.active
    if (!route || route.local) return
    window.glass.playbackReport?.({ requestId: this.requestId, providerId: route.providerId,
      quality: route.quality, platform: route.platform, status, kind, resourceId:route.resourceId })
  }

  private rememberCurrent():void{
    const current=this.read().current
    const ms=this.active?.expectedMs
    if(current)this.read().rememberPlay(ms && !current.durationMs?{...current,durationMs:ms}:current)
  }

  private progress(): void {
    if (!this.ownsAudio() || this.read().loading || this.audio.paused) return
    const pos = this.audio.currentTime
    if (!Number.isFinite(pos)) return
    const delta = pos - this.lastPos
    this.lastPos = pos
    this.resumeAt = pos
    if (delta !== 0) this.lastProgress = Date.now()
    if (this.audio.seeking || delta <= 0 || delta > 2) { this.stable = 0; return }
    this.stable += delta
    if (Date.now() - this.positionSavedAt > 10_000) this.savePosition()
    if (!this.remembered && this.stable >= 1 && this.troubleAt === null) {
      this.remembered=true
      this.rememberCurrent()
      this.trace('progress')
    }
    // 最近播放和来源健康度各自计量，首秒解码不计作来源成功。
    const expected=this.active?.expectedMs??this.read().current?.durationMs
    const successAfter=expected && expected>0 ? Math.min(15,expected*0.8/1000) : 15
    if(!this.reported && this.stable>=successAfter && this.troubleAt===null){
      this.reported=true
      this.report('playing')
      this.trace('sustained seconds='+this.stable.toFixed(1))
    }
    if (this.stable >= STABLE_SECONDS && (this.troubleAt === null || pos > this.troubleAt)) {
      if (this.troubleAt !== null) {
        this.trace('recovered position=' + pos.toFixed(1))
        if (!this.reported) {
          this.report('playing')
          this.rememberCurrent()
        }
      }
      this.reported = true
      this.resetFailures()
      this.budgetEnd = 0
    }
  }

  private resetFailures(): void {
    this.failedRoutes.clear()
    this.failedFiles.clear()
    this.noticeProviders.clear()
    this.slowProviders.clear()
    this.opens = 0
    this.lastFailure = null
    this.reconnectUsed = false
    this.troubleAt = null
    this.stable = 0
  }

  private begin(): AbortSignal {
    const signal = this.latest.begin()
    this.started = Date.now()
    this.requestId = this.started.toString(36) + '-' + (++sequence).toString(36)
    this.wantsPlay = true
    this.resetFailures()
    this.budgetEnd = this.started + PLAYBACK_BUDGET_MS
    this.markLoad()
    this.audio.pause()
    return signal
  }

  async play(song: Song, position = 0, autoForTrack:string|null=null,chosen?:TrackChoice): Promise<void> {
    this.chosen=chosen
    this.releaseDecoded()
    this.autoForTrack=autoForTrack
    const signal = this.begin()
    this.loadedKey = null
    this.active = null
    this.resumeAt = Math.max(0, position)
    this.reload = false
    this.write({ current: song, playing: false, loading: true, stage: 'resolving', playbackError: null,
      streamUrl: null, error: null, manualBlocked: null, resolveInfo: null })
    await this.open(song, signal)
  }

  private async resolve(song: Song, signal: AbortSignal, alternateFor?: Item): Promise<Item> {
    const left = this.budgetEnd - Date.now()
    if (isLocal(song)) {
      const streamUrl = await guarded(window.glass.localStreamUrl(song.key.slice(6)), signal, left)
      return { streamUrl, providerId: 'local', platform: 'local', quality: 'local', local: true }
    }
    const state = this.read()
    const id = this.requestId + '-' + this.opens + (alternateFor ? '-standby' : '')
    const abort = () => window.glass.cancelResolve?.(id)
    signal.addEventListener('abort', abort, { once: true })
    try {
      const quality=this.chosen?.standard && this.chosen.providerId.startsWith('mf:sub-')?'128k':state.quality
      return await guarded(window.glass.resolve(song, quality, this.currentPin(), {
        // 旧版可能在剩下不到 200ms 时才开始读媒体。为首包与解码留出时间。
        requestId: id, remainingMs: Math.max(1, left - Math.min(2300, Math.floor(left / 3))), exclude: [...this.failedRoutes],
        resources: [...this.failedFiles, ...(alternateFor?.resourceId ? [alternateFor.resourceId] : [])],
        excludeProviders: [...this.autoForTrack?[this.autoForTrack]:[], ...this.noticeProviders, ...this.slowProviders, ...(alternateFor ? [failureScope(alternateFor)] : [])],
        standby: !!alternateFor,
        choice:this.chosen,
        preferReliable: state.settings?.reliablePlayback !== false
      }), signal, left)
    } catch (e) {
      if (e instanceof MediaFailure) abort()
      throw e
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  /** 在首包迟到时只预备同曲的另一个地址，不并行下载两条音频。 */
  private reserve(song: Song, item: Item, signal: AbortSignal) {
    if (item.local || !item.hasAlternative || this.currentPin() ||
      this.read().settings?.reliablePlayback === false || this.opens >= MAX_OPENS) return
    const cancellation = new AbortController()
    const abort = () => cancellation.abort()
    let pending: Promise<Item | null> | undefined
    signal.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => {
      if (!this.latest.isCurrent(signal) || this.budgetEnd - Date.now() < 850) return
      this.trace('standby-start')
      const verified=item.expectedMs && !song.durationMs?{...song,durationMs:item.expectedMs}:song
      pending = this.resolve(verified, cancellation.signal, item).then(backup=>
        verified===song?backup:{...backup,expectedMs:verified.durationMs}).catch(() => null)
    }, 650)
    return {
      take: () => pending && guarded(pending, cancellation.signal,
        Math.max(1, Math.min(1400, this.budgetEnd - Date.now() - 1200))).catch(() => null),
      close: () => { clearTimeout(timer); signal.removeEventListener('abort', abort); abort() }
    }
  }

  private async load(song: Song, item: Item, signal: AbortSignal): Promise<void> {
    const a = this.audio
    const limit = () => Math.max(1, this.budgetEnd - Date.now())
    this.markLoad()
    this.loadedKey = null
    this.active = item
    const field = (value: string) => value.replace(/[^a-z0-9_:-]/gi, '').slice(0, 50)
    this.trace('open=' + this.opens + ' provider=' + field(item.providerId) + ' platform=' + field(item.platform) +
      ' quality=' + field(item.quality) + ' resumedAt=' + this.resumeAt.toFixed(1))
    this.reported = false
    this.remembered = false
    this.stable = 0
    a.loop = this.read().playMode === 'one'
    const position = this.resumeAt
    // 先加载元数据再请求出声。不能等到 playing 或 timeupdate 才识别语音提示。
    const windowMs = item.hasAlternative ? Math.min(4200, Math.max(1500, limit() - 2200)) : 5200
    const expectedMs=item.expectedMs??song.durationMs
    const metadata = !item.local || position > 0 ? waitForMetadata(a, signal, Math.min(windowMs, limit()),
      !item.local && (expectedMs??0)>=30_000) : null
    a.src = item.streamUrl
    if (metadata) {
      const ready = await metadata
      if (!this.latest.isCurrent(signal)) throw interrupted()
      if (!ready && !a.error) throw new MediaFailure('timeout')
      if (a.error) throw new MediaFailure(a.error.code === 2 ? 'network' : 'format')
      if (!item.local && implausibleDuration(expectedMs, a.duration * 1000)) {
        this.trace('rejected-duration expectedMs=' + expectedMs + ' actualMs=' + Math.round(a.duration * 1000))
        throw new MediaFailure('notice')
      }
      if(!item.local){
        if(window.glass.streamFormat){
          item.format=await guarded(window.glass.streamFormat(item.streamUrl),signal,Math.min(500,limit())).catch(()=>undefined)
          if(!this.latest.isCurrent(signal))throw interrupted()
        }
        this.trace('verified expectedMs='+(expectedMs??'?')+' actualMs='+Math.round(a.duration*1000)+' type='+field(item.format??'unknown'))
      }
      if (position > 0) {
        try { a.currentTime = Number.isFinite(a.duration) ? Math.min(position, Math.max(0, a.duration - 0.1)) : position }
        catch { throw new MediaFailure('format') }
      }
    }
    if (!this.latest.isCurrent(signal)) throw interrupted()
    this.loadedKey = song.key
    await guarded(a.play(), signal, Math.min(limit(), 5200), a)
    if (!this.latest.isCurrent(signal)) throw interrupted()
    this.lastPos = a.currentTime
    this.lastProgress = Date.now()
    const { providerId, platform, quality, note, crossPlatform } = item
    this.write({ playing: true, loading: false, stage: 'playing', streamUrl: item.streamUrl, error: null,
      playbackError: null, resolveInfo: item.local ? null : { providerId, platform, quality, note, crossPlatform,format:item.format,expectedMs } })
    this.trace('started position=' + this.lastPos.toFixed(1))
    if (item.crossPlatform && !item.repaired) this.read().showToast(item.note || '已匹配同曲的其他平台版本')
  }

  private releaseDecoded(){
    if(!this.recoveredUrl)return
    window.glass.releaseLocal?.(this.recoveredUrl)
    this.recoveredUrl=undefined
  }

  /** Only the current authorized local stream can be re-decoded. Pause or a new selection cancels it. */
  private async tryLocalRecovery(song:Song,item:Item,signal:AbortSignal):Promise<boolean>{
    if (!window.glass.recoverLocal || item.repaired ||
       !(item.local || item.providerId==='library:local') || this.read().settings?.reliablePlayback===false)return false
    this.write({loading:true,playing:false,stage:'recovering'})
    const cancel=()=>window.glass.releaseLocal?.(item.streamUrl)
    signal.addEventListener('abort',cancel,{once:true})
    let ok=false
    try{
      const result=await guarded(window.glass.recoverLocal(item.streamUrl),signal,Math.min(6800,Math.max(1,this.budgetEnd-Date.now())))
      if(!this.latest.isCurrent(signal))return true
      if(!result)return false
      this.recoveredUrl=result.streamUrl
      this.trace('local-recovery missingMs='+result.missingMs+' resume='+this.resumeAt.toFixed(1))
      await this.load(song,{...item,streamUrl:result.streamUrl,format:'PCM',hasAlternative:false,repaired:true},signal)
      if(!this.latest.isCurrent(signal))return true
      ok=true
      this.read().showToast(result.missingMs>0?'本地文件有损坏，已静音跳过 '+(result.missingMs/1000).toFixed(2)+' 秒，原文件未改动':'已使用本地备用解码器继续播放')
      return true
    }catch{
      return !this.latest.isCurrent(signal)
    }finally{
      signal.removeEventListener('abort',cancel)
      if(!ok) {
        cancel()
        if(this.latest.isCurrent(signal))this.recoveredUrl=undefined
      }
    }
  }

  private rejectItem(kind: FailureKind): void {
    this.releaseDecoded()
    const item = this.active
    this.lastFailure = kind==='format' && item?.providerId==='library:local'?'local':kind
    this.trace('failed reason=' + kind + ' position=' + this.resumeAt.toFixed(1))
    if (item && !item.local) {
      if (kind === 'notice') this.noticeProviders.add(failureScope(item))
      this.report('failed', kind)
      if ((kind === 'network' || kind === 'timeout') && !this.reconnectUsed) {
        this.reconnectUsed = true
      } else {
        this.failedRoutes.add(routeKey(item))
        this.failedFiles.add(item.resourceId ?? item.url ?? item.streamUrl)
      }
    }
    this.active = null
    this.loadedKey = null
    this.markLoad()
    this.audio.pause()
  }

  releaseNetEase(provider:string=NETEASE_ID) {
    const state=this.read()
    if (this.active?.providerId!==provider && state.resolveInfo?.providerId!==provider &&
      !state.current?.origins?.some(o=>o.providerId===provider)) return
    this.pause()
    this.releaseDecoded()
    this.active=null
    this.loadedKey=null
    this.reload=true
    this.audio.removeAttribute('src')
    this.audio.load()
    this.write({streamUrl:null,resolveInfo:null,playing:false,loading:false,stage:'paused',error:null})
  }

  private finish(song: Song, kind: FailureKind, error?:unknown): void {
    this.wantsPlay = false
    this.reload = true
    this.markLoad()
    this.audio.pause()
    const blocked = !this.chosen && kind !== 'account' && !isLocal(song) && !!this.currentPin()
    const reason = this.noticeProviders.size && kind !== 'device' ? 'notice' :
      this.chosen && kind!=='account' && kind!=='device' ? 'alternative' :
      blocked ? 'locked' : isLocal(song) ? 'local' : kind
    this.releaseDecoded()
    this.write({ playing: false, loading: false, stage: 'failed', manualBlocked: blocked ? song : null,
      playbackError: reason, error: (reason==='account' &&
        [...Object.values(catalogIssues),...Object.values(neteaseMessages)].find(m=>String(error).includes(m))) || failureLabel[reason] })
    this.trace('stopped reason=' + reason)
  }

  private async open(song: Song, signal: AbortSignal): Promise<void> {
    const reliable = this.read().settings?.reliablePlayback !== false
    let standby: Item | null | undefined
    while (this.latest.isCurrent(signal)) {
      if (Date.now() >= this.budgetEnd) { this.finish(song, 'timeout'); return }
      if (this.opens >= (reliable ? MAX_OPENS : 1)) { this.finish(song, this.lastFailure ?? 'source'); return }
      this.opens++
      this.write({ loading: true, playing: false, stage: this.opens > 1 ? 'recovering' : 'resolving' })
      let item: Item
      try {
        item = standby ?? await this.resolve(song, signal)
        standby = null
      } catch (e) {
        if (!this.latest.isCurrent(signal)) return
        const kind = classify(e, isLocal(song))
        this.finish(song, this.lastFailure==='local'?'local':kind === 'source' ? this.lastFailure ?? kind : kind, e)
        return
      }
      if (!this.latest.isCurrent(signal)) return
      if (this.noticeProviders.has(failureScope(item)) || this.slowProviders.has(failureScope(item)) || this.failedFiles.has(item.resourceId ?? item.url ?? item.streamUrl)) {
        this.finish(song, this.lastFailure ?? 'format')
        return
      }
      this.write({ stage: this.opens > 1 ? 'recovering' : 'buffering' })
      const backup = this.reserve(song, item, signal)
      try {
        await this.load(song, item, signal)
        return
      } catch (e) {
        if (!this.latest.isCurrent(signal)) return
        let kind = classify(e, isLocal(song))
        if(kind==='format' && await this.tryLocalRecovery(song,item,signal))return
        if(!this.latest.isCurrent(signal))return
        if (kind === 'device' || item.local) { this.finish(song, kind); return }
        if (window.glass.streamFailure && (kind === 'format' || kind === 'network' || kind === 'timeout')) {
          kind = await window.glass.streamFailure(item.streamUrl).catch(() => undefined) ?? kind
          if (!this.latest.isCurrent(signal)) return
        }
        if (backup && (kind === 'network' || kind === 'timeout')) this.slowProviders.add(failureScope(item))
        this.rejectItem(kind === 'source' ? 'format' : kind)
        // 撤销失败地址的未完成请求，避免首包超时后代理仍在重试旧曲。
        if (this.audio.removeAttribute) { this.audio.removeAttribute('src'); this.audio.load() }
        if (backup) {
          standby = await backup.take()
          if (!this.latest.isCurrent(signal)) return
          if (standby) this.trace('standby-ready')
        }
      } finally {
        backup?.close()
      }
    }
  }

  private async recover(kind: FailureKind): Promise<void> {
    const song = this.read().current
    if (!song || !this.ownsAudio() || this.read().loading) return
    const signal = this.latest.signal
    if ((kind === 'format' || kind === 'network') && this.active && !this.active.local && window.glass.streamFailure) {
      this.write({ loading: true, playing: false, stage: 'recovering' })
      kind = await window.glass.streamFailure(this.active.streamUrl).catch(() => undefined) ?? kind
      if (!this.latest.isCurrent(signal)) return
    }
    if (this.budgetEnd === 0 || this.troubleAt === null) this.budgetEnd = Date.now() + PLAYBACK_BUDGET_MS
    this.resumeAt = Math.max(0, this.lastPos, this.audio.currentTime || 0)
    this.troubleAt = Math.max(this.troubleAt ?? 0, this.resumeAt)
    if(kind==='format' && this.active && await this.tryLocalRecovery(song,this.active,signal))return
    if(!this.latest.isCurrent(signal))return
    this.rejectItem(kind)
    if (isLocal(song) || this.read().settings?.reliablePlayback === false) { this.finish(song, kind); return }
    await this.open(song, signal)
  }

  pause(): void {
    if (this.ownsAudio() && !this.read().loading) this.savePosition()
    this.wantsPlay = false
    this.latest.cancel()
    if (this.read().loading) this.reload = true
    this.markLoad()
    this.audio.pause()
    this.write({ playing: false, loading: false, stage: 'paused' })
  }

  async toggle(): Promise<void> {
    if (this.wantsPlay || !this.audio.paused) { this.pause(); return }
    const song = this.read().current
    if (!song) return
    if (this.reload || !this.audio.src || this.loadedKey !== song.key || this.audio.error) {
      return this.play(song, this.read().stage === 'idle' ? this.savedPosition(song) : this.resumeAt)
    }
    const signal = this.begin()
    this.write({ loading: true, stage: 'buffering' })
    try {
      await guarded(this.audio.play(), signal, 5200, this.audio)
      if (!this.latest.isCurrent(signal)) return
      this.lastProgress = Date.now()
      this.write({ playing: true, loading: false, stage: 'playing', error: null, playbackError: null })
    } catch (e) {
      if (!this.latest.isCurrent(signal)) return
      if (isLocal(song) || classify(e, false) === 'device') { this.finish(song, classify(e, true)); return }
      this.resumeAt = Math.max(0, this.audio.currentTime || this.resumeAt)
      this.rejectItem('network')
      await this.open(song, signal)
    }
  }

  qualityChanged(): void {
    const current = this.read().current
    if (!current || isLocal(current)) return
    if (!this.read().loading && this.loadedKey === current.key) this.resumeAt = this.audio.currentTime || 0
    if (this.wantsPlay) void this.play(current, this.resumeAt,this.autoForTrack,this.chosen)
    else this.reload = true
  }

  playVersion(choice:TrackChoice){
    const state=this.read()
    if(!state.current || state.current.key.startsWith('local:'))return
    const at=this.loadedKey===state.current.key ? this.audio.currentTime : this.resumeAt
    void this.play(state.current,Number.isFinite(at)?at:0,null,{providerId:choice.providerId,platform:choice.platform,standard:!!choice.standard})
  }

  retry(once=false): void {
    const current = this.read().current
    if (current) void this.play(current, this.resumeAt, once ? this.read().pinnedSourceId : null)
  }
}
