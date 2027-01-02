import type { Song } from '../src/types'

export const NETEASE_ID = 'account:netease'
export type NetEaseState =
  | { connected: false }
  | { connected: true; nickname: string; method:'qr'|'website'; persistent: boolean; verified?:boolean; avatar?:string }
export type NetEaseQR = { id: string; image: string; expiresAt: number }
export type NetEaseScan = 'waiting'|'confirm'|'expired'|'connected'
export type CloudList = { id:string; name:string; size:number; cover?:string; subscribed?:boolean; creator?:string }
export type NetEasePage = { songs:Song[]; more:boolean; total?:number; unavailable?:number }
export type NetEaseApi = {
  state(): Promise<NetEaseState>
  verify(): Promise<NetEaseState>
  collection(id:string,page:number,refresh?:boolean):Promise<NetEasePage>
  useWebsite(): Promise<NetEaseState>
  begin(): Promise<NetEaseQR>
  poll(id:string): Promise<NetEaseScan>
  cancel(id:string): Promise<void>
  logout(): Promise<void>
  playlists(page:number): Promise<{lists:CloudList[];more:boolean}>
  songs(id:string,page:number): Promise<NetEasePage>
  search(keyword:string,page:number): Promise<NetEasePage>
  onChange(handler:(state:NetEaseState)=>void): () => void
}
export const neteaseMessages = {
  login: '请在「我的网易云」连接账号，或重新扫码授权',
  changed: '网易云账号已变更，已断开原会话，请重新连接',
  expiredLogin: '网易云登录已过期，请在「我的网易云」重新授权',
  noDownload: '该账号没有这首歌的下载权限，未使用播放地址保存',
  forbidden: '网易云账号没有这首歌的相应权限',
  preview: '网易云仅提供试听，未当作完整歌曲处理',
  mismatch: '没有找到同一版本的网易云曲目',
  noAlternate: '未找到已授权的同版录音，已保留当前曲目',
  busy: '网易云暂时限制请求，请稍后重试',
  rejected: '网易云暂未接受请求（-460），请稍后重试',
  rejectedDownload: '网易云暂未接受下载请求（-460），请稍后重试',
  offline: '网易云服务暂时无法连接，请稍后重试',
  invalid: '网易云未返回可用的授权地址',
  expired: '二维码已失效，请重新获取',
  cancelled: '操作已取消',
  unavailable: '此功能仅用于已获授权的网易云曲目'
} as const
