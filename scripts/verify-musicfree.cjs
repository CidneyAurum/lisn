// Offline regression using the exact reviewed community scripts, not a simulated plugin.
// Every outgoing request is intercepted, including the audio probe. Only locally generated audio is served.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict')
const {app,session}=require('electron')
const {createHash}=require('node:crypto')
const {setTimeout:wait}=require('node:timers/promises')
const home=fs.mkdtempSync(path.join(os.tmpdir(),'lisn-mf-contract-'))
let completed=false
app.on('before-quit',()=>{if(!completed)console.log('FAIL premature app exit')})
const root=process.env.LISN_QA_ASAR||path.join(__dirname,'..')
const base=process.env.LISN_QA_TONES||path.join(__dirname,'../../qa-local/tones')
const file=fs.readFileSync(path.join(base,'LISN - Tone 186.mp3'))
const manifest=require('../shared/musicfree-subscription.json')
const scripts=path.join(home,'sources','scripts')
fs.mkdirSync(scripts,{recursive:true})
for(const p of manifest.plugins){
 const name='mf-'+p.id+'.js'
 const buf=fs.readFileSync(path.join(process.env.LISN_QA_SUB_CACHE,name))
 assert.equal(createHash('sha256').update(buf).digest('hex'),p.sha256)
 fs.writeFileSync(path.join(scripts,name),buf)
}
fs.writeFileSync(path.join(home,'sources','mf-config.json'),JSON.stringify({entries:manifest.plugins.map(p=>({id:p.id,name:p.name,platform:p.platform,enabled:true}))}))
fs.writeFileSync(path.join(home,'settings.json'),JSON.stringify({quality:'flac',desktopLyrics:false,downloadDir:path.join(home,'empty'),autoCheckUpdates:false,audius:false}))
app.setPath('userData',home)
app.setPath('sessionData',home)
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const mid='000Test12345',rid=98123456
const title='LISN-QA',artist='Tests',albumName='Signals'
const qqTrack={id:rid,songid:rid,mid,songmid:mid,songname:title,name:title,title,
 singer:[{name:artist,title:artist,mid:'000QA1234',id:37}],album:{name:albumName,title:albumName,mid:'000QA4321',id:45},
 albumname:albumName,albumid:45,albummid:'000QA4321',interval:186,file:{media_mid:'000Qa00123',size_128mp3:file.length},pay:{pay_play:0},action:{switch:65535}}
const section={list:[qqTrack],totalnum:1,totalNum:1,curpage:1}
const data={song:section,body:{song:section},meta:{sum:1,nextpage:2},code:0}
const result={code:0,data}
const qq={code:0,req:result,req_0:result,req_1:result,req1:result,search:result,musicSearch:result,data}
const wy={code:200,result:{songCount:1,songs:[{id:rid,name:title,ar:[{name:artist}],al:{name:albumName},dt:186000}]}}
let main,stage='launch',scope='',audioCalls=0
const probes=[],starts=[]
globalThis.fetch=async(input,init={})=>{
 const u=new URL(input)
 if(u.hostname==='test.music.126.net'||u.hostname==='test.stream.qqmusic.qq.com'){
   const range=init.headers?.range||init.headers?.Range
   const r=/bytes=(\d+)-(\d*)/.exec(range||'')
   const first=r?Number(r[1]):0,last=r?.[2]?+r[2]:file.length-1
   if(last-first<8192)probes.push([scope,first,last])
   else audioCalls++
   const headers={'content-type':'audio/mpeg','content-length':String(last-first+1),'accept-ranges':'bytes'}
   if(r)headers['content-range']='bytes '+first+'-'+last+'/'+file.length
   return new Response(init.method==='HEAD'?null:file.subarray(first,last+1),{status:r?206:200,headers})
 }
 if(u.hostname==='music.163.com'&&u.pathname.includes('cloudsearch'))return Response.json(wy)
 if(u.hostname.endsWith('.qq.com')&&/musicu.fcg|search_for_qq_cp/.test(u.pathname))return Response.json(qq)
 if(!scope)return Response.json({code:404},{status:404})
 const audio=scope==='wy'?'https://test.music.126.net/fixture.mp3':'https://test.stream.qqmusic.qq.com/fixture.mp3'
 return Response.json({code:200,msg:'success',message:'success',status:200,success:true,id:String(rid),name:title,
   data:{url:audio,code:200,id:rid,size:file.length,duration:186,time:186000,type:'mp3',level:'standard'},
   result:{url:audio,id:rid},url:audio,playUrl:audio,musicUrl:audio})
}
app.on('browser-window-created',(_,w)=>{
 w.show=()=>{};w.showInactive=()=>{};w.focus=()=>{};w.setSkipTaskbar(true)
 w.webContents.setAudioMuted(true);w.webContents.setBackgroundThrottling(false)
 if(!main)main=w
})
const run=s=>main.webContents.executeJavaScript(s,true)
async function until(expr,ms=12000){
 const deadline=Date.now()+ms
 while(Date.now()<deadline){
   if(main&&!main.webContents.isLoadingMainFrame()&&await run(expr))return
   await wait(90)
 }
 throw Error('timeout')
}
async function verify(){
 await until("typeof __store!=='undefined'&&!!__store.getState().settings")
 await run("window.S=()=>__store.getState();window.A=__audio;window.startCount=0;A.addEventListener('playing',()=>startCount++);true")
 await until("S().sources?.mfEntries?.filter(e=>e.enabled&&e.loaded).length===2")
 stage='catalog'
 await run("S().setView('search');S().doSearch('LISN-QA Tests','all').then(()=>true)")
 await until("S().results.some(t=>t.name==='LISN-QA'&&t.origins.length===2)")
 await run("(()=>{const item=S().results.find(t=>t.name==='LISN-QA'&&t.origins.length===2);__store.setState({current:item,queue:[item],queueIdx:0})})();true")
 assert(!await run("S().sources.providers.some(p=>p.id.startsWith('lx:'))"))
 assert.equal(audioCalls,0)
 const problems=[]
 for(const platform of ['wy','tx']){
  stage=platform
  await until("!!document.querySelector('.track-sources')")
  await run("document.querySelector('.track-sources').click();true")
  await until("!!document.querySelector('.track-picker .mf-attempt')")
  const button="document.querySelector('.track-picker [data-provider=\"mf:sub-"+platform+"\"]')"
  assert(await run(button+'?.disabled'))
  assert.equal(await run("document.querySelector('.mf-attempt select')?.value"),'standard')
  await run("document.querySelector('.track-picker .mf-attempt summary').click();document.querySelector('.track-picker .mf-attempt input').click();true")
  await until('!'+button+'.disabled')
  if(process.env.LISN_QA_CAPTURE){
   const directory=process.env.LISN_QA_CAPTURE
   fs.mkdirSync(directory,{recursive:true})
   await wait(380); main.webContents.invalidate()
   await main.webContents.capturePage();await wait(420)
   fs.writeFileSync(path.join(directory,'mf-choices-'+platform+'.png'),(await main.webContents.capturePage()).toPNG())
  }
  const before=audioCalls
  scope=platform
  await run(button+".click();true")
  await until("S().stage==='failed'||(S().playing&&S().resolveInfo?.providerId==='mf:sub-"+platform+"'&&A.currentTime>.25)")
  if(await run("S().stage==='failed'")){
    console.log('CHECK '+platform+' 拒绝，未取得播放地址 '+(audioCalls-before)+' 次流读取')
    problems.push(platform);scope='';continue
  }
  const start=await run("A.currentTime")
  console.log('CHECK '+platform+' 声音解码开始 '+start.toFixed(2))
  await until("S().playing&&A.currentTime>"+(start+15.5)+"&&A.webkitAudioDecodedByteCount>0",24500)
  const result=await run("({provider:S().resolveInfo.providerId,time:A.currentTime,duration:A.duration,decoded:A.webkitAudioDecodedByteCount,starts:startCount})")
  assert(result.duration>185&&result.duration<187&&result.provider==='mf:sub-'+platform&&audioCalls>before)
  assert(await run("S().current.key===S().queue[0].key&&S().queue.length===1&&S().queueIdx===0&&!S().pinnedSourceId"))
  assert(probes.some(x=>x[0]===platform))
  assert(await run("S().quality==='flac'&&S().resolveInfo.quality==='128k'&&S().resolveInfo.format==='MP3'"))
  assert(result.time-start>15 && result.starts===starts.length+1)
  if(starts.length)assert(start>=starts[0].time-.3)
  starts.push(result)
  console.log('PASS '+JSON.stringify(result))
  if(process.env.LISN_QA_CAPTURE){
    await wait(180);main.webContents.invalidate();await main.webContents.capturePage();await wait(350)
    fs.writeFileSync(path.join(process.env.LISN_QA_CAPTURE,'mf-result-'+platform+'.png'),(await main.webContents.capturePage()).toPNG())
  }
  await run("S().pause();true")
  scope=''
 }
 console.log('RESULT '+JSON.stringify({archive:!!process.env.LISN_QA_ASAR,probes:probes.slice(0,10),audioCalls,problems}))
 assert(!problems.length)
}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{
  const u=new URL(d.url)
  cb({cancel:!['file:','data:','about:','blob:'].includes(u.protocol)&&!(u.hostname==='127.0.0.1'&&u.pathname.startsWith('/media/'))})
 })
 require(path.join(root,'out/main/index.js'))
 await verify();completed=true;app.exit(0)
}).catch(async e=>{
 console.log('FAIL '+stage+' '+e.name+' '+(e.stack||'').split('\n').find(l=>l.includes('verify-musicfree.cjs:'))?.split('verify-musicfree.cjs:').at(-1))
 if(main)console.log('CHECK '+JSON.stringify(await run("({stage:S().stage,error:S().playbackError,rows:S().results.map(t=>[t.name==='LISN-QA',t.artist==='Tests',t.origins.length]),starts:startCount})").catch(()=>{})))
 app.exit(1)
})
setTimeout(()=>app.exit(2),106000)