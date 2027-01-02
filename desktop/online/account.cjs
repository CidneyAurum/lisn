'use strict'
const fs=require('node:fs'),path=require('node:path')
const {pipeline}=require('node:stream/promises')
const {Readable,Transform}=require('node:stream')
const {randomUUID}=require('node:crypto')
const {NeteaseAccount,AccountError,replaceText,parseSynced}=require('./services.cjs')
const {durationOk}=require('./core.cjs')
const id=s=>/^[1-9]\d{0,18}$/.test(String(s))?String(s):null
const fromCloud=s=>{
 const key=id(s?.origins?.find(o=>o.platform==='wy')?.songId)
 if(!key||!s.name)return null
 return {id:key,title:s.name,artist:s.artist,album:s.album||'',duration:(s.durationMs||0)/1000,
   platform:'wy',scope:'account',art:s.picUrl}
}
function trustedAudio(value){
 try{
   const u=new URL(value)
   return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/(^|\.)(music\.126\.net|music\.163\.com|music\.163\.net)$/i.test(u.hostname)
 }catch{return false}
}
function asOrigin(row){
 if(row.platform!=='wy'||!id(row.id))throw Error('mismatch')
 return {platform:'wy',songId:row.id,providerId:'account:netease'}
}
async function createAccount(vault,secure,client){
 const data=path.join(vault.dir,'netease.dat')
 const original=path.join(vault.root,'accounts','netease.dat')
 let pending=Promise.resolve(),saved,epoch=0,persistence=false
 // The old encrypted grant stays untouched. Logout opts out of future legacy reads.
 const file=fs.existsSync(data)?data:vault.state.skipOldGrant?null:original
 try{
   persistence=await secure.isAsyncEncryptionAvailable()
   if(persistence&&file&&fs.existsSync(file)&&fs.statSync(file).size<100000){
     const bytes=Buffer.from(fs.readFileSync(file,'utf8'),'base64')
     const grant=JSON.parse((await secure.decryptStringAsync(bytes)).result)
     if(grant.method==='qr')saved=grant
   }
 }catch{}
 const store={
   load:()=>saved,
   save(value){
     if(!persistence)return false
     const active=++epoch
     const encoded=JSON.stringify(value)
     pending=pending.then(async()=>{
       const bytes=await secure.encryptStringAsync(encoded)
       if(epoch===active)replaceText(data,bytes.toString('base64'))
     }).catch(()=>{persistence=false})
     return true
   },
   clear(){
     epoch++;saved=null
     vault.state.skipOldGrant=true
     vault.flush()
     if(fs.existsSync(data))fs.unlinkSync(data)
   }
 }
 const service=new NeteaseAccount(client||require('./netease-api.cjs'),store)
 const state=()=>{
   const s=service.state()
   return {connected:s.connected,verified:!!s.verified,persistent:!!s.persistent&&persistence}
 }
 const granted=new Map()
 const info=async()=>{
   if(!service.state().connected)return state()
   await service.verify(false)
   await pending
   return state()
 }
 const page=n=>Number.isInteger(n)&&n>=1&&n<=500?n:1
 async function call(kind,opt){
   if(kind==='state')return info()
   if(kind==='begin')return service.begin()
   if(kind==='poll'){
     const status=await service.poll(opt.id)
     await pending
     return {status,...state()}
   }
   if(kind==='cancel'){service.cancel(opt.id);return {}}
   if(kind==='logout'){
     await service.logout();granted.clear();vault.clearAccount()
     return state()
   }
   if(kind==='lists'){
     const result=await service.playlists(page(opt.page))
     const lists=result.lists.map(t=>{
       const handle=randomUUID()
       granted.set(handle,t.id)
       return {handle,title:t.name,count:t.size,subscribed:t.subscribed}
     })
     while(granted.size>1200)granted.delete(granted.keys().next().value)
     return {lists,more:result.more}
   }
   if(kind==='collection'||kind==='search'){
     const ref=['liked','cloud','daily'].includes(opt.ref)?opt.ref:granted.get(opt.ref)
     if(kind==='collection'&&!ref)throw Error('stale')
     const result=ref==='daily'?await service.daily():kind==='search'?await service.search(String(opt.query||'').trim().slice(0,130),page(opt.page)):
       await service.collection(ref,page(opt.page),opt.page===1)
     return {rows:result.songs.map(fromCloud).filter(Boolean),more:result.more,total:result.total,missing:result.unavailable||0}
   }
   throw Error('unavailable')
 }
 async function media(row,op,signal){
   if(!row.duration)throw Error('missing')
   const answer=await service.media(asOrigin(row),'128k',op,signal)
   if(!trustedAudio(answer.url))throw Error('permission')
   return {source:answer.url,duration:row.duration,quality:answer.quality}
 }
 async function lyric(row,signal){
   await info()
   if(!state().verified)throw Error('login')
   const raw=await service.lyric(asOrigin(row),signal)
   return raw?parseSynced(raw).slice(0,6000):[]
 }
 return {info,call,media,lyric,settled:()=>pending}
}
function reason(error){
 if(error instanceof AccountError){
   if(['login','changed','expiredLogin'].includes(error.reason))return 'login'
   if(['rejected','rejectedDownload','busy'].includes(error.reason))return error.serviceCode===-460?'rejected':'busy'
   if(['preview','noDownload','mismatch','cancelled','offline'].includes(error.reason))return error.reason
   return 'permission'
 }
 return null
}
async function download(account,row,dialog,window,metadata){
 const signal=AbortSignal.timeout(120000)
 const permit=await account.media(row,'download',signal)
 const ext=permit.quality==='flac'?'flac':'mp3'
 const name=(row.artist+' - '+row.title).replace(/[<>:"/\\|?*\x00-\x1F]/g,'_').slice(0,150)
 const target=await dialog.showSaveDialog(window,{title:'保存已获下载许可的文件',defaultPath:name+'.'+ext,
   filters:[{name:ext.toUpperCase(),extensions:[ext]}],properties:['showOverwriteConfirmation']})
 if(target.canceled||!target.filePath)return {cancelled:true}
 const file=target.filePath
 if(path.extname(file).toLowerCase()!=='.'+ext||fs.existsSync(file))throw Error('exists')
 const temp=path.join(path.dirname(file),'.lisn-'+randomUUID()+'.'+ext)
 try{
   const res=await fetch(permit.source,{credentials:'omit',redirect:'error',signal})
   if(!res.ok||!res.body||!/^(audio\/(mpeg|x-flac|flac|mp3)|application\/octet-stream)\b/i.test(res.headers.get('content-type')||'')){
     await res.body?.cancel()
     throw Error('permission')
   }
   let count=0
   const limit=new Transform({transform(chunk,_enc,cb){
     count+=chunk.length
     cb(count>256*1024*1024?Error('size'):null,chunk)
   }})
   await pipeline(Readable.fromWeb(res.body),limit,fs.createWriteStream(temp,{flags:'wx'}),{signal})
   const parsed=await metadata(temp,{duration:true,skipCovers:true})
   if(!durationOk(row.duration,parsed.format.duration))throw Error('length')
   await fs.promises.copyFile(temp,file,fs.constants.COPYFILE_EXCL)
   return {ok:true}
 }finally{await fs.promises.unlink(temp).catch(()=>{})}
}
module.exports={createAccount,fromCloud,reason,trustedAudio,download}
