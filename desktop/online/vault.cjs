'use strict'
const path=require('node:path')
const fs=require('node:fs')
const {createHash}=require('node:crypto')
const {Readable}=require('node:stream')
const {LocalLibrary,readState,replaceText,writeState,siblingArt,siblingText,withTranslation,parseSynced,rescueFlac}=require('./services.cjs')
const {safe,artwork,norm}=require('./sources.cjs')
const idOf=value=>createHash('sha256').update(value).digest('hex').slice(0,32)
const clean=x=>typeof x==='string'?x.trim().slice(0,240):''
const goodTime=x=>Number.isFinite(x)&&x>0&&x<86400?x:0
const typeOf={mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',flac:'audio/flac',ogg:'audio/ogg',opus:'audio/ogg',aac:'audio/aac'}
function validKey(row){
  return row&&['au','bc','sv','fm','file','wy'].includes(row.platform)&&typeof row.id==='string'&&/^[a-zA-Z0-9]{1,36}$/.test(row.id)
}
function portable(row){
  if(!validKey(row))return
  if(row.platform==='file')return /^[a-f0-9]{32}$/.test(row.id)?{id:row.id,platform:'file'}:undefined
  if(!clean(row.title))return
  const {platform,id}=row
  const data={id,platform,title:clean(row.title),artist:clean(row.artist),album:clean(row.album),duration:goodTime(row.duration)}
  if(platform==='wy')return /^\d+$/.test(id)?{...data,scope:'account'}:undefined
  if(platform==='sv'&&!/^\d{1,15}$/.test(id))return
  if(platform==='fm'){
    if(!/^\d{1,15}$/.test(id)||!require('./public.cjs').fmaPage(row.page))return
    data.page=row.page
  }
  if(platform==='bc'){
    if(!safe(row.page,'track')||!/^\d+$/.test(id))return
    const u=new URL(row.page)
    data.page=u.origin+u.pathname
  }
  data.art=artwork(row.art,platform)
  return {...data,scope:'public'}
}
function trackKey(t){return t.platform+':'+t.id}
function safeSet(rows,limit){
 const records=new Map()
 for(const value of Array.isArray(rows)?rows:[]){
   if(records.size>=limit)break
   const row=portable(value)
   if(row)records.set(trackKey(row),row)
 }
 return [...records.values()]
}
function rangeMedia(file,bytes,mime,req,signal,wave){
 const range=req.headers.get('range')
 const parts=range&&/^bytes=(\d{1,14})-(\d{0,14})$/.exec(range)
 const first=parts?Number(parts[1]):0
 const last=parts?.[2]?Math.min(bytes-1,Number(parts[2])):bytes-1
 if((range&&!parts)||first>last||first>=bytes)return new Response(null,{status:416,headers:{'content-range':'bytes */'+bytes}})
 const headers={'content-type':mime,'content-length':String(last-first+1),'accept-ranges':'bytes','cache-control':'no-store'}
 if(parts)headers['content-range']='bytes '+first+'-'+last+'/'+bytes
 const stream=req.method==='HEAD'?null:wave?wave.subarray(first,last+1):
    Readable.toWeb(fs.createReadStream(file,{start:first,end:last,signal}))
 return new Response(stream,{status:parts?206:200,headers})
}
const scopeKey=rec=>rec.platform==='file'?'file':rec.platform==='wy'?'account':'public'
function localRecord(meta){
 return {platform:'file',id:idOf(meta.filePath),scope:'file',title:clean(meta.name),artist:clean(meta.artist)||'未知歌手',
    album:clean(meta.album),duration:goodTime(meta.durationMs/1000),local:meta,hasCover:true}
}
function parseSidecar(text,translation){
 if(typeof text!=='string'||text.length>2000000)return []
 return parseSynced(withTranslation(text,translation)||'').slice(0,6000).map(r=>({
   timeMs:r.timeMs,text:r.text.slice(0,1024),translation:r.translation?.slice(0,1024)
 }))
}
class Vault{
 constructor(root){
  this.root=root
  this.dir=path.join(root,'v2')
  fs.mkdirSync(this.dir,{recursive:true})
  this.prefs=readState(path.join(root,'settings.json'))||{}
  this.stateFile=path.join(this.dir,'listen.json')
  this.state=readState(this.stateFile)||{}
  this.invalidPrimary=false
  if(fs.existsSync(this.stateFile)){
    try{
      const value=JSON.parse(fs.readFileSync(this.stateFile,'utf8'))
      this.invalidPrimary=!value||typeof value!=='object'||Array.isArray(value)
    }catch{this.invalidPrimary=true}
  }
  this.likes=safeSet(this.state.likes,2000)
  this.history=safeSet(this.state.recent,80)
  this.queue=safeSet(this.state.queue,500)
  this.sheets=Array.isArray(this.state.sheets)?this.state.sheets.filter(v=>clean(v?.name)&&Array.isArray(v?.songs))
    .slice(0,100).map(t=>({key:t.key,name:clean(t.name),songs:safeSet(t.songs,500)})):[]
  this.current=portable(this.state.current)
  this.local=new Map()
  this.lrc=new Map()
  const cfg=path.join(this.dir,'library-refs.json')
  const legacy=path.join(root,'library-refs.json')
  if(!fs.existsSync(cfg)&&fs.existsSync(legacy)){
    const old=readState(legacy)
    if(old&&Array.isArray(old.files)&&Array.isArray(old.folders))replaceText(cfg,JSON.stringify({folders:old.folders,files:old.files}))
  }
  this.download=typeof this.prefs.downloadDir==='string'&&path.isAbsolute(this.prefs.downloadDir)&&
    !this.prefs.downloadDir.startsWith('\\\\')?this.prefs.downloadDir:path.join(this.dir,'downloads')
  this.library=new LocalLibrary(cfg,()=>this.download)
 }
 flush(){
  const snap={...this.state,sheets:this.sheets,likes:this.likes,recent:this.history,queue:this.queue,current:this.current}
  const text=JSON.stringify(snap)
  if(text===this.written)return
  if(this.invalidPrimary){
    // Use the existing atomic writer to retain a damaged original before recovery.
    writeState(this.stateFile,snap)
    this.invalidPrimary=false;this.safeCopy=true;this.written=text
    return
  }
  if(fs.existsSync(this.stateFile)&&!this.safeCopy){
    const data=readState(this.stateFile)
    if(data)replaceText(this.stateFile+'.previous',JSON.stringify(data))
    this.safeCopy=true
  }
  replaceText(this.stateFile,text);this.written=text
 }
 schedule(){
   clearTimeout(this.timer)
   this.timer=setTimeout(()=>{try{this.flush()}catch{}},440)
 }
 async scan(){
  const result=await this.library.scan()
  this.local=new Map(result.files.map(m=>{
    const row=localRecord(m)
    return [row.id,row]
  }))
  return {rows:[...this.local.values()],missing:result.unavailable,limited:result.limited}
 }
 async add(paths,folder=false){
   this.library.add(paths,folder)
   return this.scan()
 }
 async restore(list){
   if(list.some(t=>t?.platform==='file')&&!this.local.size)await this.scan()
   return list.map(t=>t?.platform==='file'?this.local.get(t.id):t).filter(Boolean)
 }
 saveSheet(raw,handles,gate){
   const title=clean(raw).slice(0,48)
   if(!title||!Array.isArray(handles)||!handles.length||handles.length>500||this.sheets.length>=100)throw Error('limit')
   const rows=handles.map(k=>gate.records.get(k))
   if(rows.some(row=>!row))throw Error('stale')
   const list={name:title,key:require('node:crypto').randomUUID(),songs:safeSet(rows,500)}
   this.sheets.unshift(list)
   this.flush()
   return {key:list.key}
 }
 removeSheet(key){
   this.sheets=this.sheets.filter(x=>x.key!==key);this.flush()
 }
 async sameFile(row,signal){
   const match=await this.library.match({name:row.title,artist:row.artist,album:row.album,durationMs:row.duration*1000})
   signal.throwIfAborted()
   if(!match||!match.durationMs)return
   const local=localRecord(match)
   if(!require('./core.cjs').exactRows(row,[local]).length)return
   this.local.set(local.id,local)
   return local
 }
 legacy(){
   const data=readState(path.join(this.root,'playlists.json'),'playlists')
   const groups=[]
   for(const p of data?.playlists?.slice(0,200)||[]){
     if(!Array.isArray(p?.songs))continue
     const tracks=p.songs.slice(0,5000).map(t=>({
       title:clean(t?.name),artist:clean(t?.artist),album:clean(t?.album),duration:goodTime(t?.durationMs/1000)
     })).filter(t=>t.title)
     groups.push({name:clean(p.name)||'旧歌单',songs:tracks})
   }
   return groups
 }
 persist(data,gate){
  const row=id=>gate.records.get(id)
  const entries=Array.isArray(data.queue)?data.queue.slice(0,500).map(row):[]
  if(entries.some(r=>!r))throw Error('stale')
  this.queue=safeSet(entries,500)
  this.current=portable(row(data.current))
  this.state.zoom=Number.isFinite(data.zoom)?Math.min(1.5,Math.max(.65,data.zoom)):1
  this.state.position=goodTime(data.position)
  this.state.volume=Math.max(0,Math.min(1,Number(data.volume)||0))
  this.state.mode=['list','repeat','one','shuffle'].includes(data.mode)?data.mode:'list'
  this.state.theme=['light','dark','system'].includes(data.theme)?data.theme:'system'
  this.state.lyric=data.lyric
  gate.pin([data.current,...(data.queue||[])])
  this.schedule()
 }
 async resume(gate){
   const [current]=await this.restore([this.current])
   const queue=(await this.restore(this.queue)).map(t=>gate.issue(t))
   const first=current&&(queue.find(t=>trackKey(t)===trackKey(current))||gate.issue(current))
   gate.pin([first?.handle,...queue.map(t=>t.handle)])
   return {queue,current:first,recovered:this.invalidPrimary,liked:this.likes.map(trackKey),mode:this.state.mode||'list',volume:this.state.volume??.25,
     theme:this.state.theme||'light',lyric:this.state.lyric||{language:this.prefs.lyricLanguage||'both'},
     position:goodTime(this.state.position),previous:this.legacy().length}
 }
 like(row){
   const key=trackKey(row)
   const hit=this.likes.some(t=>trackKey(t)===key)
   this.likes=this.likes.filter(t=>trackKey(t)!==key)
   if(!hit)this.likes.unshift(portable(row))
   this.likes.length=Math.min(this.likes.length,2000)
   this.flush()
   return this.likes.map(trackKey)
 }
 recent(row){
   this.history=[portable(row),...this.history.filter(t=>trackKey(t)!==trackKey(row))].slice(0,80)
   this.schedule()
 }
 resolve(row){
   const file=this.local.get(row.id)?.local
   if(!file||file.filePath!==row.local?.filePath)throw Error('stale')
   const actual=this.library.resolve(file.filePath)
   const st=fs.lstatSync(actual)
   if(!st.isFile()||st.size!==file.size||st.mtimeMs!==file.mtime)throw Error('stale')
   return file
 }
 async art(row){
   const file=this.resolve(row)
   const raw=await siblingArt(file.filePath)
   const match=/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/.exec(raw||'')
   if(!match)return new Response(null,{status:404})
   return new Response(Buffer.from(match[2],'base64'),{headers:{'content-type':match[1],'cache-control':'no-store'}})
 }
 async open(row,signal,rescue=false){
   const original=this.resolve(row)
   let wave,missingMs=0
   if(rescue){
     const rec=await rescueFlac(original.filePath,{size:original.size,mtimeMs:original.mtime},signal)
     if(!rec)throw Error('decode')
     wave=rec.wave;missingMs=rec.missingMs
   }
   return {duration:row.duration,missingMs,repairable:!rescue&&original.format==='flac',read:req=>{
     const file=this.resolve(row)
     return rangeMedia(file.filePath,wave?.byteLength||file.size,wave?'audio/wav':typeOf[file.format],req,signal,wave)
   }}
 }
 async lyric(row,file){
   const key=trackKey(row)
   if(!file&&this.lrc.has(key))return this.lrc.get(key)
   if(!file&&row.platform!=='file')return []
   const p=file||this.resolve(row).filePath
   const original=await siblingText(p,'.lrc')
   const translated=await siblingText(p,'.zh.lrc')
   const lines=parseSidecar(original,translated)
   if(file&&lines.length){
     this.lrc.set(key,lines)
     if(this.lrc.size>24)this.lrc.delete(this.lrc.keys().next().value)
   }
   return lines
 }
 clearAccount(){
   this.sheets.forEach(t=>{t.songs=t.songs.filter(row=>row.platform!=='wy')})
   this.likes=this.likes.filter(t=>t.platform!=='wy')
   this.history=this.history.filter(t=>t.platform!=='wy')
   this.queue=this.queue.filter(t=>t.platform!=='wy')
   if(this.current?.platform==='wy')this.current=undefined
   this.schedule()
 }
}
module.exports={Vault,portable,safeSet,parseSidecar,rangeMedia,trackKey,scopeKey}
