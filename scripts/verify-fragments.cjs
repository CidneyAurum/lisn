// Run the signed-off scripts offline, through the same renderer and loopback proxy as the Windows build.
// The mock upstream never sends or receives music. Fixtures contain generated, non-musical tones.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const assert=require('node:assert/strict'),{createHash}=require('node:crypto')
const {app,session}=require('electron')
const {setTimeout:wait}=require('node:timers/promises')
const root=process.env.LISN_QA_ASAR||path.join(__dirname,'..')
const tones=process.env.LISN_QA_TONES||path.resolve(__dirname,'../../qa-local/tones')
const scripts=process.env.LISN_QA_SUB_CACHE
const home=fs.mkdtempSync(path.join(os.tmpdir(),'lisn-fragments-'))
const good=fs.readFileSync(path.join(tones,'LISN - Tone 40.flac'))
const short=fs.readFileSync(path.join(tones,'LISN - Tone 11.mp3'))
const padded=Buffer.concat([short,Buffer.alloc(185336-short.length)])
const star=require('../shared/lx-catalog.json')[0]
const songs=require('../shared/musicfree-subscription.json').plugins
const dir=path.join(home,'sources')
app.setPath('userData',home)
app.setPath('sessionData',home)
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('disable-background-timer-throttling')
fs.mkdirSync(path.join(dir,'scripts'),{recursive:true})
for(const item of [star,...songs]){
 const name=(item===star?'':'mf-')+item.id+'.js'
 const data=fs.readFileSync(path.join(scripts,name))
 assert.equal(createHash('sha256').update(data).digest('hex'),item.sha256)
 fs.writeFileSync(path.join(dir,'scripts',name),data)
}
const json=(name,obj)=>fs.writeFileSync(path.join(home,name+'.json'),JSON.stringify(obj))
json('settings',{desktopLyrics:false,autoCheckUpdates:false,audius:false,mode:'auto',reliablePlayback:true,quality:'flac',playMode:'one',downloadDir:path.join(home,'empty')})
json('sources/lx-config',{entries:[{id:star.id,name:star.name,enabled:true,rawUrl:'https://raw.githubusercontent.com/'+star.repo+'/'+star.revision+'/'+star.file}]})
json('sources/mf-config',{entries:songs.map(p=>({id:p.id,name:p.name,platform:p.platform,enabled:true}))})
const base='http://127.0.0.1:19876/'
json('sources/http-templates',{templates:[{id:'qa-second',name:'测试备用',urlTemplate:base+'resolve/{songId}',platforms:['kw'],qualities:['flac']}]})
let main,scenario,step='启动',hits=0,backup=0,queries=0
const media=(data,mime,headers)=>{
 const start=Number((headers?.Range||'').match(/bytes=(\d+)/)?.[1]||0)
 return new Response(data.subarray(start),{status:206,headers:{'content-type':mime,'content-length':String(data.length-start),
   'content-range':'bytes '+start+'-'+(data.length-1)+'/'+data.length,'accept-ranges':'bytes'}})
}
globalThis.fetch=async(input,init={})=>{
 const u=new URL(input)
 if(u.href.startsWith(base+'resolve/')){
   if(!scenario?.backup)return Response.json({code:404},{status:404})
   // 已经失败的星澜会被降序。让独立来源的第一次解析慢于并发窗口，确保确实模拟先开坏流再换源。
   if(scenario.slowFirst){scenario.slowFirst=false;await wait(1500,null,{signal:init.signal})}
   return Response.json({url:base+'complete-'+scenario.index})
 }
 if(u.href.startsWith(base+'complete-')){backup++;return media(good,'audio/flac',init.headers)}
 if(u.href.startsWith(base+'wrong-')){
   hits++
   if(scenario.delay)await wait(850,null,{signal:init.signal})
   return media(scenario.pad?padded:short,'audio/mpeg',init.headers)
 }
 if(u.hostname==='music.163.com'&&u.pathname==='/api/cloudsearch/pc'){
   queries++
   if(scenario?.late)await wait(2110)
   const rows=scenario?.meta?[{id:87654321,name:scenario.title,ar:[{name:'LISN'}],al:{name:'QA album'},dt:scenario.meta}]:[]
   return Response.json({code:200,result:{songCount:rows.length,songs:rows}})
 }
 if(u.hostname==='search.kuwo.cn')return Response.json({abslist:[]})
 let message=String(input)+' '+String(init.body||'')
 try{message=decodeURIComponent(message)}catch{}
 if(scenario?.switchVersion && message.includes('87654321')){
    const link=base+'complete-'+scenario.index
    return Response.json({code:200,status:200,success:true,url:link,data:{url:link,surl:link,title:scenario.title,artist:'LISN'}})
 }
 if(scenario && message.includes(scenario.rid)){
    if(scenario.timing){
      const i=++scenario.timing.requests
      if(i===1&&scenario.timing.forbidden)return Response.json({code:403},{status:403})
      if(i<=2)await wait(i===2?2350:2750,null,{signal:init.signal})
      const link=base+(i<=2?'complete-':'wrong-')+scenario.index
      return Response.json({code:200,url:link,data:{url:link,surl:link}})
    }
    const link=base+'wrong-'+scenario.index
    return Response.json({code:200,status:200,success:true,url:link,data:{url:link,title:scenario.title,artist:'LISN',name:scenario.title,singer:'LISN'}})
 }
 return Response.json({code:404},{status:404})
}
app.on('browser-window-created',(_,w)=>{
 w.show=()=>{};w.showInactive=()=>{};w.focus=()=>{};w.setSkipTaskbar(true)
 w.webContents.setAudioMuted(true);w.webContents.setBackgroundThrottling(false)
 if(!main)main=w
})
const run=s=>main.webContents.executeJavaScript(s,true)
async function until(expr,ms=14000){
 const end=Date.now()+ms
 while(Date.now()<end){
   if(main&&!main.webContents.isLoadingMainFrame()&&await run(expr))return
   await wait(75)
 }
 throw Error('timeout')
}
async function capture(label){
 if(!process.env.LISN_QA_CAPTURE)return
 await wait(460);main.webContents.invalidate();await main.webContents.capturePage();await wait(450)
 fs.mkdirSync(process.env.LISN_QA_CAPTURE,{recursive:true})
 fs.writeFileSync(path.join(process.env.LISN_QA_CAPTURE,label+'.png'),(await main.webContents.capturePage()).toPNG())
}
let serial=0
function fixture(opts){
 const index=++serial,rid=String(93141600+index),title='测试信号 '+index
 const song={key:'qa-'+index,name:title,artist:'LISN',album:'QA album',durationMs:opts.duration,
 origins:[{providerId:'mf:xiaowo',platform:'kw',songId:rid,extra:{mfItem:{id:rid,title,artist:'LISN',album:'QA album'}}}]}
 scenario={...opts,index,rid,title}
 return song
}
async function play(opts){
 const song=fixture(opts)
 const queue=[{...song,key:'previous'},{...song,key:'next'},song]
 await run("starts.length=0;void S().play("+JSON.stringify(song)+","+JSON.stringify(queue)+");true")
}
const same="S().queueIdx===2 && S().queue.length===3 && S().current.key===S().queue[2].key"
async function inspect(){
 await until("typeof __store!=='undefined'&&!!__store.getState().settings")
 await run("window.S=()=>__store.getState();window.A=__audio;window.starts=[];A.addEventListener('playing',()=>starts.push(A.duration));true")
 await until("S().sources?.providers?.some(p=>p.id==='lx:pack-xinglan')&&S().sources?.mfEntries.filter(p=>p.loaded).length===2")
 assert(await run("S().setPinnedSource('lx:pack-xinglan')"))
 step='11 秒真实短曲'
 await play({duration:11000,pad:true})
 await until('S().playing&&A.currentTime>.35&&A.webkitAudioDecodedByteCount>0')
 assert.equal(await run("starts.length===1&&A.duration>10.8&&A.duration<12&&"+same),true)
 assert(await run("['MP3','MPEG'].includes(S().resolveInfo.format)&&!document.querySelector('.playback-status').textContent.includes('· FLAC')"))
 await run('S().pause();true')
 console.log('PASS 已标明的 11 秒短曲播放，格式显示与实际响应一致')
 step='无时长记录与重复规格'
 for(let i=0;i<2;i++){
   const before=hits
   await play({pad:true,backup:true})
   await until("S().stage==='failed'")
   assert.equal(hits,before+1)
   assert(await run("starts.length===0&&A.paused&&S().playbackError==='notice'&&"+same))
   assert.equal(backup,0)
 }
 assert(await run("!!document.querySelector('.retry-once')&&S().pinnedSourceId==='lx:pack-xinglan'"))
 await capture('legacy-rejected')
 console.log('PASS 两个不同旧编号均收到 185336 字节 MPEG，零起播，保留第 3/3 首和手动选择')
 step='仅本曲换源'
 await run("document.querySelector('.retry-once').click();true")
 await until("S().playing&&A.currentTime>.4&&A.webkitAudioDecodedByteCount>0")
 assert(await run("starts.length===1&&starts[0]>39&&S().pinnedSourceId==='lx:pack-xinglan'&&S().resolveInfo.providerId==='qa-second'&&"+same))
 await run('S().pause();true')
 console.log('PASS 仅本曲换源，实际播放独立的正常测试音，锁定不变')
 step='元数据补时长'
 const count=queries
 await play({meta:179000})
 await until("S().stage==='failed'")
 assert(queries>count)
 assert(await run("starts.length===0&&S().playbackError==='notice'&&"+same))
 assert.equal(await run("glass.cloudMusicMatch(S().current)"),'87654321')
 const log=fs.readFileSync(path.join(home,'lisn.log'),'utf8')
 assert(log.includes('rejected-duration expectedMs=179000'))
 console.log('PASS 缺失时长经唯一同版元数据补齐，不同文件大小的 11 秒片段也在出声前被拦截')
 step='迟到的曲目时长'
 await play({meta:249000,late:true})
 await until("S().stage==='failed'")
 assert(await run("starts.length===0&&S().playbackError==='notice'&&"+same))
 assert(fs.readFileSync(path.join(home,'lisn.log'),'utf8').includes('rejected-duration expectedMs=249000'))
 console.log('PASS 延迟 2.1 秒的同版时长仍可在出声前拦截非固定大小的 11 秒音频')
 step='短曲缺时长且已查明'
 await play({meta:11000,pad:true})
 await until('S().playing&&A.currentTime>.35')
 assert(await run('S().resolveInfo.expectedMs===11000&&starts.length===1'))
 await run('S().pause();true')
 console.log('PASS 补齐为 11 秒的同规格正常短曲可播')
 step='自动恢复'
 assert(await run("S().setPinnedSource(null)"))
 const n=hits
 await play({duration:40000,pad:true,backup:true})
 await until("S().playing&&A.currentTime>.3&&S().resolveInfo?.providerId==='qa-second'")
 assert.equal(hits,n)
 await run('S().pause();true')
 console.log('PASS 近期命中过异常片段的来源会降序')
 await play({duration:40000,pad:true,backup:true,slowFirst:true})
 await until("S().playing&&A.currentTime>15.6&&A.webkitAudioDecodedByteCount>0",22000)
 assert(hits===n+1)
 assert(await run("starts.length===1&&starts[0]>39&&S().resolveInfo.providerId==='qa-second'&&"+same))
 await capture('same-track-recovered')
 console.log('CHECK '+JSON.stringify(await run("({duration:A.duration,position:A.currentTime,decoded:A.webkitAudioDecodedByteCount,starts})")))
 await run('S().pause();true')
 console.log('PASS 自动模式只起播同曲备用长音频，连续解码超过 15 秒')
 step='主动暂停'
 assert(await run("S().setPinnedSource('lx:pack-xinglan')"))
 const k=hits
 await play({duration:40000,delay:true})
 for(let i=0;i<50 && hits===k;i++)await wait(50)
 assert(hits>k)
 await run('S().pause();true')
 await wait(1200)
 assert(await run("starts.length===0&&A.paused&&S().stage==='paused'&&"+same))
 step='换曲'
 const last=hits
 await play({duration:40000,delay:true})
 for(let i=0;i<50 && hits===last;i++)await wait(50)
 assert(hits>last)
 await play({duration:11000})
 await until('S().playing&&A.currentTime>1.1')
 assert(await run("starts.length===1&&S().current.key==='qa-"+serial+"'"))
 await run('S().pause();true')
 console.log('PASS 暂停和手动切歌后迟到响应不能起播或替换新歌')
 step='星澜实际后端窗口'
 for(const forbidden of [false,true]){
   const timing={requests:0,forbidden}
   await play({duration:40000,timing,pad:true})
   await until("S().playing&&A.currentTime>.5&&A.webkitAudioDecodedByteCount>0")
   assert.equal(timing.requests,2)
   assert(await run("starts.length===1&&starts[0]>39&&S().resolveInfo?.platform==='kw'&&"+same))
   await run('S().pause();true')
   console.log('PASS '+(forbidden?'首项拒绝':'两项延迟')+'，等到 2.35 秒的完整候选，未取第三项短响应')
 }
 const trace=fs.readFileSync(path.join(home,'lisn.log'),'utf8')
 assert(trace.includes('winner=2@other')&&!trace.includes('example.invalid'))
 step='本曲来源'
 assert(await run("S().setPinnedSource('qa-second')"))
 await play({duration:40000,meta:40000,switchVersion:true,backup:true})
 await until("S().playing&&A.currentTime>.4&&S().resolveInfo?.providerId==='qa-second'")
 await run("S().pause();document.querySelector('.track-sources').click();true")
 await until("document.querySelector('.track-picker [data-provider=\"lx:pack-xinglan\"][data-platform=\"wy\"]')")
 assert(await run("document.querySelector('.track-picker [data-provider=\"mf:sub-wy\"]').disabled"))
 await capture('track-options')
 await run("document.querySelector('.track-picker [data-provider=\"lx:pack-xinglan\"][data-platform=\"wy\"]').click();true")
 await until("S().playing&&S().resolveInfo?.platform==='wy'&&A.currentTime>1")
 assert(await run("S().pinnedSourceId==='qa-second'&&S().resolveInfo.providerId==='lx:pack-xinglan'&&"+same))
 await run('S().pause();true')
 console.log('PASS 本曲选择保留全局锁定和原队列，未授权的 MusicFree 请求默认关闭')
 step='单曲授权边界'
 await run("document.querySelector('.track-sources').click();true")
 await until("!!document.querySelector('.track-picker .mf-attempt')")
 await run("document.querySelector('.track-picker .mf-attempt summary').click();true")
 assert(await run("document.querySelector('.track-picker [data-provider=\"mf:sub-wy\"]').disabled"))
 await run("document.querySelector('.track-picker .mf-attempt input').click();true")
 await until("!document.querySelector('.track-picker [data-provider=\"mf:sub-wy\"]').disabled")
 const times=await run('starts.length')
 const beforeBackup=backup
 scenario.switchVersion=false
 await run("document.querySelector('.track-picker [data-provider=\"mf:sub-wy\"]').click();true")
 await until("S().stage==='failed'&&S().playbackError==='alternative'")
 assert(await run("A.paused&&S().pinnedSourceId==='qa-second'&&"+same))
 assert.equal(await run('starts.length'),times)
 assert.equal(backup,beforeBackup)
 await run("document.querySelector('.track-sources').click();true")
 await until("!!document.querySelector('.track-picker .mf-attempt')")
 assert(await run("!document.querySelector('.track-picker .mf-attempt input').checked"))
 console.log('PASS 实际脚本遇到拒绝时停止，无回退越权、无错误起播，单曲授权不保留')
 console.log('RESULT '+JSON.stringify({archive:!!process.env.LISN_QA_ASAR,hits,backup,queries}))
}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{
   const url=new URL(d.url)
   cb({cancel:!['file:','data:','about:','blob:'].includes(url.protocol)&&!(url.hostname==='127.0.0.1'&&url.pathname.startsWith('/media/'))})
 })
 require(path.join(root,'out/main/index.js'))
 await inspect();app.exit(0)
}).catch(async e=>{
 console.log('FAIL '+step+' '+e.name+' '+(e.stack||'').split('\n').find(l=>l.includes('verify-fragments.cjs:'))?.split('verify-fragments.cjs:').at(-1))
 if(main)console.log('CHECK '+JSON.stringify(await run("({stage:S().stage,playing:S().playing,source:S().resolveInfo?.providerId,error:S().playbackError,starts})").catch(()=>{})))
 console.log('CHECK '+JSON.stringify({hits,backup,queries}))
 app.exit(1)
})
setTimeout(()=>app.exit(2),95000)