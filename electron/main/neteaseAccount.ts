import { randomUUID } from 'node:crypto'
import type { Song, SongOrigin, SourceProvider } from './sources/spi'
import { NETEASE_ID, neteaseMessages, type NetEaseQR, type NetEaseScan, type NetEaseState } from '../../shared/netease'
import { platformId } from '../../shared/trackIdentity'
import { lyricText } from '../../shared/lrc'
import { exactVersion } from './sources/catalog'

type Cookie = Record<string,string>
export type Grant = { uid:string; nickname:string; cookie:Cookie; method:'qr'|'website' }
export type MusicOperation = 'cloudsearch'|'login_qr_key'|'login_qr_create'|'login_qr_check'|'login_status'|
  'login_refresh'|'logout'|'user_playlist'|'playlist_track_all'|'song_detail'|'playlist_detail'|'likelist'|'user_cloud'|'song_url_v1'|'song_download_url_v1'|'lyric'|'recommend_songs'
export type AccountTransport = (name:MusicOperation, data:Record<string,unknown>, options:{
  signal?:AbortSignal; website:boolean; webFetch?:(url:string,init:RequestInit)=>Promise<Response>
})=>Promise<{status:number;body:any;cookie?:string[]}>
export type GrantStore = { load():Grant|undefined; save(data:Grant):boolean; clear():void }
type Failure = keyof typeof neteaseMessages
export class AccountError extends Error {
  constructor(readonly reason:Failure, readonly serviceCode?:number) { super(neteaseMessages[reason]); this.name='AccountError' }
}
const decimal=(id:unknown)=>/^[1-9]\d{0,18}$/.test(String(id)) ? String(id) : ''
function refusal(code:number,download=false) {
  if(code===-460)throw new AccountError(download?'rejectedDownload':'rejected',code)
  if([429,509].includes(code))throw new AccountError('busy',code)
}
const text=(s:unknown,limit=180)=>typeof s==='string'?s.trim().slice(0,limit):''
const pageOf=(p:number)=>Number.isInteger(p)&&p>0&&p<=500?p:1
const sessionFields = new Set(['MUSIC_U','__csrf','NMTID','WNMCID','MUSIC_A','_ntes_nuid','_ntes_nnid','MUSIC_R_T','deviceId'])
function updateCookie(old:Cookie, set:string[]=[]):Cookie {
  const result={...old}
  for (const header of set) {
    const first=header.split(';',1)[0]
    const i=first.indexOf('=')
    if(i<1)continue
    const key=first.slice(0,i).trim(), value=first.slice(i+1).trim()
    if(sessionFields.has(key) && value.length<=8192 && !/[\r\n;]/.test(value)) result[key]=value
  }
  return result
}
const mediaHost = (value:unknown) => {
  try{
    const u = new URL(typeof value==='string' ? value : '')
    if (!['https:','http:'].includes(u.protocol) || u.username || u.password || u.port ||
      !/(^|\.)(music\.126\.net|music\.163\.com|music\.163\.net)$/i.test(u.hostname)) return
    u.protocol='https:'
    return u.href
  } catch { return }
}
export function accountSong(row:any):Song | undefined {
  const id=decimal(row?.id)
  const title=text(row?.name)
  if(!id || !title)return
  const album=row.al ?? row.album ?? {}
  const artists=row.ar ?? row.artists
  const artist=(Array.isArray(artists)?artists:[]).map((a:any)=>text(a.name,80)).filter(Boolean).join('/') || '未知歌手'
  const duration=Number(row.dt ?? row.duration)
  return {
    key:'netease:'+id, name:title,artist,album:text(album.name),picUrl:mediaHost(album.picUrl),
    durationMs:duration>0&&Number.isFinite(duration)?Math.round(duration):undefined,
    origins:[{providerId:NETEASE_ID,platform:'wy',songId:id,extra:{albumId:decimal(album.id)}}]
  }
}
export function grantedAudio(body:any,id:string,op:'play'|'download') {
  const info=Array.isArray(body?.data)?body.data.find((v:any)=>String(v?.id)===id):body?.data
  if (!info || String(info.id)!==id)throw new AccountError('mismatch')
  const code=Number(info.code??body.code)
  refusal(code,op==='download')
  if (code===301||code===401)throw new AccountError('login')
  if (code!==200 || info.canPlay===false || (op==='download' && info.canDownload===false))throw new AccountError('forbidden')
  if (info.freeTrialInfo || info.trialInfo || info.isTrial === true || info.trial === true)throw new AccountError('preview')
  if (!info.url)throw new AccountError('forbidden')
  const url=mediaHost(info.url)
  if (!url || String(info.type).toLowerCase()==='ncm' || info.encryptType && !['none','0'].includes(String(info.encryptType)))throw new AccountError('invalid')
  const codec=String(info.type||'').toLowerCase()
  if (op==='download' && !['mp3','flac'].includes(codec))throw new AccountError('invalid')
  const quality=codec==='flac'||(!codec&&Number(info.br)>400000)?'flac':
    Number(info.br)>=256000||info.level==='exhigh'?'320k':'128k'
  return {url,quality}
}

type Pending = { id:string;key:string;expiresAt:number;cookie:Cookie;busy:boolean;lastPoll:number }
export class NeteaseAccount {
  private grant?:Grant
  private persistent=false
  private verifiedAt=0
  private avatar?:string
  private verifyPending?:Promise<NetEaseState>
  private readonly orderCache=new Map<string,{at:number;ids:string[]}>()
  private pending?:Pending
  private generation=0
  private lifetime=new AbortController()
  private readonly deviceId=randomUUID()
  onChange: (v:NetEaseState)=>void = ()=>{}
  constructor(private readonly call:AccountTransport,private readonly store:GrantStore){
    const saved=store.load()
    if(saved && decimal(saved.uid) && (saved.method==='website' || saved.method==='qr' && !!saved.cookie?.MUSIC_U)){
      this.grant={...saved,cookie:updateCookie({},Object.entries(saved.cookie??{}).map(([k,v])=>k+'='+v))}
      this.persistent=true
    }
  }
  state():NetEaseState {
    return this.grant ? {connected:true,nickname:this.grant.nickname,method:this.grant.method,persistent:this.persistent,verified:this.verifiedAt>0,avatar:this.avatar} : {connected:false}
  }
  /** A saved login is a candidate session, not evidence of a live account. */
  async verify(force=true):Promise<NetEaseState>{
    if(!this.grant)return this.state()
    if(!force && Date.now()-this.verifiedAt<5*60_000)return this.state()
    if(this.verifyPending)return this.verifyPending
    const saved=this.grant
    const token=this.generation
    const run=(async()=>{
      let res:Awaited<ReturnType<AccountTransport>>
      try{ res=await this.request('login_status',{},saved) }
      catch(e) {
        if(this.grant===saved) this.verifiedAt=0
        throw e
      }
      if(token!==this.generation || saved!==this.grant)throw new AccountError('cancelled')
      const body=res.body?.data??res.body
      const uid=decimal(body?.account?.id??body?.profile?.userId)
      if(!uid || uid!==saved.uid) {
        this.invalidate()
        throw new AccountError(uid?'changed':'expiredLogin')
      }
      saved.nickname=text(body.profile?.nickname,64)||saved.nickname
      this.avatar=mediaHost(body.profile?.avatarUrl)
      if(saved.method==='qr') saved.cookie=updateCookie(saved.cookie,res.cookie)
      this.verifiedAt=Date.now()
      this.persistent=this.store.save(saved)
      return this.state()
    })()
    this.verifyPending=run
    try{return await run}finally{if(this.verifyPending===run)this.verifyPending=undefined}
  }
  private async active(){
    const grant=this.require()
    await this.verify(false)
    if(this.grant!==grant)throw new AccountError('cancelled')
    return grant
  }
  private require() {
    if (!this.grant)throw new AccountError('login')
    return this.grant
  }
  private async request(name:MusicOperation,data:Record<string,unknown>,grant?:Grant,signal?:AbortSignal,cookie?:Cookie){
    const scope=this.generation
    const stop=signal?AbortSignal.any([signal,this.lifetime.signal]):this.lifetime.signal
    stop.throwIfAborted()
    let r:Awaited<ReturnType<AccountTransport>>
    try{
      r=await this.call(name,{...data,cookie:{deviceId:this.deviceId,...(cookie??grant?.cookie??{})}},
        { signal:stop,website:grant?.method==='website' })
    }catch (error) {
      stop.throwIfAborted()
      // 上游将 301/403 等业务状态作为拒绝的 Promise 返回。只提取数字状态。
      const failure = error as {status?:number;body?:{code?:number}} | null
      const status=Number(failure?.body?.code ?? failure?.status)
      // 上游会将 HTTP 200 中的负业务码作为拒绝返回，不能按网络断开处理。
      refusal(status,name==='song_download_url_v1')
      if (!Number.isInteger(status) || status<300 || status>599) throw new AccountError('offline')
      r={status,body:{code:status}}
    }
    stop.throwIfAborted()
    if(scope!==this.generation)throw new AccountError('cancelled')
    const code=Number((name==='login_status' ? r.body?.data?.code : undefined) ?? r.body?.code ?? r.status)
    if([301,401].includes(code)){
      if (grant && this.grant===grant) this.invalidate()
      throw new AccountError('login')
    }
    refusal(code,name==='song_download_url_v1')
    if([403,451].includes(code))throw new AccountError('forbidden',code)
    if(code!==200 && !(name==='login_qr_check' && code>=800 && code<=803))throw new AccountError('offline',Number.isInteger(code)?code:undefined)
    return r
  }
  private invalidate(){
    this.generation++
    this.pending=undefined
    this.orderCache.clear()
    this.verifyPending=undefined
    this.avatar=undefined
    this.verifiedAt=0
    this.lifetime.abort()
    this.lifetime=new AbortController()
    this.grant=undefined
    this.persistent=false
    this.store.clear()
    this.onChange(this.state())
  }
  private async connect(method:Grant['method'],cookie:Cookie,expected?:Pending) {
    const temp={uid:'',nickname:'',method,cookie}
    const r=await this.request('login_status',{},temp)
    const data=r.body?.data ?? r.body
    const uid=decimal(data?.account?.id ?? data?.profile?.userId)
    if(!uid)throw new AccountError('login')
    if(expected && (expected!==this.pending || expected.expiresAt<=Date.now()))throw new AccountError('cancelled')
    if(this.grant)throw new AccountError('cancelled')
    const grant={uid,nickname:text(data.profile?.nickname,64)||'网易云用户',method,
      cookie:method==='qr'?updateCookie(cookie,r.cookie):{}}
    this.grant=grant
    this.verifiedAt=Date.now()
    this.avatar=mediaHost(data.profile?.avatarUrl)
    this.pending=undefined
    this.generation++
    this.persistent=this.store.save(grant)
    this.onChange(this.state())
    return this.state()
  }
  async useWebsite(){
    if(this.grant)return this.verify(true)
    this.generation++
    this.pending=undefined
    return this.connect('website',{})
  }
  async begin():Promise<NetEaseQR>{
    if(this.grant)throw new AccountError('cancelled')
    const token=++this.generation
    this.pending=undefined
    const r=await this.request('login_qr_key',{})
    const key=r.body?.data?.unikey
    if(typeof key!=='string' || !/^[a-zA-Z0-9_=-]{8,512}$/.test(key))throw new AccountError('offline')
    const q=await this.request('login_qr_create',{key,qrimg:true,platform:'pc'})
    if(this.generation!==token)throw new AccountError('cancelled')
    const image=q.body?.data?.qrimg
    if(typeof image!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image)||image.length>250000)
      throw new AccountError('offline')
    const id=randomUUID(),expiresAt=Date.now()+165000
    this.pending={id,key,expiresAt,cookie:updateCookie({deviceId:this.deviceId},r.cookie),busy:false,lastPoll:0}
    return {id,expiresAt,image}
  }
  cancel(id:string){if(this.pending?.id===id)this.pending=undefined}
  async poll(id:string):Promise<NetEaseScan>{
    const qr=this.pending
    if(!qr||qr.id!==id||Date.now()>=qr.expiresAt){this.cancel(id);return 'expired'}
    if(qr.busy || Date.now()-qr.lastPoll < 1500)return 'waiting'
    qr.busy=true;qr.lastPoll=Date.now()
    try {
      const r=await this.request('login_qr_check',{key:qr.key},undefined,undefined,qr.cookie)
      if(qr!==this.pending || Date.now()>=qr.expiresAt)return 'expired'
      const code=Number(r.body?.code)
      if(code===800){this.cancel(id);return 'expired'}
      if(code===801)return 'waiting'
      if(code===802)return 'confirm'
      if(code!==803)throw new AccountError('offline')
      const cookie=updateCookie(qr.cookie,r.cookie)
      if(!cookie.MUSIC_U)throw new AccountError('login')
      await this.connect('qr',cookie,qr)
      return 'connected'
    } finally {qr.busy=false}
  }
  async logout(){
    const grant=this.grant
    this.invalidate()
    if (grant?.method==='qr') await this.request('logout',{},grant,AbortSignal.timeout(3000)).catch(()=>{})
  }
  async daily(){
    const r=await this.request('recommend_songs',{},await this.active())
    const rows=r.body?.data?.dailySongs
    if(!Array.isArray(rows))throw new AccountError('offline')
    const songs=rows.slice(0,100).map(accountSong).filter((s:Song|undefined):s is Song=>!!s)
    return {songs,total:songs.length,more:false}
  }
  async playlists(page:number){
    const user=await this.active(),size=30
    const r=await this.request('user_playlist',{uid:user.uid,limit:size,offset:(pageOf(page)-1)*size},user)
    if(!Array.isArray(r.body?.playlist))throw new AccountError('offline')
    return {lists:r.body.playlist.filter((x:any)=>decimal(x?.id)).map((x:any)=>({
      id:decimal(x.id),name:text(x.name)||'未命名歌单',size:Math.max(0,Number(x.trackCount)||0),cover:mediaHost(x.coverImgUrl),
      subscribed:x.subscribed===true,creator:text(x.creator?.nickname,64)
    })),more:r.body.more===true}
  }
  /** Preserve playlist order, including missing rows, without fetching a large playlist for every page. */
  async collection(id:string,page:number,refresh=false){
    const grant=await this.active(), size=50, offset=(pageOf(page)-1)*size
    if(id==='cloud'){
      const r=await this.request('user_cloud',{offset,limit:size},grant)
      if(!Array.isArray(r.body?.data))throw new AccountError('offline')
      const rows=r.body.data as any[]
      const songs=rows.map(row=>accountSong({...row?.simpleSong,id:row?.simpleSong?.id??row?.songId,
        name:row?.simpleSong?.name??row?.songName,ar:row?.simpleSong?.ar??[{name:row?.artist}],
        al:row?.simpleSong?.al??{name:row?.album}})).filter((s):s is Song=>!!s)
      const total=Number(r.body.count)
      return {songs,more:r.body.hasMore===true || (Number.isFinite(total)?offset+rows.length<total:rows.length===size),
        total:Number.isFinite(total)?total:undefined,unavailable:rows.length-songs.length}
    }
    if(id!=='liked'&&!decimal(id))throw new AccountError('mismatch')
    let order=this.orderCache.get(id)
    if(!order || refresh || (offset===0 && Date.now()-order.at>120000)){
      const likes=id==='liked'
      const r=await this.request(likes?'likelist':'playlist_detail',likes?{uid:grant.uid}:{id},grant)
      const data=likes?r.body?.ids:r.body?.playlist?.trackIds
      if(!Array.isArray(data))throw new AccountError('offline')
      const ids=data.map((row:any)=>decimal(likes?row:row?.id)).filter(Boolean)
      order={ids,at:Date.now()}
      if(this.orderCache.size>=20)this.orderCache.delete(this.orderCache.keys().next().value!)
      this.orderCache.set(id,order)
    }
    const ids=order.ids.slice(offset,offset+size)
    if(!ids.length)return {songs:[],total:order.ids.length,more:false,unavailable:0}
    const r=await this.request('song_detail',{ids:ids.join(',')},grant)
    if(!Array.isArray(r.body?.songs))throw new AccountError('offline')
    const lookup=new Map<string,Song>()
    for(const row of r.body.songs){
      const song=accountSong(row)
      if(song)lookup.set(String(row.id),song)
    }
    const songs=ids.map(k=>lookup.get(k)).filter((s):s is Song=>!!s)
    return {songs,total:order.ids.length,more:offset+ids.length<order.ids.length,unavailable:ids.length-songs.length}
  }
  async songs(id:string,page:number){
    if(!decimal(id))throw new AccountError('mismatch')
    const size=50
    const r=await this.request('playlist_track_all',{id,limit:size,offset:(pageOf(page)-1)*size},await this.active())
    return this.page(r.body?.songs,size)
  }
  private page(rows:unknown,size:number){
    if(!Array.isArray(rows))throw new AccountError('offline')
    return {songs:rows.map(accountSong).filter((x):x is Song=>!!x),more:rows.length>=size}
  }
  async search(keyword:string,page:number,signal?:AbortSignal){
    const keywords=text(keyword,150), size=30
    if(!keywords)return {songs:[],more:false}
    const r=await this.request('cloudsearch',{keywords,limit:size,type:1,offset:(pageOf(page)-1)*size},await this.active(),signal)
    const data=r.body?.result
    const out=this.page(data?.songCount===0?[]:data?.songs,size)
    return Number.isFinite(data?.songCount)?{...out,more:out.songs.length>0&&pageOf(page)*size<data.songCount,total:data.songCount}:out
  }
  async identify(song:Song,signal?:AbortSignal) {
    const native=song.origins.find(o=>o.platform==='wy'&&decimal(platformId(o)))
    if(native)return native
    if(!song.origins.some(o=>['kw','kg','tx'].includes(o.platform))||!song.artist || (!song.durationMs && !song.album))return
    const result=await this.search(song.name+' '+song.artist,1,signal)
    return exactVersion(song,result.songs,'wy')
  }
  async media(origin:SongOrigin,quality:string,op:'play'|'download',signal?:AbortSignal){
    const id=origin.platform==='wy' ? decimal(platformId(origin)):''
    if (!id)throw new AccountError('mismatch')
    const level=quality==='flac'?'lossless':quality==='320k'?'exhigh':'standard'
    const grant=await this.active()
    const r=await this.request(op==='play'?'song_url_v1':'song_download_url_v1',{id,level},grant,signal)
    try {return grantedAudio(r.body,id,op)}
    catch(e) {
      if(e instanceof AccountError && e.reason==='login' && this.grant===grant)this.invalidate()
      if(e instanceof AccountError && op==='download' && e.reason==='forbidden')throw new AccountError('noDownload')
      throw e
    }
  }
  async lyric(origin:SongOrigin,signal?:AbortSignal){
    const id=origin.platform==='wy'?decimal(platformId(origin)):''
    if(!id)return
    const r=await this.request('lyric',{id},this.grant?await this.active():undefined,signal)
    return lyricText(r.body)
  }
  readonly provider:SourceProvider={
    id:NETEASE_ID,name:'网易云 · 我的账号',kind:'account',health:{status:'loading',okCount:0,failCount:0},
    caps:{platforms:['wy'],qualities:['128k','320k','flac'],supportsSearch:true},
    search:async(k,p)=>(await this.search(k,p)).songs,
    resolveUrl:async(origin,q)=>(await this.media(origin,q,'play')).url,
    getLyric:origin=>this.lyric(origin)
  }
}
