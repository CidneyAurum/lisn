import {AUDIUS, CatalogError} from '../../../shared/collections'
import type {Song,SongOrigin,SourceProvider} from '../sources/spi'
import {networkSignal} from '../sources/playbackResolver'

const api='https://api.audius.co/v1/'
const trackKey=(v:unknown)=>typeof v==='string' && /^[a-zA-Z0-9]{3,32}$/.test(v) ? v : ''
const text=(v:unknown)=>typeof v==='string'?v.slice(0,210).trim():''
function artwork(raw:unknown) {
  try{
    const u=new URL(text(raw))
    if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port && /(^|\.)(audius\.(co|org)|audius-content\.com)$/i.test(u.hostname))return u.href
  }catch{}
}
/** Public listening only. Do not request gated tracks, previews, downloads or share keys. */
export function publicTrack(item:any):Song|undefined{
  const id=trackKey(item?.id)
  if(!id || !text(item.title) || !text(item.user?.name) || !Number.isFinite(item.duration) || item.duration<=0 ||
    item.is_delete || item.is_unlisted || item.is_hidden || item.is_available===false ||
    item.is_stream_gated || item.stream_conditions!=null || item.is_premium || item.is_streamable!==true ||
    item.access?.stream!==true)return
  return {key:'audius:'+id,name:text(item.title),artist:text(item.user.name),
    durationMs:Math.round(item.duration*1000),
    picUrl:artwork(item.artwork?.['480x480']??item.artwork?.['150x150']),
    origins:[{providerId:AUDIUS,platform:'audius',songId:id}]}
}
export class AudiusCatalog {
  constructor(private readonly on:()=>boolean){}
  private async read(endpoint:string,params:Record<string,string>,outer?:AbortSignal){
    if(!this.on())throw new CatalogError('audiusDisabled')
    const url=new URL(endpoint,api)
    url.search=new URLSearchParams({...params,app_name:'LISN'}).toString()
    try{
      const res=await fetch(url.href,{credentials:'omit',redirect:'error',signal:networkSignal(outer?AbortSignal.any([outer,AbortSignal.timeout(5200)]):AbortSignal.timeout(5200)),
        headers:{'Accept':'application/json','User-Agent':'LISN/0.3 (+https://github.com/CidneyAurum/lisn)'}})
      if ([401,403,404,451].includes(res.status))throw new CatalogError('audiusRights')
      if(!res.ok || !res.headers.get('content-type')?.includes('json') || Number(res.headers.get('content-length'))>5_000_000)throw Error()
      return (await res.json() as any)?.data
    }catch(e){
      outer?.throwIfAborted()
      if(e instanceof CatalogError)throw e
      throw new CatalogError('audiusOffline')
    }
  }
  async search(query:string,page:number,signal?:AbortSignal) {
    const size=24
    page=Number.isInteger(page)&&page>0&&page<=500?page:1
    if(!text(query))return {songs:[],page,hasMore:false}
    const data=await this.read('tracks/search',{query:text(query),limit:String(size+1),offset:String((page-1)*size)},signal)
    if(!Array.isArray(data))throw new CatalogError('audiusOffline')
    const songs=data.slice(0,size).map(publicTrack).filter((s):s is Song=>!!s)
    return {songs,page,hasMore:data.length>size}
  }
  async stream(origin:SongOrigin,signal?:AbortSignal){
    const id=trackKey(origin.songId)
    if(!id || origin.providerId!==AUDIUS || origin.platform!=='audius')throw new CatalogError('audiusRights')
    const info=publicTrack(await this.read('tracks/'+id,{},signal))
    if(info?.origins[0]?.songId!==id)throw new CatalogError('audiusRights')
    return api+'tracks/'+id+'/stream?app_name=LISN'
  }
  readonly provider:SourceProvider={
    name:'Audius',id:AUDIUS,kind:'catalog',caps:{platforms:['audius'],qualities:['128k'],supportsSearch:true},
    health:{status:'ok',okCount:0,failCount:0},
    resolveUrl:o=>this.stream(o),
    search:async(q,page)=>(await this.search(q,page)).songs
  }
}
