/** 一次点歌的时间预算涵盖解析、取流和解码。播放已经稳定后，断流另计。 */
export const PLAYBACK_BUDGET_MS = 12_000
export const MAX_OPENS = 4
export const STABLE_SECONDS = 30
export type PlaybackStage = 'idle' | 'resolving' | 'buffering' | 'playing' | 'paused' | 'recovering' | 'failed'
export type FailureKind = 'timeout' | 'source' | 'network' | 'format' | 'notice' | 'local' | 'device' | 'locked' | 'account' | 'alternative'
export interface Route {
  providerId: string
  platform: string
  quality: string
  note?: string
  format?: string
  expectedMs?: number
  crossPlatform?: boolean
}
export interface StreamTicket extends Route {
  /** 只返回应用内的短期播放地址，实际远端地址留在主进程。 */
  streamUrl: string
  hasAlternative?: boolean
  resourceId?: string
  url?: string
}
export type TrackChoice={providerId:string;platform:string;standard?:boolean}
export type VersionChoice=TrackChoice & { kind:'library'|'account'|'extension'|'musicfree';name:string;matched:boolean;recentProblem:boolean }
export interface PlaybackOptions {
  /** Explicit choice for this play only. Never persisted in the user's library. */
  choice?:TrackChoice
  requestId: string
  remainingMs: number
  exclude: string[]
  excludeProviders?: string[]
  standby?: boolean
  resources: string[]
  preferReliable: boolean
}
export type PlaybackReport = {
  requestId: string
  providerId: string
  platform: string
  quality: string
  resourceId?: string
  status: 'playing' | 'failed'
  kind?: FailureKind
}
// 星澜的不同平台有独立线路。同一平台的所有音质共享一次失败判定。
export const XINGLAN = 'lx:pack-xinglan'
export const failureScope = (r: Pick<Route,'providerId'|'platform'>) =>
  r.providerId === XINGLAN ? XINGLAN + '@' + r.platform : r.providerId
export const routeKey = (r: Route): string => JSON.stringify([r.providerId, r.platform, r.quality])

export const failureLabel: Record<FailureKind, string> = {
  timeout: '连接超时，请稍后重试',
  source: '没有找到可用的播放地址，请检查音源',
  network: '音频传输中断，请检查网络或更换音源',
  format: '音频内容无法解码，请更换音质或音源',
  notice: '已拦截异常短音频或提示，未播放此片段',
  local: '本地文件不可读，请检查文件位置和格式',
  device: '无法启动音频输出，请检查设备后重试',
  account: '网易云账号或曲目授权不可用，请检查登录状态与曲目权限',
  alternative: '这一版未取得有效的完整音频，已保留原曲',
  locked: '锁定的音源无法播放，可切回自动选择'
}
