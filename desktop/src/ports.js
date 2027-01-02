// SPDX-License-Identifier: AGPL-3.0-only
// Host integrations. The standalone HTML does not receive any credentials or plugin code.
const blocked=r=>r.canPlay===false||r.isTrial||r.freeTrialInfo||r.isPreview||r.preview||r.trial||r.trialInfo||r.drm||r.encrypted||r.restricted
const identity=s=>({title:s.title,artist:s.artist,album:s.album,duration:s.duration})
const sourceInfo=(row,key)=>({...identity(row),platform:key,id:String(row.id),scope:'public'})
function allowedAdapter({key,backend,authorized,allows}){
 if(!key||!backend||authorized!==true||typeof allows!=='function')throw Error('来源未授权')
 return {key,backend,enabled:true,authorized:true,allows}
}
export function musicFreePort(options,bridge,hash){
 const p=allowedAdapter(options)
 const invoke=(method,args)=>bridge.callPluginMethod({hash,method,args})
 const rows=new WeakMap()
 p.search=async(q,signal)=>{
   signal.throwIfAborted()
   const page=await invoke('search',[(q.title+' '+q.artist).trim(),1,'music'])
   signal.throwIfAborted()
   return (page?.data||[]).filter(r=>r?.id!=null&&!blocked(r)).slice(0,50).map(row=>{
     const visible=sourceInfo(row,p.key);rows.set(visible,row)
     return visible
   })
 }
 p.resolve=async(item,quality,signal)=>{
   signal.throwIfAborted()
   const record=rows.get(item)
   if(!record||blocked(record))return {canPlay:false}
   const result=await invoke('getMediaSource',[record,quality])
   signal.throwIfAborted()
   return result
 }
 return p
}
export function lxPort(options,request,register){
 const p=allowedAdapter(options)
 const issued=new WeakMap()
 p.bind=record=>{
   if(!record?.songmid||!['kw','kg','tx','wy'].includes(record.source))throw Error('缺少原平台标识')
   const item={platform:p.key,id:String(record.songmid),title:record.name,artist:record.singer,album:record.albumName,
     scope:'public',duration:Number(record.durationMs)/1000}
   issued.set(item,record)
   return item
 }
 if(register)p.search=async(q,signal)=>(await register(q,signal)).map(p.bind)
 p.resolve=async(item,quality,signal)=>{
   const record=issued.get(item)
   if(!record)return null
   if(blocked(record))return {canPlay:false}
   const type={standard:'128k',high:'320k',super:'flac',low:'128k'}[quality]
   if(!type)return null
   signal.throwIfAborted()
   const reply=await request({action:'musicUrl',source:record.source,info:{type,musicInfo:record}},signal)
   signal.throwIfAborted()
   if(!reply)return null
   if(blocked(reply)||reply.status===false||blocked(reply.data||{}))return {canPlay:false}
   if(reply.code!=null&&Number(reply.code)!==200)return {code:Number(reply.code)}
   const url=reply?.data?.url
   return url?{url,quality}:null
 }
 return p
}
// The issuer verifies the stream itself. Neither the URL nor plugin-private metadata is logged.
export function connectedPort(options,bridge){
 const p=allowedAdapter(options),issued=new WeakMap()
 p.bind=(row,scope='public')=>{
   const item={id:row.key,title:row.name,artist:row.artist,album:row.album,duration:row.durationMs/1000,platform:p.key,scope}
   issued.set(item,row)
   return item
 }
 p.resolve=async(item,quality,signal)=>{
   const row=issued.get(item)
   if(!row)return null
   signal.throwIfAborted()
   const requestId='probe-'+crypto.randomUUID()
   const cancel=()=>bridge.cancelResolve?.(requestId)
   signal.addEventListener('abort',cancel,{once:true})
   try{
     const r=await bridge.resolve(row,quality==='super'?'flac':quality==='high'?'320k':'128k',options.provider,{
       requestId,remainingMs:4000,exclude:[],resources:[],preferReliable:true,
       ...(options.choice?{choice:options.choice}:{})
     })
     if(!r)return null
     if(r.code!=null && Number(r.code)!==200)return {code:Number(r.code)}
     if(blocked(r))return {canPlay:false}
     if(r.providerId!==options.provider||!p.allows(r.streamUrl))return null
     return {url:r.streamUrl,quality,maxAge:0}
   }finally{signal.removeEventListener('abort',cancel)}
 }
 return p
}

// Host only. A file token is issued by the existing library after an explicit selection.
// Paths stay inside the host port, never in plugin arguments or reports.
export function filePort(bridge){
 const files=new WeakMap()
 const p={key:'device',backend:'authorized-device',enabled:true,authorized:true,local:true}
 p.allows=value=>{
   try{
     const u=new URL(value)
     return u.protocol==='http:'&&u.hostname==='127.0.0.1'&&!!u.port&&/^\/media\/[a-f0-9-]+$/.test(u.pathname)&&!u.search&&!u.hash&&!u.username&&!u.password
   }catch{return false}
 }
 p.bind=record=>{
   if(!record.filePath||!record.name)throw Error('请选择已登记的文件')
   const item={id:crypto.randomUUID(),platform:p.key,scope:'file',title:record.name,artist:record.artist,duration:record.durationMs/1000}
   files.set(item,record.filePath)
   return item
 }
 p.resolve=async(item,quality,signal)=>{
   const file=files.get(item)
   if(!file)return null
   signal.throwIfAborted()
   const url=await bridge.localStreamUrl(file)
   return p.allows(url)?{url,quality}:null
 }
 p.recover=async(url,signal)=>{
    signal.throwIfAborted()
    if(!bridge.recoverLocal||!p.allows(url))return null
    const cancel=()=>bridge.releaseLocal?.(url)
    signal.addEventListener('abort',cancel,{once:true})
    try{
      const next=await bridge.recoverLocal(url)
      if(!next||!p.allows(next.streamUrl)||signal.aborted){cancel();return null}
      return {url:next.streamUrl,missingMs:next.missingMs}
    }finally{signal.removeEventListener('abort',cancel)}
 }
 p.release=url=>{if(p.allows(url))bridge.releaseLocal?.(url)}
 return p
}
