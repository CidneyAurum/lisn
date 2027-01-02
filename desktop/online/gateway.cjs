'use strict'
const {randomUUID}=require('node:crypto')
const {sources,safe,norm,artwork}=require('./sources.cjs')
const {exactRows,durationOk}=require('./core.cjs')

const {scopeKey}=require('./vault.cjs')
const {trustedAudio}=require('./account.cjs')
const publicFields=t=>({id:t.id,platform:t.platform,artist:t.artist,title:t.title,album:t.album,
  duration:t.duration,hasCover:!!(t.art||t.hasCover),scope:scopeKey(t)})
const {fmaEdge,simplified}=require('./public.cjs')
const apiNames=['bc','au','sv','fm']
// Temporary R2 access belongs exclusively to an Audius first-party redirect.
// No user supplied CDN links, further hops from R2, downloads or credentials.
function objectEdge(from,to,site){
  if(site!=='au')return false
  try{
    const previous=new URL(from),u=new URL(to)
    if(!safe(from,site)||previous.hostname!=='creatornode.audius.co'||!previous.pathname.startsWith('/tracks/'))return false
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
      /^validator\.[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/.test(u.hostname)&&
      u.pathname.length>1&&u.searchParams.has('X-Amz-Signature')&&!u.searchParams.has('response-content-disposition')
  }catch{return false}
}
const marker='lisn-stream://current/'
class Gateway{
  constructor(net,trace=()=>{},vault,account){
    this.vault=vault;this.account=account
    this.net=net
    this.sources=sources((url,init)=>net.fetch(url,init))
    this.records=new Map();this.media=new Map();this.trace=trace
    this.session=0
    this.details=new Map()
    this.matches=new Map()
    this.keep=new Set()
    this.stop()
  }
  pin(handles){
    this.keep=new Set(handles.filter(h=>this.records.has(h)).slice(0,501))
  }
  async cover(req){
    if(req.method!=='GET'||!/^lisn-art:\/\/item\/[0-9a-f-]{36}$/.test(req.url))return new Response(null,{status:404})
    const row=this.records.get(req.url.split('/').at(-1))
    if(row?.platform==='file'){
      try{return await this.vault.art(row)}catch{return new Response(null,{status:404})}
    }
    const url=row?.platform==='wy'?(trustedAudio(row.art)?row.art:null):row&&artwork(row.art,row.platform)
    if(!url)return new Response(null,{status:404})
    try{
      const result=await this.net.fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(6500)})
      const mime=(result.headers.get('content-type')||'').split(';')[0]
      const cap=1800000
      if(!result.ok||!/^image\/(jpeg|png|webp)$/.test(mime)||Number(result.headers.get('content-length'))>cap){
        await result.body?.cancel()
        throw Error('artwork')
      }
      const parts=[]
      let size=0
      for await(const b of result.body){size+=b.byteLength;if(size>cap)throw Error('size');parts.push(b)}
      return new Response(Buffer.concat(parts),{headers:{'content-type':mime,'cache-control':'private, max-age=300','x-content-type-options':'nosniff'}})
    }catch{return new Response(null,{status:404})}
  }
  stop(){
    this.controller?.abort()
    this.controller=new AbortController()
    this.session++
    this.media.clear()
  }
  issue(item){
    const handle=randomUUID()
    this.records.set(handle,item)
    while(this.records.size>3500){
      const oldest=this.records.keys().next().value
      if(this.keep.has(oldest)){
        const saved=this.records.get(oldest)
        this.records.delete(oldest);this.records.set(oldest,saved)
      }else{
        this.records.delete(oldest)
        this.details.delete(oldest)
      }
    }
    return {...publicFields(item),handle}
  }
  async artist(handle){
    const row=this.records.get(handle)
    if(!row||row.platform!=='bc')throw Error('stale')
    this.queryController?.abort()
    const signal=(this.queryController=new AbortController()).signal
    const items=await this.sources.artist(row,signal)
    signal.throwIfAborted()
    return {rows:items.map(t=>this.issue(t))}
  }
  async search(q,specific='auto',notify){
    this.queryController?.abort()
    const signal=(this.queryController=new AbortController()).signal
    if(typeof q!=='string'||!q.trim())return {rows:[],failed:[]}
    const key=q.trim().slice(0,165)
    const names=specific==='auto'?apiNames:apiNames.filter(k=>k===specific)
    const toText=s=>simplified(String(s||'').normalize('NFKC').toLowerCase())
    const query=norm(toText(key))
    const queryWords=toText(key).match(/[\p{L}\p{N}]+/gu)||[]
    const ranked=new Map(),failed=[]
    let done=0
    const snapshot=()=>({
      rows:[...ranked.values()].sort((a,b)=>b.score-a.score||a.order-b.order).map(t=>t.row),
      failed:[...failed],pending:names.length-done
    })
    const score=t=>{
      const title=toText(t.title),artist=toText(t.artist)
      if([norm(artist+title),norm(title+artist)].includes(query))return 5
      if(norm(title)===query)return 4
      if(norm(artist)===query)return 3
      const terms=(title+' '+artist+' '+toText(t.album)).match(/[\p{L}\p{N}]+/gu)||[]
      for(const word of queryWords){
        const pos=terms.findIndex(part=>/^[a-z0-9]+$/.test(word)?part===word:part.includes(word))
        if(pos===-1)return 0
        terms.splice(pos,1)
      }
      return queryWords.length?1:0
    }
    await Promise.all(names.map(async (k,order)=>{
      try{
        const batch=await this.sources[k](key,signal)
        if(signal.aborted)return
        for(const t of batch){
          const id=t.platform+':'+t.id
          const weight=score(t)
          if(weight&&!ranked.has(id))ranked.set(id,{row:this.issue(t),score:weight,order})
        }
      }catch{failed.push(k)}
      done++
      if(!signal.aborted&&notify&&done<names.length&&ranked.size)notify(snapshot())
    }))
    return signal.aborted?{error:'cancelled'}:snapshot()
  }
  async check(handle){
    const row=this.records.get(handle)
    if(!row)throw Error('stale')
    if(row.platform==='file'){this.vault.resolve(row);return {...publicFields(row),handle}}
    if(row.platform==='wy'){
      await (await this.account()).media(row,'play',AbortSignal.timeout(10500))
      return {...publicFields(row),handle}
    }
    const detail=await this.sources.detail(row,AbortSignal.timeout(12500))
    row.duration=detail.duration
    this.details.set(handle,{info:detail,until:Date.now()+25000})
    if(this.details.size>24)this.details.delete(this.details.keys().next().value)
    return {...publicFields(row),handle}
  }
  async backup(handle,current){
    const row=this.records.get(handle)
    if(!row||!row.duration||!apiNames.includes(row.platform))throw Error('missing')
    const signal=this.controller.signal
    const from=apiNames.includes(current)?current:row.platform
    const order=apiNames.filter(k=>k!==from).sort((a,b)=>Number(b===row.platform)-Number(a===row.platform))
    const matches=await Promise.allSettled(order.map(async key=>{
      if(key===row.platform)return {item:row,media:await this.sources.detail(row,signal)}
      return this.sources.match(row,key,signal)
    }))
    signal.throwIfAborted()
    for(let i=0;i<order.length;i++){
      const result=matches[i].value
      if(!result)continue
      this.matches.clear()
      if(order[i]===row.platform)this.details.set(handle,{info:result.media,until:Date.now()+15000})
      else this.matches.set(handle,{result,until:Date.now()+15000})
      return {matched:true,site:order[i]}
    }
    throw Error('mismatch')
  }
  async tryDevice(handle,repair=false){
    const row=this.records.get(handle)
    if(!row||!row.duration)throw Error('missing')
    this.stop()
    const signal=this.controller.signal
    const local=await this.vault.sameFile(row,signal)
    if(!local)throw Error('mismatch')
    const value=await this.vault.open(local,signal,repair)
    signal.throwIfAborted()
    const url=marker+randomUUID()
    this.media.set(url,{...value,key:'file'})
    return {url,track:{...publicFields(local),handle},epoch:this.session,repairable:value.repairable,missing:value.missingMs}
  }
  async open(handle,alternate=false,repair=false,site){
    const row=this.records.get(handle)
    if(!row)throw Error('stale')
    if(!apiNames.includes(row.platform)){
      if(alternate||!['file','wy'].includes(row.platform))throw Error('permission')
      this.stop()
      const signal=this.controller.signal
      const value=row.platform==='file'?await this.vault.open(row,signal,repair):await (await this.account()).media(row,'play',signal)
      signal.throwIfAborted()
      const url=marker+randomUUID()
      this.media.set(url,{...value,key:row.platform})
      return {url,track:{...publicFields(row),handle},epoch:this.session,repairable:value.repairable,missing:value.missingMs}
    }
    this.stop()
    const signal=this.controller.signal
    let issued=null,error='unavailable'
    const key=alternate?(site||(row.platform==='au'?'bc':'au')):row.platform
    if(!apiNames.includes(key)||alternate&&key===row.platform)throw Error('permission')
    try{
      if(key===row.platform){
        const prior=this.details.get(handle)
        this.details.delete(handle)
        const detail=prior?.until>Date.now()?prior.info:await this.sources.detail(row,signal)
        row.duration=detail.duration
        issued={item:row,media:detail}
      }else{
        if(!row.duration)throw Error('missing')
        const match=this.matches.get(handle)
        this.matches.delete(handle)
        issued=match?.until>Date.now()&&match.result.item.platform===key?match.result:await this.sources.match(row,key,signal)
        if(!issued)throw Error('mismatch')
      }
    }catch(e){error=e.message}
    signal.throwIfAborted()
    if(!issued)throw Error(error)
    const {item,media}=issued
    if(!safe(media.source,key)||!durationOk(item.duration,media.duration))throw Error('permission')
    if(key!==row.platform&&!exactRows(row,[item]).length)throw Error('mismatch')
    const url=marker+randomUUID()
    this.media.set(url,{...media,key})
    return {url,track:{...publicFields(item),handle},epoch:this.session,segmented:key==='sv'}
  }
  async fragment(ticket,index){
    const token=this.media.get(ticket)
    if(!token||token.key!=='sv')throw Error('stale')
    const {signal}=this.controller
    const value=await this.sources.fragment(token,index,signal)
    signal.throwIfAborted()
    if(index===0)this.trace({phase:'segments',key:'sv',count:token.parts.length,bytes:value.byteLength})
    return value
  }
  async stream(req){
    const token=this.media.get(req.url)
    if(!token||token.key==='sv'||!['HEAD','GET'].includes(req.method))return new Response(null,{status:404})
    if(token.key==='file'){
      try{return token.read(req)}catch{return new Response(null,{status:410})}
    }
    const range=req.headers.get('range')
    if(range&&!/^bytes=\d{1,13}-\d{0,13}$/.test(range))return new Response(null,{status:416})
    const epoch=this.session
    const signal=this.controller.signal
    let href=token.source,edge=false
    const trusted=address=>token.key==='wy'?trustedAudio(address):safe(address,token.key)
    try{
      for(let n=0;n<4;n++){
        if(!edge&&!trusted(href))throw Error('domain')
        let res
        const limiter=new AbortController()
        const timer=setTimeout(()=>limiter.abort(),11000)
        try{
          const fetchMedia=token.key!=='bc'?globalThis.fetch:this.net.fetch.bind(this.net)
          res=await fetchMedia(href,{method:req.method,headers:range?{Range:range}:{},credentials:'omit',redirect:'manual',
            cache:'no-store',signal:AbortSignal.any([limiter.signal,signal])})
        }finally{clearTimeout(timer)}
        if(epoch!==this.session){await res.body?.cancel();throw Error('cancelled')}
        if([301,302,303,307,308].includes(res.status)){
          await res.body?.cancel()
          const location=res.headers.get('location')
          if(edge||!location)throw Error('redirect')
          const redirect=new URL(location,href).href
          edge=token.key==='fm'?safe(href,'fm')&&fmaEdge(redirect):objectEdge(href,redirect,token.key)
          href=new URL(location,href).href
          this.trace({phase:'redirect',key:token.key,status:res.status,allowed:edge||trusted(href)})
          continue
        }
        const mime=(res.headers.get('content-type')||'').split(';')[0].toLowerCase()
        const span=res.headers.get('content-range')||''
        const total=Number(res.status===206?span.match(/^bytes \d+-\d+\/(\d+)$/)?.[1]:res.headers.get('content-length'))
        if(![200,206].includes(res.status)||!['audio/mpeg','audio/mp3','audio/aac','audio/mp4','audio/ogg','audio/flac','audio/x-flac','application/octet-stream'].includes(mime)||
           res.status===206&&(!total||Number(span.split(' ')[1].split('-')[0])!==Number((range||'bytes=0-').split('=')[1].split('-')[0]))||token.duration>=30&&total>0&&total/token.duration<2000){
          await res.body?.cancel()
          this.trace({phase:'reject',key:token.key,status:res.status,mime,bytes:total||0})
          return new Response(null,{status:422})
        }
        const headers={'content-type':mime,'cache-control':'no-store','x-content-type-options':'nosniff'}
        for(const name of ['content-length','content-range','accept-ranges'])if(res.headers.has(name))headers[name]=res.headers.get(name)
        this.trace({phase:'stream',key:token.key,status:res.status,mime,bytes:total||0})
        return new Response(req.method==='HEAD'?null:res.body,{status:res.status,headers})
      }
    }catch(e){this.trace({phase:'transport',key:token.key,kind:['domain','cancelled','redirect'].includes(e.message)?e.message:e.name})}
    return new Response(null,{status:502})
  }
}
module.exports={Gateway,objectEdge,apiNames}
