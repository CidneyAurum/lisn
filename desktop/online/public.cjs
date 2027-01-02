'use strict'
// Public catalogue parsers. Never execute the remote page, follow arbitrary links or request paid content.
const {durationOk}=require('./core.cjs')
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
let toTraditional,toSimplified
function traditional(s){
 if(!/[\u3400-\u9fff]/.test(s))return s
 toTraditional??=require('./opencc.cjs').Converter({from:'cn',to:'tw'})
 return toTraditional(s)
}
function simplified(s){
 if(!/[\u3400-\u9fff]/.test(s))return s
 toSimplified??=require('./opencc.cjs').Converter({from:'tw',to:'cn'})
 return toSimplified(s)
}
const text=value=>String(value||'').trim().replace(/\s+/g,' ').slice(0,180)
const unescape=s=>String(s||'').replace(/&#(?:x([a-f\d]+)|(\d+));/gi,(_,hex,n)=>{
  const cp=hex?parseInt(hex,16):Number(n)
  return cp>0&&cp<=0x10ffff?String.fromCodePoint(cp):''
}).replaceAll('&quot;','"').replaceAll('&apos;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')
const visible=s=>text(unescape(String(s||'').replace(/<[^>]*>/g,'')))
const number=s=>/^[1-9]\d{0,14}$/.test(String(s))
const fmaBase='https://freemusicarchive.org'
const streetBase='https://streetvoice.com'
function cleanUrl(input,host,route,query=false){
 if(typeof input!=='string'||input.length>3072)return false
 try{
  const u=new URL(input)
  return u.protocol==='https:'&&u.hostname===host&&!u.username&&!u.password&&!u.port&&!u.hash&&
    !/%2f|%5c|%00/i.test(u.pathname)&&route.test(u.pathname)&&(query||!u.search)
 }catch{return false}
}
function fmaArt(value){
  try{
    const u=new URL(value)
    if(u.origin!==fmaBase||u.pathname!=='/image/'||u.hash||u.username||u.password)return
    const p=u.searchParams.get('file')
    if(!/^images\/(?:albums|tracks)\/[a-zA-Z0-9_.-]+\.(?:png|jpe?g)$/i.test(p))return
    return fmaBase+'/image/?'+new URLSearchParams({file:p,width:'290',height:'290',type:p.startsWith('images/albums/')?'album':'track'})
  }catch{}
}
const fmaPage=url=>cleanUrl(url,'freemusicarchive.org',/^\/music\/[^/]+\/[^/]+\/[^/]+\/?$/)
const fmaStream=url=>cleanUrl(url,'freemusicarchive.org',/^\/track\/[^/]+\/stream\/$/)
const fmaEdge=url=>cleanUrl(url,'files.freemusicarchive.org',/^\/storage-freemusicarchive-org\/.+\.mp3$/i,true)
const streetList=url=>cleanUrl(url,'akhls.streetvoice.com',/^\/music\/.+\.m3u8$/i,true)
const segment=url=>cleanUrl(url,'akhls.streetvoice.com',/^\/music\/.+\.ts$/i,true)
const streetArt=url=>cleanUrl(url,'akstatic.streetvoice.com',/^\/(?:song_covers|profile_images|album_covers)\/.+\.(?:png|webp|jpe?g)$/i,true)
function getClock(duration){
 const pieces=String(duration||'').split(':')
 if(pieces.length<2||pieces.length>3||pieces.some((v,i)=>!/^\d{1,3}$/.test(v)||(i&&Number(v)>59)))return 0
 const sec=pieces.reduce((sum,x)=>sum*60+Number(x),0)
 return sec>0&&sec<86400?sec:0
}
function parseFma(html){
 const rows=new Map()
 for(const chunk of html.split("data-track-info='").slice(1,76)){
   const end=chunk.indexOf("'")
   if(end<1||end>12000)continue
   let r
   const json=chunk.slice(0,end)
   try{r=JSON.parse(json)}catch{try{r=JSON.parse(unescape(json))}catch{continue}}
   if(!number(r?.id)||!text(r.title)||!text(r.artistName)||!fmaStream(r.playbackUrl)||!r.handle)continue
   const handle=String(r.handle)
   if(new URL(r.playbackUrl).pathname.split('/')[2]!==handle)continue
   const block=chunk.slice(end,12000)
   const href=unescape(/ptxt-track[^>]*>\s*<a[^>]+href="([^"]+)"/i.exec(block)?.[1])
   const page=fmaPage(href)?href:r.url
   if(!fmaPage(page)||!new URL(page).pathname.endsWith('/'+handle+'/'))continue
   const seconds=getClock(/>\s*((?:\d{1,3}:)?\d{1,3}:\d\d)\s*</.exec(block)?.[1])
   const raw=visible(/ptxt-album[^>]*>\s*<a[^>]*>([\s\S]{1,500}?)<\/a>/.exec(block)?.[1]||r.albumTitle)
   const id=String(r.id)
   if(!seconds&&rows.has(id))continue
   rows.set(id,{platform:'fm',id,title:text(r.title),artist:text(r.artistName),album:['-','Unnamed album'].includes(raw)?'':raw,
     duration:seconds,scope:'public',page,stream:r.playbackUrl})
 }
 return [...rows.values()]
}
function parseStreet(html){
 const result=new Map()
 for(const part of html.split(/<li\s+class="[^"]*\bwork-item\b[^"]*\bitem_box\b[^"]*">/).slice(1,32)){
   const item=part.slice(0,10000)
   const head=/<h4\b[^>]*>\s*<a[^>]*href="\/[^/"]+\/songs\/(\d+)\/"[^>]*>([\s\S]{1,860}?)<\/a>/.exec(item)
   const artist=visible(/<h5\b[^>]*>\s*<a[^>]*>([\s\S]{1,720}?)<\/a>/.exec(item)?.[1])
   const button=/<button\b[^>]*\bbtn-play\b[^>]*>/.exec(item)?.[0]
   if(!head||!artist||!button||button.includes('disabled')||!button.includes('data-id="'+head[1]+'"')||!number(head[1]))continue
   const title=visible(head[2])
   const art=unescape(/<img\b[^>]*src="([^"]+)"/.exec(item)?.[1])
   if(title)result.set(head[1],{id:head[1],platform:'sv',scope:'public',title,artist,album:'',duration:0,art:streetArt(art)?art:undefined})
 }
 return [...result.values()]
}
function validateStreet(row,data){
 if(!number(row.id)||data?.type!=='song'||String(data.id)!==row.id||norm(data.name)!==norm(row.title)||
    norm(data.user?.profile?.nickname||data.user?.username)!==norm(row.artist))throw Error('mismatch')
 if(data.public!==true||data.enable!==true||data.is_blocked!==false||data.draft!==false||
    data.schedule===true||data.is_auditioning!==false||data.exclusive||data.user?.profile?.is_blocked||
    data.is_premium||data.is_paid||data.is_private||data.is_preview||data.is_playable===false)throw Error('permission')
 if(!durationOk(row.duration,data.length))throw Error('length')
 return data.length
}
function plainManifest(text,base,expected){
 if(!streetList(base)||!text.startsWith('#EXTM3U')||text.length>280000||!text.trimEnd().endsWith('#EXT-X-ENDLIST'))throw Error('unavailable')
 let duration=0,pending=0
 const parts=[]
 for(const line of text.split(/\r?\n/)){
   const t=line.trim()
   if(!t)continue
   if(t.startsWith('#EXTINF:')){
     if(pending||!/^#EXTINF:[0-9]+(?:\.[0-9]+)?,/.test(t))throw Error('unavailable')
     pending=Number(t.slice(8).split(',')[0])
     if(!(pending>0&&pending<=45))throw Error('unavailable')
     continue
   }
   if(/^#(?:EXTM3U|EXT-X-ENDLIST|EXT-X-INDEPENDENT-SEGMENTS|EXT-X-(?:VERSION|MEDIA-SEQUENCE|TARGETDURATION):\d+|EXT-X-PLAYLIST-TYPE:VOD)$/.test(t))continue
   if(t.startsWith('#')||!pending||parts.length>=1800)throw Error('permission')
   const href=new URL(t,base).href
   if(!segment(href))throw Error('permission')
   parts.push({href,time:pending})
   duration+=pending;pending=0
 }
 if(!parts.length||pending||!durationOk(expected,duration))throw Error('length')
 return {parts,duration}
}
function sanitizedManifest(parts){
 const target=Math.ceil(Math.max(...parts.map(s=>s.time)))
 return ['#EXTM3U','#EXT-X-VERSION:3','#EXT-X-TARGETDURATION:'+target,'#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-PLAYLIST-TYPE:VOD',
    ...parts.flatMap((p,i)=>['#EXTINF:'+p.time+',',i+'.ts']),'#EXT-X-ENDLIST',''].join('\n')
}
async function publicBody(res,max){
 if(!res.ok||!res.body||Number(res.headers.get('content-length'))>max){
   await res.body?.cancel();throw Error([401,403,451].includes(res.status)?'permission':'unavailable')
 }
 let size=0
 const buffers=[]
 for await(const b of res.body){
   size+=b.byteLength
   if(size>max)throw Error('unavailable')
   buffers.push(b)
 }
 return Buffer.concat(buffers)
}
function extension(get){
 async function read(url,signal,format='html',method='GET'){
   const page=format==='html'
   const res=await get(url,{method,credentials:'omit',cache:'no-store',redirect:page?'follow':'error',
     headers:{Accept:page?'text/html':format==='json'?'application/json':'*/*','User-Agent':'LISN/2.0 (+https://github.com/CidneyAurum/lisn)'},
     signal:AbortSignal.any([signal,AbortSignal.timeout(11000)])})
   if(res.url&&new URL(res.url).origin!==new URL(url).origin){await res.body?.cancel();throw Error('permission')}
   const type=res.headers.get('content-type')||''
   if(res.ok&&((page&&!type.includes('text/html'))||(format==='json'&&!type.includes('json')))){
      await res.body?.cancel();throw Error('unavailable')
   }
   const bytes=await publicBody(res,page?3200000:format==='segment'?9000000:440000)
   if(format==='segment')return bytes
   return format==='json'?JSON.parse(bytes.toString('utf8')):bytes.toString('utf8')
 }
 return {
   fm:async(q,signal)=>parseFma(await read(fmaBase+'/search/?'+new URLSearchParams({quicksearch:q,pageSize:'25',page:'1'}),signal)).filter(t=>t.duration),
   sv:async(q,signal)=>parseStreet(await read(streetBase+'/search/?'+new URLSearchParams({q:traditional(q),type:'song',page:'1'}),signal)),
   async detail(row,signal){
     if(!number(row.id))throw Error('mismatch')
     if(row.platform==='fm'){
       if(!fmaPage(row.page))throw Error('mismatch')
       const page=await read(row.page,signal)
       const match=parseFma(page).find(v=>v.id===row.id)
       if(!match||norm(match.title)!==norm(row.title)||norm(match.artist)!==norm(row.artist))throw Error('mismatch')
       if(!/rel="license"[^>]*href="https?:\/\/creativecommons\.org\/(?:licenses|publicdomain)\//i.test(page))throw Error('permission')
       if(!durationOk(row.duration,match.duration))throw Error('length')
       const image=/\bsrc="(https:\/\/freemusicarchive\.org\/image\/\?file=[^"]{1,1024})"/.exec(page)?.[1]
       if(image)row.art=fmaArt(unescape(image))
       return {source:match.stream,duration:match.duration}
     }
     if(row.platform!=='sv')throw Error('unavailable')
     const base=streetBase+'/api/v5/song/'+row.id+'/'
     const seconds=validateStreet(row,await read(base,signal,'json'))
     const source=(await read(base+'hls/file/',signal,'json','POST'))?.file
     if(!streetList(source))throw Error('permission')
     const list=plainManifest(await read(source,signal,'manifest'),source,seconds)
     return {source,duration:list.duration,parts:list.parts}
   },
   async fragment(record,index,signal){
     if(record?.key!=='sv'||!Array.isArray(record.parts))throw Error('permission')
     if(index==='manifest')return sanitizedManifest(record.parts)
     const part=Number.isInteger(index)?record.parts[index]:null
     if(!part||!segment(part.href))throw Error('permission')
     const data=await read(part.href,signal,'segment')
     // Some CDNs label .ts as a translation file. Require transport-stream sync bytes.
     if(data.length<564||data[0]!==71||data[188]!==71||data[376]!==71)throw Error('decode')
     return data.buffer.slice(data.byteOffset,data.byteOffset+data.length)
   }
 }
}
module.exports={fmaArt,traditional,simplified,extension,fmaPage,fmaStream,fmaEdge,streetList,streetArt,parseFma,parseStreet,validateStreet,plainManifest,sanitizedManifest}
