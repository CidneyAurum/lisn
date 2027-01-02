// Continuous, silent recordings of our own isolated Electron canvases.
// No desktop capture. The synthetic tone is muted before creating any web contents.
const {app,session}=require('electron')
const {join,resolve}=require('node:path')
const os=require('node:os'),fs=require('node:fs'),assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')
const home=fs.mkdtempSync(join(os.tmpdir(),'lisn-vibration-'))
const root=process.env.LISN_QA_ASAR||resolve(__dirname,'..')
const output=process.env.LISN_MOTION_DIR
if(output)fs.mkdirSync(output,{recursive:true})
const write=(name,value)=>fs.writeFileSync(join(home,name),value)
const tone=fs.readFileSync(resolve(__dirname,'../../qa-local/tones/LISN - Tone 40.flac'))
for(const name of ['native','paired']) write(name+'.flac',tone)
write('native.lrc','[00:00]清风轻拂过湖面\n[00:28]测试结束')
write('paired.lrc','[00:00]Wind by the lake\n[00:28]End of test')
write('paired.zh.lrc','[00:00.09]清风轻拂过湖面\n[00:28]测试结束')
write('settings.json',JSON.stringify({desktopLyrics:true,downloadDir:home,autoCheckUpdates:false,lyricLanguage:'zh',
  limbus:{color:'#fffae8',stroke:'#d6922f',position:'center',glow:true,fontSize:40,shake:1}}))
app.setPath('userData',home);app.setPath('sessionData',home)
for(const name of ['mute-audio','disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(name)
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion')
delete process.env.ELECTRON_RENDERER_URL;delete process.env.GLASS_DEBUG_SHOT
let main,overlay
app.on('browser-window-created',(_,w)=>{
  w.show=()=>{};w.showInactive=()=>{};w.focus=()=>{};w.setSkipTaskbar(true)
  w.webContents.setAudioMuted(true);w.webContents.setBackgroundThrottling(false)
  w.webContents.once('did-finish-load',()=>{
    if(w.webContents.getURL().includes('#overlay'))overlay=w
    else main=w
  })
})
globalThis.fetch=async()=>{throw Error('offline')}
const js=(w,code)=>w.webContents.executeJavaScript(code,true)
const run=code=>js(main,code)
async function until(check,msg){
 for(let i=0;i<150;i++){if(await check())return;await delay(60)}
 throw Error(msg)
}

// Measure the bottom glyph row only. In bilingual mode this excludes every original-language pixel.
// Fixed crop for the whole run, so centering can't synthesize or mask movement.
function setup(selector,expected){
 const source=document.querySelector(selector),g=source.getContext('2d')
 let renders=0
 function countFrames(){renders++;if(renders<650)requestAnimationFrame(countFrames)}
 requestAnimationFrame(countFrames)
 const {width:w,height:h}=source
 const rgba=g.getImageData(0,0,w,h).data
 const bands=[]
 for(let y=0;y<h;y++){
   let n=0,x0=w,x1=0
   for(let x=0;x<w;x++)if(rgba[4*(y*w+x)+3]>175){n++;x0=Math.min(x,x0);x1=x}
   if(n<3)continue
   const b=bands.at(-1)
   if(!b||y-b.end>5)bands.push({top:y,end:y,min:x0,max:x1})
   else{b.end=y;b.min=Math.min(b.min,x0);b.max=Math.max(b.max,x1)}
 }
 const rows=bands.filter(b=>b.end-b.top>6)
 if(rows.length!==expected)return {count:rows.length,expected}
 const last=rows.at(-1),margin=10
 const x0=Math.max(0,last.min-margin),x1=Math.min(w,last.max+margin)
 const y0=Math.max(0,last.top-margin,expected===2?Math.round((last.top+rows[0].end)*.5):0)
 const y1=Math.min(h,last.end+margin)
 const width=x1-x0,height=y1-y0
 function sample(){
   const data=g.getImageData(x0,y0,width,height).data
   const starts=Array.from({length:7},()=>[0,0,0])
   let hash=2166136261
   for(let i=3;i<data.length;i+=4){
     const a=data[i]
     if(a<162)continue
     const index=(i-3)/4,x=index%width,y=Math.floor(index/width)
     const s=starts[Math.min(6,Math.max(0,Math.floor((x+x0-last.min)*7/(last.max-last.min+1))))]
     s[0]+=a;s[1]+=a*x;s[2]+=a*y
     hash=Math.imul(hash^index,16777619)^a
   }
   return {hash,renders,ms:Math.round(performance.now()),glyph:starts.map(([v,x,y])=>v?[+(x/v).toFixed(2),+(y/v).toFixed(2)]:null)}
 }
 // The proof video shows the window's actual original and translation together.
 const left=Math.max(0,Math.min(...rows.map(r=>r.min))-30)
 const top=Math.max(0,rows[0].top-30)
 const cropW=Math.min(w-left,Math.max(...rows.map(r=>r.max))+31-left)
 const cropH=Math.min(h-top,last.end+31-top)
 const frame=document.createElement('canvas')
 frame.width=1200;frame.height=480
 const c=frame.getContext('2d')
 const scale=Math.min(1,1100/cropW,310/cropH)
 window.readMeasured=sample
 window.proofFrame=(label,index,save)=>{
   const trace=sample()
   if(!save)return trace
   c.fillStyle='#191629';c.fillRect(0,0,1200,480)
   c.fillStyle='#ccbff0';c.font='600 22px "Microsoft YaHei"'
   c.fillText('聆  LISN   /   桌面歌词',46,48)
   c.fillStyle='#fff';c.fillText(label,870,48)
   c.drawImage(source,left,top,cropW,cropH,(1200-cropW*scale)/2,240-cropH*scale/2,cropW*scale,cropH*scale)
   c.fillStyle='#a9a1bc';c.font='19px "Microsoft YaHei"'
   c.fillText('同一句逐字震动   ·   合成测试音已静音',46,443)
   c.font='18px Consolas';c.fillText('FRAME '+String(index+1).padStart(2,'0'),1045,442)
   return {...trace,png:frame.toDataURL().split(',')[1]}
 }
 return {count:rows.length,width,height}
}
function summary(frames){
 const count=new Set(frames.map(x=>x.hash)).size
 const ranges=Array.from({length:7},(_,i)=>{
   const p=frames.map(f=>f.glyph[i]).filter(Boolean)
   return Math.max(...[0,1].map(axis=>Math.max(...p.map(x=>x[axis]))-Math.min(...p.map(x=>x[axis]))))
 })
 return {frames:frames.length,unique:count,displaced:ranges.filter(n=>n>=.75).length,peakPx:+Math.max(...ranges).toFixed(2)}
}
const outputRows=[]
async function measure(test,mode,id,label){
 const key=join(home,test+'.flac')
 const song={key:'local:'+key,artist:'LISN',name:'信号 '+id,origins:[]}
 await run("void S().play("+JSON.stringify(song)+");true")
 await until(()=>run("S().playing&&A.currentTime>.35&&A.webkitAudioDecodedByteCount>0"),'decoder')
 await run("document.querySelector('.focus-frame [data-language="+mode+"]').click();true")
 const count=mode==='both'?2:1
 await until(async()=>await run("S().settings.lyricLanguage==='"+mode+"' && document.querySelector('.fp-limbus canvas')?.dataset.rows==='"+count+"'") &&
   await js(overlay,"document.querySelector('canvas')?.dataset.rows==='"+count+"'"),'mode')
 await until(()=>run('A.currentTime>2.2'),'reveal')
 main.webContents.invalidate();overlay.webContents.invalidate();await delay(130)
 const a=await js(overlay,'('+setup.toString()+')("canvas",'+count+')')
 const b=await run('('+setup.toString()+')(".fp-limbus canvas",'+count+')')
 console.log('CHECK '+label+' 单句测量区域 '+JSON.stringify({desktop:a,player:b}))
 assert(a.width&&b.width)
 const desktop=[],focus=[]
 const begin=Date.now()
 for(let i=0;i<30;i++){
  main.webContents.invalidate();overlay.webContents.invalidate()
  await delay(Math.max(15,begin+80*(i+1)-Date.now()))
  const [row,detail]=await Promise.all([js(overlay,'proofFrame('+JSON.stringify(label)+','+i+','+Boolean(output)+')'),run('readMeasured()')])
  if(output&&row.png)fs.writeFileSync(join(output,'frame-'+String(30*id+i).padStart(3,'0')+'.png'),Buffer.from(row.png,'base64'))
  delete row.png
  desktop.push(row);focus.push(detail)
 }
 await run('S().pause();true')
 assert(await run('A.paused && !S().playing'))
 for(let t=0;t<12;t++){main.webContents.invalidate();overlay.webContents.invalidate();await delay(80)}
 const frozen=await js(overlay,'readMeasured().hash')
 for(let t=0;t<6;t++){main.webContents.invalidate();overlay.webContents.invalidate();await delay(80)}
 assert.equal(await js(overlay,'readMeasured().hash'),frozen)
 const sample={label,desktop:summary(desktop),player:summary(focus),paused:true}
 console.log('CHECK 窗口回调 '+[desktop.at(-1).renders,focus.at(-1).renders,desktop.at(-1).ms-desktop[0].ms,await run('A.currentTime')].join(','))
 console.log('CHECK '+JSON.stringify(sample))
 assert(sample.desktop.unique>=18&&sample.desktop.displaced>=5)
 assert(sample.player.unique>=18&&sample.player.displaced>=5)
 outputRows.push({...sample,traces:{desktop,focus}})
}
async function mainTest(){
 await until(()=>main&&overlay&&run("typeof __store!=='undefined'&&!!__store.getState().settings"),'startup')
 await run("window.S=()=>__store.getState();window.A=__audio;S().setFullPlayer(true);true")
 await measure('native','zh',0,'01    中文原文')
 await measure('paired','zh',1,'02    仅显示中文')
 await measure('paired','both',2,'03    双语中的中文译行')
 await run("glass.patchSettings({limbus:{...S().settings.limbus,shake:0}}).then(settings=>{__store.setState({settings});return true})")
 await run('void S().togglePlay();true')
 await until(()=>run('S().playing&&!A.paused'),'resume')
 for(let t=0;t<10;t++){main.webContents.invalidate();overlay.webContents.invalidate();await delay(80)}
 const frozen=await js(overlay,'readMeasured().hash')
 for(let t=0;t<8;t++){main.webContents.invalidate();overlay.webContents.invalidate();await delay(80)}
 assert.equal(await js(overlay,'readMeasured().hash'),frozen)
 if(output)fs.writeFileSync(join(output,'measurements.json'),JSON.stringify(outputRows))
 console.log('PASS 中文原文、中文单语和双语译行在连续帧中可见位移，暂停与关闭震动均稳定')
 console.log('RESULT '+JSON.stringify({archive:!!process.env.LISN_QA_ASAR,silent:true,measured:90}))
}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{
   const u=new URL(d.url)
   cb({cancel:!['file:','data:','about:','blob:'].includes(u.protocol)&&!(u.hostname==='127.0.0.1'&&u.pathname.startsWith('/media/'))})
 })
 require(join(root,'out/main/index.js'))
 await mainTest();app.exit(0)
}).catch(e=>{console.log('FAIL '+e.name+' '+String(e.message).slice(0,114)+' '+e.stack?.split('\n')[1]?.slice(-120));app.exit(1)})
setTimeout(()=>app.exit(2),93000)
