'use strict'
const {extension,fmaStream,streetList,streetArt,fmaArt}=require('./public.cjs')
const {searchTracks,extractDataTralbum}=require('./bandcamp.cjs')
const {exactRows,durationOk}=require('./core.cjs')
const norm=x=>String(x||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
const label=x=>String(x||'').trim().slice(0,184)
const audioBase='https://api.audius.co/v1/'
function safe(input,name){
  if(name==='sv')return streetList(input)
  if(name==='fm')return fmaStream(input)
  try{
    const u=new URL(input)
    if(u.protocol!=='https:'||u.username||u.password||u.port)return false
    const host=u.hostname
    if(name==='track')return /^[a-z0-9-]+\.bandcamp\.com$/.test(host)&&/^\/track\/[a-z0-9-]+\/?$/i.test(u.pathname)
    if(name==='bc')return /^[a-z0-9.-]+\.bcbits\.com$/.test(host)&&!/[?&](?:preview|download|share_key)=/i.test(u.search)
    if(name==='au')return /(^|\.)(audius\.co|audius\.org|audius-content\.com)$/.test(host)&&!/[?&](?:preview|download|share_key)=/i.test(u.search)
  }catch{}
  return false
}
function artwork(input,k){
  if(k==='fm')return fmaArt(input)
  if(k==='sv')return streetArt(input)?input:undefined
  try{
   const u=new URL(input)
   if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash)return
   if(k==='bc'&&/^f[0-9]+\.bcbits\.com$/.test(u.hostname)&&/^\/img\/a[0-9]{7,14}_[0-9]+\.jpg$/.test(u.pathname))return u.href
   if(k==='au'&&safe(input,'au')&&/\/(?:150x150|480x480)\.(?:jpg|jpeg|png|webp)$/i.test(u.pathname))return u.href
  }catch{}
}
const bandUrl=row=>{
 if(!safe(row.page||row.url,'track'))throw Error('mismatch')
 const u=new URL(row.page||row.url)
 return u.origin+u.pathname
}
const bandFields=rec=>({
  id:String(rec.id),platform:'bc',title:label(rec.name),artist:label(rec.artist),
  album:label(rec.album),art:artwork(rec.imageUrl,'bc'),duration:0,scope:'public',page:bandUrl(rec)
})
function audiusFields(t){
 if(!t||!t.title||!t.user?.name||typeof t.id!=='string'||!/^[a-zA-Z0-9]{3,32}$/.test(t.id)||!Number.isFinite(t.duration)||t.duration<=0||
   t.is_streamable!==true||t.access?.stream!==true||t.is_unlisted||t.is_delete||t.is_hidden||
   t.is_available===false||t.is_stream_gated||t.stream_conditions!=null||t.is_premium)return null
 return {id:t.id,platform:'au',title:label(t.title),artist:label(t.user.name),duration:t.duration,album:label(t.album?.title),art:artwork(t.artwork?.['150x150']||t.artwork?.['480x480'],'au'),scope:'public'}
}
async function bounded(response,limit){
 if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit){
   await response.body?.cancel();throw Error('unavailable')
 }
 const buffers=[]
 let size=0
 for await(const chunk of response.body){
   size+=chunk.byteLength
   if(size>limit)throw Error('unavailable')
   buffers.push(chunk)
 }
 return Buffer.concat(buffers).toString('utf8')
}
function attribute(text){
 return text.replaceAll('&quot;','"').replaceAll('&#34;','"').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')
}
function discography(row,html){
 const base=new URL(bandUrl(row)).origin
 const band=JSON.parse(attribute(/\bdata-band="([^"]+)"/.exec(html)?.[1]||'{}'))
 if(!band.id||norm(band.name)!==norm(row.artist))throw Error('mismatch')
 const results=new Map()
 const add=(id,title,href,art)=>{
   if(!title||!/^\d+$/.test(String(id))||!href?.startsWith('/track/'))return
   const url=new URL(href,base)
   if(!safe(url,'track')||url.origin!==base)return
   results.set(String(id),bandFields({id,name:attribute(title).trim(),artist:row.artist,url:url.href,imageUrl:art}))
 }
 for(const [full] of html.matchAll(/<li\s[^>]*\bdata-item-id="track-\d+"[^>]*>[\s\S]*?<\/li>/ig)){
    if(/data-band-id="(\d+)"/.exec(full)?.[1]!==String(band.id))continue
    const id=/data-item-id="track-(\d+)"/.exec(full)?.[1]
    const href=/href="(\/track\/[^"]+)"/.exec(full)?.[1]
    const title=/<p[^>]*class="title"[^>]*>([^<]*)/i.exec(full)?.[1]
    const art=/<img[^>]*\bsrc="([^"]+)"/.exec(full)?.[1]
    add(id,title,href,art)
 }
 const extra=JSON.parse(attribute(/\bdata-client-items="([^"]+)"/.exec(html)?.[1]||'[]'))
 for(const item of Array.isArray(extra)?extra:[]){
    if(item.type!=='track'||item.band_id!==band.id)continue
    const art=item.art_id?'https://f4.bcbits.com/img/a'+String(item.art_id).padStart(10,'0')+'_2.jpg':null
    add(item.id,item.title,item.page_url,art)
 }
 return [...results.values()].slice(0,120)
}
function decodeMeta(html){
 // Pass only the metadata attribute to Nuclear. No code, frames or images are executed.
 const raw=/<script\b[^>]*?\bdata-tralbum="([^"]+)"/i.exec(html)?.[1]
 if(!raw)throw Error('unavailable')
 const attr=attribute(raw)
 return extractDataTralbum({querySelector:s=>s==='script[data-tralbum]'?{getAttribute:k=>k==='data-tralbum'?attr:null}:null})
}
function bandAllowed(row,meta){
 const t=meta?.trackinfo?.find(x=>String(x?.track_id)===row.id)
 if(!t||!Number.isFinite(t.duration)||t.duration<=0||norm(t.title)!==norm(row.title)||norm(t.artist||meta.artist)!==norm(row.artist))throw Error('mismatch')
 if(t.streaming!==1||t.private||t.is_draft||t.unreleased_track||t.album_preorder||meta.current?.streaming_disabled||
    !safe(t.file?.['mp3-128'],'bc'))throw Error('permission')
 if(row.duration&&!durationOk(row.duration,t.duration))throw Error('length')
 return {duration:t.duration,source:t.file['mp3-128']}
}
function sources(get){
  const extraSources=extension(get)
  async function json(url,init,signal){
    const r=await get(url,{...init,credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(9500)])})
    if(!r.headers.get('content-type')?.includes('json')){await r.body?.cancel();throw Error('unavailable')}
    return JSON.parse(await bounded(r,4500000))
  }
  async function bc(q,signal){
    const extra=new Map()
    const api=async(url,init)=>{
      const data=await json(url,init,signal)
      for(const t of (data.auto?.results||[]).slice(0,16)){
        if(t.type==='t'&&t.band_name&&t.id)extra.set(String(t.id),{artist:t.band_name,album:t.album_name})
      }
      return {ok:true,json:async()=>data}
    }
    const results=await searchTracks(api,q,16)
    return results.filter(t=>t.type==='t'&&extra.has(String(t.id))&&safe(t.url,'track')).map(t=>bandFields({...t,...extra.get(String(t.id))}))
  }
  async function au(q,signal){
    const a=await json(audioBase+'tracks/search?'+new URLSearchParams({query:q,limit:'25',app_name:'LISN'}),{},signal)
    if(!Array.isArray(a.data))throw Error('unavailable')
    return a.data.map(audiusFields).filter(Boolean)
  }
  async function detail(row,signal){
    if(row.platform==='sv'||row.platform==='fm')return extraSources.detail(row,signal)
    if(row.platform==='bc'){
      const res=await get(bandUrl(row),{credentials:'omit',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(11000)]),
        redirect:'error',headers:{Accept:'text/html'}})
      if(!res.headers.get('content-type')?.includes('text/html')){await res.body?.cancel();throw Error('unavailable')}
      return bandAllowed(row,decodeMeta(await bounded(res,4000000)))
    }
    if(row.platform!=='au'||!/^[A-Za-z0-9]{3,32}$/.test(row.id))throw Error('mismatch')
    const req=audioBase+'tracks/'+row.id
    const item=audiusFields((await json(req+'?app_name=LISN',{},signal)).data)
    if(!item)throw Error('permission')
    if(item.id!==row.id||norm(item.artist)!==norm(row.artist)||norm(item.title)!==norm(row.title)||
      !durationOk(row.duration,item.duration))throw Error('mismatch')
    return {source:req+'/stream?app_name=LISN',duration:item.duration}
  }
  async function match(row,k,signal){
    if(!['bc','au','sv','fm'].includes(k)||row.scope!=='public'||!row.duration)return null
    const results=await ({bc,au,sv:extraSources.sv,fm:extraSources.fm})[k](row.title+' '+row.artist,signal)
    const candidates=results.filter(t=>norm(t.artist)===norm(row.artist)&&norm(t.title)===norm(row.title))
    if(candidates.length!==1||!row.duration)return null
    const item=candidates[0]
    const media=await detail(item,signal)
    const verified={...item,duration:media.duration}
    if(exactRows(row,[verified]).length!==1)return null
    return {item:verified,media}
  }
  async function artist(row,signal){
    if(row.platform!=='bc')throw Error('unsupported')
    const url=new URL('/music',bandUrl(row))
    const r=await get(url.href,{redirect:'error',credentials:'omit',cache:'no-store',
      signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),headers:{Accept:'text/html'}})
    if(!r.headers.get('content-type')?.includes('text/html')){await r.body?.cancel();throw Error('unavailable')}
    return discography(row,await bounded(r,3000000))
  }
  return {...extraSources,bc,au,detail,match,artist}
}
module.exports={discography,artwork,safe,sources,audiusFields,bandAllowed,norm,decodeMeta}
