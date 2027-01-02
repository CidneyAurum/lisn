'use strict'
const path=require('node:path')
const {parseSidecar}=require('./vault.cjs')
const {norm}=require('./sources.cjs')
const {durationOk}=require('./core.cjs')
function displayOptions(raw={}){
 const pick=(v,values,d)=>values.includes(v)?v:d
 const n=(v,min,max,d)=>Number.isFinite(v)?Math.min(max,Math.max(min,v)):d
 const hex=(v,d)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:d
 return {language:pick(raw?.language,['both','zh','original'],'both'),position:pick(raw?.position,['top','center','bottom'],'bottom'),
    look:pick(raw?.look,['stage','plain'],'stage'),size:n(raw?.size,20,84,47),strength:n(raw?.strength,0,1.65,1),
    offset:n(raw?.offset,-5000,5000,0),color:hex(raw?.color,'#fffbea'),accent:hex(raw?.accent,'#e6ab55'),
    auto:raw?.auto===true,enabled:raw?.enabled===true}
}
async function findPublicLyrics(get,row,signal){
 // Public tracks only. Do not submit a local file name, account song, listening history or track URL.
 if(!['bc','au'].includes(row.platform)||!row.title||!row.artist||!row.duration)return []
 const url='https://lrclib.net/api/search?'+new URLSearchParams({track_name:row.title,artist_name:row.artist})
 const res=await get(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(5200)]),credentials:'omit',redirect:'error',
   headers:{Accept:'application/json','User-Agent':'LISN/2.0 (+https://github.com/CidneyAurum/lisn)'}})
 if(!res.ok||!res.headers.get('content-type')?.includes('json')||Number(res.headers.get('content-length')||0)>2500000){
   await res.body?.cancel();return []
 }
 const chunks=[]
 let size=0
 for await(const bytes of res.body){
   size+=bytes.length
   if(size>2500000)return []
   chunks.push(bytes)
 }
 const all=JSON.parse(Buffer.concat(chunks).toString('utf8'))
 if(!Array.isArray(all))return []
 const matches=all.filter(x=>x&&norm(x.trackName)===norm(row.title)&&norm(x.artistName)===norm(row.artist)&&
    durationOk(row.duration,x.duration)&&(!row.album||!x.albumName||norm(x.albumName)===norm(row.album))&&x.syncedLyrics)
 return matches.length===1?parseSidecar(matches[0].syncedLyrics):[]
}
function overlayManager({BrowserWindow,screen,main,hidden,webSession}){
 let win=null,ready=false,opts=displayOptions(),frame=null,since=0
 const send=(packet)=>{
   if(win&&!win.isDestroyed()&&ready)win.webContents.send('stage:frame',packet)
 }
 function place(){
   if(!win||win.isDestroyed()||main.isDestroyed())return
   const area=screen.getDisplayMatching(main.getBounds()).workArea
   const width=Math.floor(area.width*.93)
   const height=Math.min(Math.round(area.height*.46),Math.max(190,Math.ceil(opts.size*6.3)))
   const y=opts.position==='top'?8:opts.position==='center'?(area.height-height)/2:area.height-height-8
   win.setBounds({x:Math.round(area.x+(area.width-width)/2),y:Math.round(area.y+y),width,height})
 }
 function hide(){
   const before=win;win=null;ready=false
   if(before&&!before.isDestroyed())before.destroy()
 }
 function publish(){
   if(!frame)return
   send({...frame,options:opts,seconds:frame.seconds+(frame.playing?Math.min(.52,(performance.now()-since)/1000):0)})
 }
 function show(){
   if(win&&!win.isDestroyed()){place();publish();return}
   const created=win=new BrowserWindow({show:false,frame:false,transparent:true,hasShadow:false,alwaysOnTop:!hidden,
     resizable:false,skipTaskbar:true,focusable:false,fullscreenable:false,backgroundColor:'#00000000',
     webPreferences:{preload:path.join(__dirname,'overlay-preload.cjs'),session:webSession,sandbox:true,
       contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,backgroundThrottling:false,devTools:false}})
   created.setIgnoreMouseEvents(true,{forward:true})
   if(!hidden)created.setAlwaysOnTop(true,'screen-saver')
   place()
   created.webContents.setWindowOpenHandler(()=>({action:'deny'}))
   created.webContents.on('will-navigate',e=>e.preventDefault())
   created.on('closed',()=>{if(win===created){win=null;ready=false}})
   created.webContents.once('did-finish-load',()=>{
     if(win!==created||created.isDestroyed())return
     ready=true;publish()
     if(!hidden)created.showInactive()
   })
   void created.loadFile(path.join(__dirname,'overlay.html')).catch(hide)
 }
 const update=raw=>{
   opts=displayOptions(raw)
   if(opts.enabled)show()
   else hide()
   return opts
 }
 main.on('moved',place);screen.on('display-metrics-changed',place)
 return {update,get window(){return win},
   frame(data){
     if(!data||!Number.isFinite(data.seconds)||data.seconds<0||data.seconds>90000)return
     const lines=Array.isArray(data.lines)?data.lines.slice(0,6000).filter(r=>Number.isFinite(r.timeMs)&&typeof r.text==='string')
       .map(r=>({timeMs:r.timeMs,text:r.text.slice(0,1024),translation:typeof r.translation==='string'?r.translation.slice(0,1024):''})):null
     const tick={seconds:data.seconds,playing:!!data.playing}
     if(lines){
       frame={...tick,lines,title:String(data.title||'').slice(0,200),artist:String(data.artist||'').slice(0,200)}
     }else if(frame)Object.assign(frame,tick)
     since=performance.now()
     if(lines)publish();else send(tick)
   },
   close(){screen.off('display-metrics-changed',place);hide()}
 }
}
module.exports={displayOptions,findPublicLyrics,overlayManager}
