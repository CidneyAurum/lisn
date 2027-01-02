import type {Song,SearchPage} from '../src/types'

export const DISK = 'library:local'
export const NAV = 'library:navidrome'
export const AUDIUS = 'catalog:audius'
export type CatalogScope = 'all'|'audius'|'navidrome'|'netease'|'local'
export type LibraryConnection = {
  base:string
  mode:'apiKey'|'password'
  username:string
  secret:string
  remember:boolean
  match:boolean
  matchAccount?:boolean
}
export type NavStatus = {connected:false} | {connected:true; host:string; saved:boolean; match:boolean; matchAccount?:boolean; checked:boolean}
export type NavList = {id:string;name:string;count:number}
export type CollectionAPI = {
  onRevoke(cb:(id:string)=>void):()=>void
  state():Promise<NavStatus>
  connect(params:LibraryConnection):Promise<NavStatus>
  check():Promise<NavStatus>
  disconnect():Promise<void>
  browse(query:string,page:number):Promise<SearchPage>
  playlists():Promise<NavList[]>
  playlist(id:string):Promise<Song[]>
  searchAudius(query:string,page:number):Promise<SearchPage>
  audiusEnabled(value:boolean):Promise<void>
}
export const catalogIssues={
  host:'请填写 HTTPS 地址，本机服务可使用 http://127.0.0.1',
  credentials:'私人曲库未授权或凭据已失效，请重新连接',
  disconnected:'请先连接原来的私人曲库',
  wrongServer:'这首歌属于另一座私人曲库，请连接原服务器',
  unavailable:'私人曲库暂时不可达，请检查服务地址和网络',
  notAllowed:'当前曲库没有授予此项权限',
  ambiguous:'未找到唯一匹配的录音版本',
  audiusDisabled:'请先在「音源」中启用 Audius',
  audiusOffline:'Audius 暂时无法连接，请稍后重试',
  audiusRights:'此条目未开放完整串流，已停止播放',
  streamOnly:'此来源仅提供在线播放，没有下载授权'
} as const
export class CatalogError extends Error {
  constructor(readonly reason:keyof typeof catalogIssues){super(catalogIssues[reason]);this.name='CatalogError'}
}
export const nativeCollection=(song:Pick<Song,'origins'>) =>
  song.origins.find(o=>o.providerId===NAV || o.providerId===AUDIUS)
