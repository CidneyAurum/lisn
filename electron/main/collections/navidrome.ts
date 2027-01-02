import {createHash,randomBytes} from 'node:crypto'
import {NAV,CatalogError,type LibraryConnection,type NavStatus,type NavList} from '../../../shared/collections'
import type {Song,SongOrigin,SourceProvider} from '../sources/spi'
import {networkSignal} from '../sources/playbackResolver'

type Access={load():LibraryConnection|undefined;save(v:LibraryConnection):boolean;clear():void}
const text=(v:unknown)=>typeof v==='string'?v.trim().slice(0,240):''
const identifier=(v:unknown)=>typeof v==='string'&&/^[a-z0-9._:-]{1,160}$/i.test(v)?v:''
export function serverAddress(raw:string) {
  try{
    const u=new URL(raw)
    if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||
       (u.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(u.hostname)))throw Error()
    u.pathname=u.pathname.replace(/\/(?:rest)?\/?$/,'')+'/'
    return u.href
  }catch{throw new CatalogError('host')}
}
const serverId=(access:LibraryConnection)=>createHash('sha256').update(access.base+'\0'+(access.mode==='apiKey'?access.secret:access.username)).digest('hex').slice(0,24)
const list=(v:any)=>Array.isArray(v)?v:v?[v]:[]
function songOf(row:any,server:string):Song|undefined{
  const id=identifier(row?.id)
  if(!id || !text(row.title)||row.isVideo || row.type==='video')return
  const seconds=Number(row.duration)
  const ext=text(row.suffix).toLowerCase()
  return {name:text(row.title),album:text(row.album),artist:text(row.artist)||'未知歌手',key:'nav:'+server+':'+id,
    durationMs:seconds>0&&Number.isFinite(seconds)?Math.round(seconds*1000):undefined,
    origins:[{providerId:NAV,platform:'nav',songId:id,extra:{server,cover:identifier(row.coverArt),ext}}]}
}
function normalize(access:LibraryConnection):LibraryConnection{
  const base=serverAddress(text(access?.base))
  const username=text(access?.username)
  if(!['apiKey','password'].includes(access?.mode)||(!username&&access.mode==='password')||
      typeof access.secret!=='string'||!access.secret||access.secret.length>4096||/[\r\n]/.test(access.secret))throw new CatalogError('credentials')
  return {base,username:access.mode==='password'?username:'',mode:access.mode,secret:access.secret,remember:!!access.remember,match:!!access.match,matchAccount:access.matchAccount===true}
}
function auth(c:LibraryConnection, fields:Record<string,string>={}){
  const data=new URLSearchParams({c:'LISN',v:'1.16.1',f:'json',...fields})
  if(c.mode==='apiKey')data.set('apiKey',c.secret)
  else {
    // Standard Subsonic client challenge. The server receives a fresh token, never the raw password.
    const salt=randomBytes(16).toString('hex')
    data.set('u',c.username)
    data.set('s',salt)
    data.set('t',createHash('md5').update(c.secret+salt,'utf8').digest('hex'))
  }
  return data
}
export class Navidrome {
  private current?:LibraryConnection
  private epoch=0
  private lifetime=new AbortController()
  private saved=false
  private checked=false
  changed=()=>{}
  constructor(private store:Access){
    try{
      const stored=store.load()
      if(stored?.remember){this.current=normalize(stored);this.saved=true}
    }catch{/* encrypted record is left intact for the original device */}
  }
  state():NavStatus{
    const c=this.current
    return c?{connected:true,host:new URL(c.base).host,checked:this.checked,match:c.match,matchAccount:c.matchAccount,saved:this.saved}:{connected:false}
  }
  private account(){
    if(!this.current)throw new CatalogError('disconnected')
    return this.current
  }
  private matchServer(origin:SongOrigin){
    const c=this.account()
    if(origin.providerId!==NAV||origin.platform!=='nav'||serverId(c)!==origin.extra?.server||!identifier(origin.songId))
      throw new CatalogError('wrongServer')
    return c
  }
  async connect(input:LibraryConnection) {
    const c=normalize(input)
    const turn=++this.epoch
    await this.request('ping',{},c)
    if(turn!==this.epoch)throw new CatalogError('disconnected')
    this.lifetime.abort()
    this.lifetime=new AbortController()
    this.store.clear()
    this.current=c;this.checked=true;this.saved=c.remember&&this.store.save(c)
    this.changed()
    return this.state()
  }
  async check(){
    await this.request('ping',{},this.account())
    return this.state()
  }
  disconnect(){
    this.epoch++;this.lifetime.abort();this.lifetime=new AbortController()
    this.current=undefined;this.checked=false;this.saved=false;this.store.clear();this.changed()
  }
  private async request(method:string,fields:Record<string,string>,c:LibraryConnection,signal?:AbortSignal){
    const lifetime=this.lifetime.signal
    try{
      const wait=networkSignal(AbortSignal.any([lifetime,AbortSignal.timeout(5800),...signal?[signal]:[]]))
      const res=await fetch(c.base+'rest/'+method+'.view',{method:'POST',body:auth(c,fields),
        headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json','User-Agent':'LISN/0.3'},
        credentials:'omit',redirect:'error',signal:wait,cache:'no-store'})
      if(res.status===401 || res.status===403)throw new CatalogError('credentials')
      if(!res.ok || Number(res.headers.get('content-length'))>12e6)throw Error()
      const body=(await res.json() as any)?.['subsonic-response']
      if(lifetime.aborted)throw new CatalogError('disconnected')
      if(body?.status!=='ok'){
        if([40,41,42,43,44].includes(Number(body?.error?.code)))throw new CatalogError('credentials')
        if(Number(body?.error?.code)===50)throw new CatalogError('notAllowed')
        throw new CatalogError('unavailable')
      }
      if(c===this.current)this.checked=true
      return body
    }catch(e){
      signal?.throwIfAborted()
      if(lifetime.aborted)throw new CatalogError('disconnected')
      if(c===this.current)this.checked=false
      if(e instanceof CatalogError)throw e
      throw new CatalogError('unavailable')
    }
  }
  async search(query:string,page:number,signal?:AbortSignal) {
    const c=this.account(),size=40
    page=Number.isInteger(page)&&page>0&&page<=500?page:1
    const data=await this.request('search3',{query:text(query)||'""',songCount:String(size+1),songOffset:String((page-1)*size),albumCount:'0',artistCount:'0'},c,signal)
    const rows=list(data.searchResult3?.song)
    return {page,hasMore:rows.length>size,songs:this.songs(rows.slice(0,size),c)}
  }
  async playlists():Promise<NavList[]>{
    const data=await this.request('getPlaylists',{},this.account())
    return list(data.playlists?.playlist).filter((v:any)=>identifier(v?.id)).map((v:any)=>({
      id:v.id,name:text(v.name)||'未命名歌单',count:Number(v.songCount)||0
    }))
  }
  async playlist(id:string) {
    if(!identifier(id))throw new CatalogError('notAllowed')
    const c=this.account()
    return this.songs(list((await this.request('getPlaylist',{id},c)).playlist?.entry),c)
  }
  private songs(rows:any[],c:LibraryConnection){
    const server=serverId(c)
    return rows.map(s=>songOf(s,server)).filter((s):s is Song=>!!s)
  }
  async stream(origin:SongOrigin,signal?:AbortSignal) {
    const c=this.matchServer(origin)
    const track=await this.request('getSong',{id:origin.songId},c,signal)
    if(identifier(track?.song?.id)!==origin.songId||track.song.isVideo || this.current!==c)throw new CatalogError('notAllowed')
    const quality=text(track.song.suffix).toLowerCase()==='flac'?'flac':'original'
    // Never pass a signed server URL outside the main process.
    return {url:c.base+'rest/stream.view?'+auth(c,{id:origin.songId,format:'raw'}),quality}
  }
  async picture(origin:SongOrigin){
    const c=this.matchServer(origin)
    const id=identifier(origin.extra?.cover)
    if(!id)return
    const response=await fetch(c.base+'rest/getCoverArt.view',{method:'POST',body:auth(c,{id,size:'480'}),
      credentials:'omit',redirect:'error',signal:AbortSignal.any([this.lifetime.signal,AbortSignal.timeout(4500)])})
    if(!response.ok || !response.body)return
    const mime=response.headers.get('Content-Type')?.split(';')[0].trim()
    if(!mime||!/^image\/(png|jpeg|webp)$/i.test(mime)||Number(response.headers.get('Content-Length'))>4e6){await response.body.cancel();return}
    let received=0
    const reader=response.body.getReader(),buffers:Uint8Array[]=[]
    try{
      for(;;){
        const {value,done}=await reader.read()
        if(done)break
        received+=value.length
        if(received>4e6)return
        buffers.push(value)
      }
    }finally{await reader.cancel().catch(()=>{})}
    if(this.current!==c)return
    return 'data:'+mime+';base64,'+Buffer.concat(buffers).toString('base64')
  }
  async lyric(origin:SongOrigin){
    const c=this.matchServer(origin)
    const data=await this.request('getLyricsBySongId',{id:origin.songId},c)
    const streams=list(data.lyricsList?.structuredLyrics).filter((s:any)=>s?.synced&&Array.isArray(s.line))
    const timed=(stream:any)=>list(stream?.line).map((line:any)=>{
      const start=Number(line?.start)-(Number(stream?.offset)||0),time=Math.round(start)
      if(!Number.isFinite(start)||time<0||typeof line?.value!=='string')return ''
      return '['+Math.floor(time/60000)+':'+String(Math.floor(time/1000)%60).padStart(2,'0')+'.'+String(time%1000).padStart(3,'0')+']'+line.value.slice(0,1000)
    }).filter(Boolean).join('\n')
    const original=streams.find((s:any)=>!/^zh|^chi|^zho/i.test(s.lang))??streams[0]
    const chinese=streams.find((s:any)=>s!==original && /^(?:zh|chi|zho)/i.test(s.lang))
    if(!original)return
    return [timed(original),timed(chinese)].filter(Boolean).join('\n')
  }
  readonly provider:SourceProvider={
    name:'Navidrome',id:NAV,kind:'catalog',caps:{platforms:['nav'],qualities:['original','flac'],supportsSearch:true},
    health:{status:'loading',okCount:0,failCount:0},
    resolveUrl:async o=>(await this.stream(o)).url,
    search:async(q,page)=>(await this.search(q,page)).songs,
    getPic:o=>this.picture(o),getLyric:o=>this.lyric(o)
  }
}
