// Live requests are limited to public JSON metadata. Audio always comes from a local test signal.
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('node:assert/strict')
const {app,session}=require('electron')
const {setTimeout:wait}=require('node:timers/promises')
const home=fs.mkdtempSync(path.join(os.tmpdir(),'lisn-audius-'))
const root=process.env.LISN_QA_ASAR||path.join(__dirname,'..')
const online=process.env.LISN_QA_AUDIUS==='1'
const tone=fs.readFileSync(path.resolve(__dirname,'../../qa-local/tones/LISN - Tone 186.mp3'))
app.setPath('userData',home)
app.setPath('sessionData',home)
app.commandLine.appendSwitch('mute-audio')
delete process.env.ELECTRON_RENDERER_URL
fs.writeFileSync(path.join(home,'settings.json'),JSON.stringify({autoCheckUpdates:false,downloadDir:home,desktopLyrics:false,audius:true}))
const base='https://api.audius.co/v1/'
const local={id:'fixture101',title:'Local test signal',user:{name:'Audio QA'},duration:186,
  access:{stream:true},is_available:true,is_streamable:true,stream_conditions:null}
const remote=globalThis.fetch
let main,stage='init',gate=false,streamCount=0,liveId
globalThis.fetch=async(input,init={})=>{
 const url=new URL(input)
 assert(url.origin==='https://api.audius.co')
 assert(!Object.keys(init.headers||{}).some(k=>/cookie|authorization/i.test(k)))
 if(online && url.pathname==='/v1/tracks/search' && url.searchParams.get('query')==='field recording'){
    const response=await remote(url.href,{redirect:'error',credentials:'omit',signal:init.signal})
    const data=(await response.clone().json()).data
    assert(response.ok&&Array.isArray(data))
    console.log('CHECK Audius 公开检索 HTTP '+response.status+' 共 '+data.length+' 条')
    return response
 }
 if(online && liveId && url.pathname==='/v1/tracks/'+liveId && !url.searchParams.has('preview')){
    const result=await remote(url.href,{redirect:'error',credentials:'omit',signal:init.signal})
    assert(result.ok)
    console.log('CHECK Audius 公开条目详情 HTTP '+result.status)
    return result
 }
 if(url.pathname==='/v1/tracks/search'&&url.searchParams.get('query')==='fixture'){
   return Response.json({data:[local,
    {...local,id:'gated',is_stream_gated:true},{...local,id:'noStream',access:{stream:false}},
    {...local,id:'hidden',is_unlisted:true},{...local,id:'costly',stream_conditions:{purchase:true}}]})
 }
 if(url.pathname==='/v1/tracks/fixture101')return Response.json({data:gate?{...local,access:{stream:false}}:local})
 if(url.pathname==='/v1/tracks/fixture101/stream'){
   if(gate)throw Error('gated')
   streamCount++
   const offset=Number(/bytes=(\d+)/i.exec(init.headers?.Range||'')?.[1]||0)
   return new Response(tone.subarray(offset),{status:206,headers:{'Content-Type':'audio/mpeg','Accept-Ranges':'bytes','Content-Length':String(tone.length-offset),'Content-Range':'bytes '+offset+'-'+(tone.length-1)+'/'+tone.length}})
 }
 throw Error('external content blocked')
}
app.on('browser-window-created',(_,w)=>{
  w.show=()=>{};w.showInactive=()=>{};w.focus=()=>{};w.setSkipTaskbar(true)
  w.webContents.setAudioMuted(true);w.webContents.setBackgroundThrottling(false)
  if(!main)main=w
})
const run=s=>main.webContents.executeJavaScript(s,true)
async function until(expr){
 for(let i=0;i<125;i++){
   if(main&&!main.webContents.isLoadingMainFrame()&&await run(expr))return
   await wait(80)
 }
 throw Error('timeout')
}
async function check(){
 await until("typeof __store!=='undefined'&&!!__store.getState().settings")
 await run("window.S=()=>__store.getState();window.A=__audio;true")
 if(online){
  stage='metadata'
  const page=await run("glass.collections.searchAudius('field recording',1)")
  assert(page.songs.length>0)
  liveId=page.songs[0].origins[0].songId
  assert(/^[a-zA-Z0-9]{3,32}$/.test(liveId))
  // Only resolve an application ticket. No player or request is attached to it.
  const ok=await run('glass.resolve('+JSON.stringify(page.songs[0])+',"128k",null,{requestId:"meta-only",remainingMs:7500,exclude:[],resources:[],preferReliable:true}).then(r=>r.providerId==="catalog:audius" && r.streamUrl.startsWith("http://127.0.0.1:"))')
  assert(ok&&await run('!A.src && A.paused')&&!streamCount)
  console.log('PASS Audius 开放串流标记 '+page.songs.length+' 条，详情核权生成票据，没有请求外部音频')
 }
 stage='filter'
 await run("S().setView('search');S().doSearch('fixture','audius').then(()=>true)")
 assert.equal(await run('S().results.length'),1)
 await until("document.querySelectorAll('.song-row').length===1")
 assert(await run('!document.querySelector(\'.song-actions [title^="下载"]\')'))
 stage='play'
 await run("document.querySelector('.song-identity').click();true")
 await until("S().playing&&S().resolveInfo?.providerId==='catalog:audius'&&A.currentTime>.3&&A.webkitAudioDecodedByteCount>0")
 assert(streamCount>0)
 await run('S().pause();true')
 const prev=streamCount
 gate=true;stage='revoke'
 const result=await run("glass.resolve(S().results[0],'128k',null,{requestId:'gated',remainingMs:4300,resources:[],exclude:[],preferReliable:true}).then(()=>false,e=>String(e).includes('完整串流'))")
 assert(result)
 assert.equal(streamCount,prev)
 await run("glass.collections.audiusEnabled(false).then(()=>true)")
 await until("S().sources.providers.every(p=>p.id!=='catalog:audius')")
 console.log('PASS Audius 受限内容过滤、本地替身解码、播放前权限复核与停用')
 console.log('RESULT '+JSON.stringify({archive:!!process.env.LISN_QA_ASAR,liveMetadata:online,externalAudioRequests:0}))
}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{
  const u=new URL(d.url)
  cb({cancel:!['data:','file:','about:','blob:'].includes(u.protocol)&&!(u.hostname==='127.0.0.1'&&u.pathname.startsWith('/media/'))})
 })
 require(path.join(root,'out/main/index.js'))
 await check();app.exit(0)
}).catch(e=>{console.log('FAIL',stage,e.name,String(e.stack||'').split('\n').find(s=>s.includes('verify-audius.cjs:'))?.split('verify-audius.cjs:').pop());app.exit(1)})
setTimeout(()=>app.exit(2),60000)
