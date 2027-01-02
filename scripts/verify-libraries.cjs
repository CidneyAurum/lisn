// Uses a disposable loopback Navidrome server and synthetic test signals.
// The test supplies neither a personal server address nor production account credentials.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {spawn}=require('node:child_process')
const {randomBytes}=require('node:crypto')
const {app,session}=require('electron')
const assert=require('node:assert/strict')
const {setTimeout:wait}=require('node:timers/promises')
const template=path.resolve(process.env.LISN_NAV_TEST||path.join(__dirname,'../../qa-local/nav-check'))
const home=fs.mkdtempSync(path.join(os.tmpdir(),'lisn-library-check-'))
const state=path.join(home,'state'),downloads=path.join(home,'empty')
const root=process.env.LISN_QA_ASAR ||path.join(__dirname,'..')
const fresh=()=>randomBytes(24).toString('hex')
const credential=fresh()
let service,main,origin,step='initial',failures=0
let replace=false,seenNotice=0
const good=fs.readFileSync(path.join(template,'library','LISN - Dawn.flac'))
const short=fs.readFileSync(path.join(template,'library','LISN - Short.mp3'))
function media(data,mime,headers){
 const start=Number(/bytes=(\d+)/i.exec(headers?.Range||'')?.[1]||0)
 return new Response(data.subarray(start),{status:206,headers:{'content-type':mime,'content-length':String(data.length-start),
   'content-range':'bytes '+start+'-'+(data.length-1)+'/'+data.length,'accept-ranges':'bytes'}})
}
app.setPath('userData',home)
app.setPath('sessionData',home)
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('disable-background-timer-throttling')
delete process.env.ELECTRON_RENDERER_URL
delete process.env.GLASS_DEBUG_SHOT
for(const dir of [state,downloads,path.join(home,'sources')])fs.mkdirSync(dir,{recursive:true})
fs.writeFileSync(path.join(home,'settings.json'),JSON.stringify({downloadDir:downloads,desktopLyrics:false,autoCheckUpdates:false,audius:false,quality:'flac'}))
const network=globalThis.fetch
const run=s=>main.webContents.executeJavaScript(s,true)
const until=async(fn,n=150)=>{
 for(let i=0;i<n;i++){if(await fn())return;await wait(100)}
 throw Error('timeout')
}
const requests=[]
async function launch(){
 step='service'
 const server=require('node:net').createServer()
 const port=await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',()=>{const p=server.address().port;server.close(e=>e?reject(e):resolve(p))}))
 origin='http://127.0.0.1:'+port
 const env={...process.env, ND_ADDRESS:'127.0.0.1',ND_PORT:String(port),ND_MUSICFOLDER:path.join(template,'library'),ND_DATAFOLDER:state,
  ND_ENABLEEXTERNALSERVICES:'false',ND_ENABLEINSIGHTSCOLLECTOR:'false',ND_DEVAUTOCREATEADMINPASSWORD:credential,ND_LOGLEVEL:'error',
  ND_FFMPEGPATH:fs.readFileSync(path.join(template,'ffmpeg-path.txt'),'utf8').replace(/^\uFEFF/,'').trim()}
 service=spawn(path.join(template,'navidrome.exe'),[],{env,windowsHide:true,cwd:state,stdio:'ignore'})
 service.on('error',()=>{failures++})
 await until(async()=>{if(service.exitCode!==null||failures)throw Error('server exit')
   try{return (await network(origin+'/',{signal:AbortSignal.timeout(600)})).ok}catch{return false}},235)
}
globalThis.fetch=async(input,init={})=>{
 const u=new URL(input)
 if(u.origin===origin && u.pathname==='/qa-lookup')return Response.json({url:origin+'/qa-backup'})
 if(u.origin===origin && u.pathname==='/qa-backup')return media(good,'audio/flac',init.headers)
 if(replace && u.origin===origin && u.pathname==='/rest/stream.view'){seenNotice++;return media(short,'audio/mpeg',init.headers)}
 if(u.origin!==origin || !u.pathname.startsWith('/rest/')){failures++;throw Error('blocked')}
 const res=await network(input,init)
 requests.push([u.pathname,res.status])
 return res
}
app.on('browser-window-created',(_e,w)=>{
 w.show=()=>{};w.focus=()=>{};w.showInactive=()=>{};w.setSkipTaskbar(true)
 w.webContents.setAudioMuted(true);w.webContents.setBackgroundThrottling(false)
 if(!main)main=w
})
async function inspect(){
 step='open'
 await until(()=>main&&!main.webContents.isLoadingMainFrame()&&run("typeof __store!=='undefined'&&!!__store.getState().settings"))
 await run("window.S=()=>__store.getState();window.A=__audio;true")
 step='credential'
 const auth=await run('glass.collections.connect('+JSON.stringify({base:origin,mode:'password',username:'admin',secret:credential,match:true,remember:true})+')')
 assert(auth.connected && auth.checked)
 assert(!JSON.stringify(auth).includes(credential))
 console.log('PASS 实际 Navidrome 服务握手，临时用户凭据与渲染态隔离')
 step='scan'
 await until(()=>run("glass.collections.browse('Dawn',1).then(r=>{window.page=r;return r.songs.length===1})"),45)
 const details=await run("({files:page.songs.length,length:page.songs[0].durationMs,provider:page.songs[0].origins[0].providerId})")
 assert(details.provider==='library:navidrome'&&Math.abs(details.length-40000)<1200)
 const lists=await run("glass.collections.playlists().then(v=>Array.isArray(v))")
 assert(lists)
 step='stream'
 await run('void S().play(page.songs[0],page.songs);true')
 await until(()=>run("S().playing&&S().resolveInfo?.providerId==='library:navidrome'&&A.currentTime>.35&&A.webkitAudioDecodedByteCount>0"))
 assert(await run("S().streamUrl.startsWith('http://127.0.0.1:')&&!JSON.stringify(S()).includes('/rest/stream')"))
 assert(requests.some(([p,code])=>p.includes('/stream')&&[200,206].includes(code)))
 const priv=await run("S().streamUrl")
 await run('S().pause();true')
 console.log('PASS 真实检索、歌单、代理、FLAC 解码及进度推进')
 step='same-recording'
 const fake={key:'old-synthetic',name:'Dawn',artist:'LISN',album:'Signals',durationMs:40000,origins:[{providerId:'fixture',platform:'tx',songId:'000TestRecord1'}]}
 await run('void S().play('+JSON.stringify(fake)+');true')
 await until(()=>run("S().playing&&A.currentTime>.35&&S().resolveInfo?.providerId==='library:navidrome'&&S().resolveInfo?.crossPlatform&&S().current?.key==='old-synthetic'"))
 await run('S().pause();true')
 console.log('PASS 旧条目自动匹配私人服务器的唯一同版录音，原队列未被改写')
 step='notice fallback'
 replace=true
 await run("window.started=[];A.addEventListener('playing',()=>started.push(A.duration));true")
 await run('void S().play('+JSON.stringify({...fake,key:'simulated-short'})+');true')
 await until(()=>run("S().playing&&A.currentTime>.45&&S().resolveInfo?.providerId==='qa-backup'&&S().current?.key==='simulated-short'"))
 assert(seenNotice>0)
 assert(await run("started.length===1 && started[0]>39 && started[0]<41"))
 console.log('PASS 模拟六秒可解码提示在播放前被拦截，同曲独立备用服务起播一次')
 replace=false
 await run('S().pause();true')
 step='account recovery'
 // 本地权限夹具只模拟 -460；音频从真实的独立 Navidrome 测试服务取得。
 const accountTrack={...fake,key:'netease:77777',origins:[{providerId:'account:netease',platform:'wy',songId:'77777'}]}
 assert(await run('glass.netease.useWebsite().then(s=>s.connected)'))
 const n=requests.filter(([url])=>url.includes('search3')).length
 await run('void S().play('+JSON.stringify(accountTrack)+');true')
 await until(()=>run("S().stage==='failed'&&S().error.includes('-460')"))
 assert.equal(requests.filter(([url])=>url.includes('search3')).length,n)
 const opts={base:origin,mode:'password',username:'admin',secret:credential,match:true,remember:true,matchAccount:true}
 assert(await run('glass.collections.connect('+JSON.stringify(opts)+').then(s=>s.matchAccount)'))
 assert(await run("S().setPinnedSource('account:netease')"))
 await run('S().retryPlayback();true')
 await until(()=>run("S().stage==='failed'&&S().error.includes('-460')&&!!document.querySelector('.retry-once')"))
 await run("document.querySelector('.retry-once').click();true")
 await until(()=>run("S().playing&&S().resolveInfo?.providerId==='library:navidrome'&&S().pinnedSourceId==='account:netease'&&A.currentTime>.4"))
 await run('S().pause();true')
 console.log('PASS 未单独授权时不向私人服务检索，指定来源失败后仅本曲换源，保留原锁定')
 assert(await run("S().setPinnedSource(null)"))
 await run('void S().play('+JSON.stringify(accountTrack)+');true')
 await until(()=>run("S().playing&&A.currentTime>.4&&S().resolveInfo?.providerId==='library:navidrome'&&S().current.key==='netease:77777'&&A.webkitAudioDecodedByteCount>0"))
 await wait(12300)
 assert(await run("A.currentTime>12&&S().queueIdx===0&&S().playing&&S().current.key==='netease:77777'"))
 await run('S().pause();true')
 console.log('PASS 模拟网易云 -460 后自动匹配授权的同版录音，真实 Navidrome 串流连续解码超过 12 秒')
 step='preferred local'
 const localFile=path.join(downloads,'LISN - Dawn.flac')
 fs.copyFileSync(path.join(template,'library','LISN - Dawn.flac'),localFile)
 await run('S().refreshLibrary().then(()=>true)')
 await run('void S().play('+JSON.stringify({...fake,key:'from-disk'})+');true')
 await until(()=>run("S().playing && A.currentTime>.2 && S().resolveInfo?.providerId==='library:local'"))
 console.log('PASS 同版文件加入后本地优先，实际解码无需网络')
 await run('S().pause();true')
 step='revoke'
 await run("glass.collections.disconnect().then(()=>true)")
 assert(!await run("glass.collections.state().then(v=>v.connected)"))
 assert.equal((await network(priv,{method:'HEAD'})).status,404)
 assert(!fs.existsSync(path.join(home,'accounts','server.dat')))
 console.log('PASS 退出后撤销私人曲库地址，清除独立凭据')
 console.log('RESULT '+JSON.stringify({server:'Navidrome',requests:requests.length,streams:requests.filter(([p])=>p.includes('stream')).map(r=>r[1]),archive:!!process.env.LISN_QA_ASAR}))
}
let ending=false
async function finish(code){
 if(ending)return
 ending=true
 if(service&&service.exitCode===null){service.kill();await Promise.race([new Promise(r=>service.once('exit',r)),wait(2000)])}
 app.exit(code)
}
app.whenReady().then(async()=>{
 await launch()
 fs.writeFileSync(path.join(home,'sources','http-templates.json'),JSON.stringify({templates:[
   {id:'qa-backup',name:'备用测试服务',platforms:['tx'],enabled:true,urlTemplate:origin+'/qa-lookup',qualities:['flac']}
 ]}))
 session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{
  const u=new URL(d.url)
  cb({cancel:!['file:','data:','about:','blob:'].includes(u.protocol)&&!(u.hostname==='127.0.0.1'&&u.pathname.startsWith('/media/'))})
 })
 const runtime=path.join(root,'out/main/netease-api.cjs')
 require(runtime)
 require.cache[require.resolve(runtime)].exports=async name=>{
   if(name==='login_status')return {status:200,body:{code:200,data:{account:{id:21},profile:{nickname:'LISN QA'}}}}
   if(name==='song_url_v1')throw {status:400,body:{code:-460}}
   return {status:200,body:{code:200}}
 }
 require(path.join(root,'out/main/index.js'))
 await inspect()
 await finish(0)
}).catch(async e=>{console.log('FAIL '+step+' '+e.name+' '+JSON.stringify(requests.slice(-4)));await finish(1)})
setTimeout(()=>{console.log('FAIL deadline '+step);void finish(1)},83000)
