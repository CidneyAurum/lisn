// Isolated tests. Account, playlists, permissions and download are local fixtures.
// Opt-in live mode only requests a fresh, unscanned login key and anonymous
// metadata for a channel test. Never print or save the code or account response.
const { app, session, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { setTimeout:wait } = require('node:timers/promises')
const home=fs.mkdtempSync(path.join(os.tmpdir(),'lisn-ncm-check-'))
const root=process.env.LISN_QA_ASAR||path.join(__dirname,'..')
const runtime=path.join(root,'out/main/netease-api.cjs')
const live=process.env.LISN_QA_NETEASE==='1'
const handoffs=[]
const intercept=async url=>{handoffs.push(url)}
shell.openExternal=intercept
assert.equal(shell.openExternal,intercept)
app.setPath('userData',home)
app.setPath('sessionData',home)
app.commandLine.appendSwitch('mute-audio')
delete process.env.ELECTRON_RENDERER_URL
delete process.env.GLASS_DEBUG_SHOT
const tone=fs.readFileSync(path.join(process.env.LISN_QA_TONES||path.resolve(__dirname,'../../qa-local/tones'),'LISN - Tone 40.flac'))
fs.writeFileSync(path.join(home,'settings.json'),JSON.stringify({downloadDir:home,autoCheckUpdates:false,quality:'flac',lyricLanguage:'both'}))
const calls=[],requests=[],site='https://fake.music.126.net/'
const sample = {id:98123456,name:'Test signal',ar:[{name:'LISN QA'}],al:{name:'Offline set'},dt:40000}
let restricted=true
const many=Array.from({length:171},(_,i)=>({...sample,id:sample.id+i,name:i===0?'Test signal':'测试信号 '+(i+1)}))
const ok=body=>({status:200,body:{code:200,...body}})
const approved=site+'play'
const offline=site+'download'
const fixture=async(name,data,options)=>{
  calls.push(name)
  if (name==='login_qr_key')return ok({data:{unikey:'test-only-qrcode-1'}})
  if (name==='login_qr_create')return ok({data:{qrimg:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}})
  if (name==='login_qr_check')return {...ok({code:803}),cookie:['MUSIC_U=mock-session-sentinel; HttpOnly']}
  if (options.website) {assert.equal(typeof options.webFetch,'function');return ok({data:{account:null,profile:null}})}
  assert.equal(data.cookie.MUSIC_U,'mock-session-sentinel')
  if (name==='login_status')return ok({data:{account:{id:21},profile:{nickname:'LISN QA'}}})
  if (name==='user_playlist')return ok({playlist:[{id:33,name:'Test collection',trackCount:171}],more:false})
  if (name==='playlist_track_all')return ok({songs:[sample]})
  if (name==='playlist_detail')return ok({playlist:{trackIds:many.map(v=>({id:v.id}))}})
  if (name==='song_detail')return ok({songs:many.filter(v=>data.ids.split(',').includes(String(v.id))).reverse()})
  if (name==='likelist')return ok({ids:[sample.id]})
  if (name==='user_cloud')return ok({count:1,data:[{simpleSong:sample}]})
  if (name==='cloudsearch')return ok({result:{songs:[sample],songCount:1}})
  if (name==='song_url_v1' && restricted)throw {status:400,body:{code:-460}}
  if (name==='song_url_v1')return ok({data:[{code:200,id:sample.id,url:approved,type:'flac'}]})
  if (name==='song_download_url_v1')return ok({data:{code:200,id:sample.id,url:offline,type:'flac'}})
  if (name==='lyric')return ok({lrc:{lyric:'[00:00]TEST 01\n[00:05]TEST 02'},tlyric:{lyric:'[00:00.20]测试一\n[00:05.12]测试二'}})
  if (name==='logout')return ok({})
  throw Error('unexpected operation')
}
let main
const run=expr=>main.webContents.executeJavaScript(expr,true)
async function until(expr,label,t=12000){
 const deadline=Date.now()+t
 while(Date.now()<deadline){if(main && !main.webContents.isLoadingMainFrame() && await run(expr))return;await wait(100)}
 throw Error('timeout '+label)
}
const click=async selector=>{
 await until('!!document.querySelector('+JSON.stringify(selector)+')','button '+selector)
 await run('document.querySelector('+JSON.stringify(selector)+').click();true')
}
async function picture(label){
 if(!process.env.LISN_QA_CAPTURE)return
 const dir=process.env.LISN_QA_CAPTURE
 fs.mkdirSync(dir,{recursive:true})
 await wait(500)
 for(let i=0;i<3;i++){main.webContents.invalidate();await main.webContents.capturePage();await wait(360)}
 const shot=await main.webContents.capturePage()
 fs.writeFileSync(path.join(dir,label+'.png'),shot.toPNG())
}
const api=require(runtime)
const network=globalThis.fetch
async function verifyRuntime(){
 const q=await api('login_qr_create',{key:'demo-test-key',qrimg:true,cookie:{}},{})
 assert(q.body.data.qrimg.startsWith('data:image/png;base64,'))
 if(!live)return
 const permitted=['/eapi/login/qrcode/unikey','/eapi/cloudsearch/pc','/eapi/login/qrcode/client/login']
 globalThis.fetch=async(input,init)=>{
   const url=new URL(input)
   if(!permitted.includes(url.pathname)||url.origin!=='https://interface.music.163.com'||init.method!=='POST')throw Error('blocked')
   return network(input,init)
 }
 const result=await api('cloudsearch',{keywords:'左右声道测试',limit:3,cookie:{}},{})
 assert(result.body.result.songs.length>0)
 const login=await api('login_qr_key',{cookie:{}},{})
 const key=login.body.data.unikey
 assert(typeof key==='string' && /^[a-zA-Z0-9_=-]{8,512}$/.test(key))
 const qr=await api('login_qr_create',{key,qrimg:true,cookie:{}},{})
 assert(qr.body.data.qrimg.startsWith('data:image/png;base64,'))
 const waiting=await api('login_qr_check',{key,cookie:{}},{})
 console.log('CHECK public anonymous search='+result.body.result.songs.length+' qr=generated poll='+Number(waiting?.body?.code))
 assert.equal(Number(waiting.body.code),801)
}
// Exercise the real upstream module chain as shipped, injecting at HTTP only.
// The server is synthetic even when public QR validation is enabled.
async function verifyBindings(){
 const prev=globalThis.fetch
 const visited=[]
 const answers={
   '/login/qrcode/unikey':{unikey:'12345678'},
   '/login/qrcode/client/login':{code:803},
   '/w/nuser/account/get':{account:{id:21},profile:{nickname:'QA'}},
   '/user/playlist':{playlist:[{id:33,trackCount:1}]},
   '/v6/playlist/detail':{playlist:{trackIds:[{id:sample.id}]}},
   '/v3/song/detail':{songs:[sample]},
   '/song/enhance/player/url/v1':{data:[{code:200,id:sample.id,url:approved,type:'flac'}]},
   '/song/enhance/download/url/v1':{data:{code:200,id:sample.id,url:offline,type:'flac'}},
   '/song/like/get':{ids:[sample.id]},
   '/v1/cloud/get':{data:[{simpleSong:sample}],count:1},
   '/song/lyric':{lrc:{lyric:'[00:00]QA'}},
   '/logout':{}
 }
 let web=false
 const server=async(input,init)=>{
   const url=new URL(input)
   assert.equal(init.method,'POST')
   assert.equal(init.redirect,'error')
   const endpoint=url.pathname.replace(/^\/(?:eapi|weapi|api)\//,'/')
   assert(Object.hasOwn(answers,endpoint))
   visited.push(endpoint)
   const headers=new Headers(init.headers)
   assert.equal(init.credentials,web?'include':'omit')
   if(web)assert.equal(headers.get('cookie'),null)
   else if(!endpoint.startsWith('/login/qrcode/'))assert(headers.get('Cookie').includes('mock-session-sentinel'))
   return Response.json({code:200,...answers[endpoint]},{headers:endpoint.endsWith('/client/login')?
     {'Set-Cookie':'MUSIC_U=mock-session-sentinel; HttpOnly; Path=/; Secure'}:{}})
 }
 globalThis.fetch=server
 try {
   const anon={cookie:{}}
   const key=await api('login_qr_key',anon,{})
   assert.equal(key.body.data.unikey,'12345678')
   const checked=await api('login_qr_check',{...anon,key:'12345678'},{})
   assert.equal(checked.body.code,803)
   assert(checked.cookie.some(x=>x.includes('mock-session-sentinel')))
   const params={id:sample.id,limit:30,offset:0,uid:21,level:'standard',cookie:{MUSIC_U:'mock-session-sentinel'}}
   const state=await api('login_status',params,{})
   assert.equal(state.body.data.account.id,21)
   assert.equal((await api('user_playlist',params,{})).body.playlist.length,1)
   assert.equal((await api('playlist_track_all',{...params,id:33},{})).body.songs[0].id,sample.id)
   assert.equal((await api('playlist_detail',{...params,id:33},{})).body.playlist.trackIds[0].id,sample.id)
   assert.equal((await api('song_detail',{...params,ids:String(sample.id)},{})).body.songs[0].id,sample.id)
   assert.equal((await api('likelist',params,{})).body.ids[0],sample.id)
   assert.equal((await api('user_cloud',params,{})).body.count,1)
   assert.equal((await api('song_url_v1',params,{})).body.data[0].url,approved)
   assert.equal((await api('song_download_url_v1',params,{})).body.data.url,offline)
   assert((await api('lyric',params,{})).body.lrc.lyric)
   await api('logout',params,{})
   web=true
   const site=await api('login_status',anon,{website:true,webFetch:server})
   assert.equal(site.body.data.account.id,21)
   assert.equal(new Set(visited).size,Object.keys(answers).length)
   console.log('CHECK 真实工具模块与 HTTP 夹具 '+visited.length+' 次交互通过')
 } finally {globalThis.fetch=prev}
}
async function inspect(){
 await until("typeof __store!=='undefined' && __store.getState().settings",'window')
 await run("window.S=()=>__store.getState();S().setView('netease');true")
 await until("!!document.querySelector('.ncm-scan')",'cloud view')
 await picture('connect')
 await click('.ncm-web')
 await until("document.body.innerText.includes('未确认官网登录状态')",'no website login')
 await click('.ncm-scan')
 await until("document.querySelector('.cloud-code img')?.naturalWidth>0",'QR')
 await until("document.body.innerText.includes('Test collection')",'playlists')
 const safe=await run("glass.netease.state().then(s=>s.connected&&!s.cookie && !JSON.stringify(s).includes('sentinel'))")
 assert(safe)
 const file=path.join(home,'accounts','netease.dat')
 if(fs.existsSync(file))assert(!fs.readFileSync(file).includes('sentinel'))
 await run("(()=>{const e=document.querySelector('.cloud-search input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Test');e.dispatchEvent(new Event('input',{bubbles:true}))})();true")
 await click('.cloud-search button.primary')
 await until("document.body.innerText.includes('Test signal')",'authenticated search')
 await click('.cloud-links button:nth-child(2)')
 await until("document.body.innerText.includes('Test signal')",'likes')
 await click('.cloud-links button:nth-child(3)')
 await until("document.body.innerText.includes('Test signal')",'cloud')
 await click('.cloud-links button:first-child')
 await click('.cloud-lists button')
 await until("document.body.innerText.includes('Test signal')",'tracks')
 await picture('tracks')
 assert.equal(await run("document.querySelectorAll('.cloud-view .song-row').length"),50)
 assert(await run("S().setPinnedSource('account:netease')"))
 await run("window.startCount=0; __audio.addEventListener('playing',()=>startCount++);true")
 await click('.play-all')
 await until("S().queue.length===171 && S().queueIdx===0",'play all pages')
 assert.deepEqual(await run("S().queue.map(s=>s.origins[0].songId)"),many.map(v=>String(v.id)))
 assert.equal(calls.filter(n=>n==='playlist_detail').length,1)
 console.log('PASS 网易云 171 首测试歌单跨页排回原顺序，完整队列仅请求一次索引')
 await until("S().stage==='failed'&&S().error?.includes('-460')&&document.querySelector('.retry-once')",'service refusal')
 assert(await run("S().queueIdx===0&&!S().playing&&__audio.paused&&!__audio.src&&startCount===0&&S().pinnedSourceId==='account:netease'"))
 assert.equal(requests.length,0)
 assert(await run('glass.netease.state().then(s=>s.connected&&s.verified)'))
 await picture('service-refusal')
 await click('.track-sources')
 await until("!!document.querySelector('.track-picker .source-choice')",'account choices')
 assert(await run("document.querySelectorAll('.track-picker .source-choice').length===1&&document.querySelector('.track-picker .source-choice').dataset.provider==='account:netease'&&!document.querySelector('.mf-attempt')"))
 await click('.track-picker header button')
 console.log('PASS 账号曲目不出现在社区取流或检索候选')
 assert.equal(handoffs.length,0)
 if(await run('glass.cloudMusicInstalled()')){
   await click('.cloud-client')
   await until("!document.querySelector('.cloud-client')?.disabled",'handoff')
   assert.equal(handoffs.length,1)
   assert.equal(handoffs[0],'orpheus://'+Buffer.from(JSON.stringify({type:'song',id:String(sample.id),cmd:'play',channel:'webset'})).toString('base64'))
   assert(await run("S().stage==='failed'&&__audio.paused&&S().queueIdx===0&&startCount===0"))
   console.log('PASS 已识别官方客户端处理器，捕获并核对系统调用，未启动外部程序，未计为内部起播')
 }
 const layout=await run("(()=>{const p=document.querySelector('.deck .playback-error');return {overflow:p.scrollHeight-p.clientHeight,cross:p.getBoundingClientRect().bottom-document.querySelector('.deck .timeline').getBoundingClientRect().top}})()")
 assert(layout.overflow<=1 && layout.cross<=1)
 restricted=false
 await run("[...document.querySelectorAll('.playback-error button')].find(b=>b.textContent.includes('重试')).click();true")
 await until("S().playing&&__audio.currentTime>12.3&&__audio.webkitAudioDecodedByteCount>0&&startCount===1",'recovered queue',18000)
 assert(await run("S().queueIdx===0&&S().queue.length===171&&S().current.key===S().queue[0].key&&S().pinnedSourceId==='account:netease'"))
 console.log('PASS 模拟 -460 保持账号和 171 首队列，未请求媒体，解除模拟错误后重试只起播一次，已过 12 秒')
 await picture('service-recovered')
 await until("S().playing && S().resolveInfo?.providerId==='account:netease' && __audio.currentTime>1 && __audio.webkitAudioDecodedByteCount>0",'real local decoding')
 await run("localStorage.setItem('lisn:motion','off');S().pause();S().setFullPlayer(true);true")
 await until("document.querySelector('.lrc-translation')?.innerText==='测试一'",'translated line')
 await run("S().setFullPlayer(false);true")
 await click('.song-actions [title^="下载"]')
 await until("S().downloads.some(x=>x.status==='completed' && x.sourceId==='account:netease')",'download')
 assert(fs.readdirSync(home).some(f=>f.endsWith('.flac')&&fs.readFileSync(path.join(home,f)).equals(tone)))
 const lrc=fs.readdirSync(home).find(f=>f.endsWith('.lrc'))
 assert(lrc && fs.readFileSync(path.join(home,lrc),'utf8').includes('测试二'))
 assert.equal(await run("JSON.stringify(S()).includes('mock-session-sentinel')"),false)
 assert.equal(await run("JSON.stringify(S()).includes('fake.music.126.net')"),false)
 const ticket=await run('S().streamUrl')
 await click('.ncm-disconnect')
 await until("!!document.querySelector('.ncm-scan')",'logout')
 assert.equal(await run('glass.netease.state().then(s=>s.connected)'),false)
 assert(!fs.existsSync(file))
 assert.equal(new URL(ticket).hostname,'127.0.0.1')
 assert.equal((await network(ticket,{method:'HEAD'})).status,404)
 await until("S().streamUrl===null && !S().playing && !__audio.hasAttribute('src')",'revoke buffered audio')
 assert(calls.includes('song_download_url_v1') && calls.includes('song_url_v1'))
 assert(requests.includes('download')&&requests.includes('play'))
 console.log('PASS 扫码、账号、歌单、实际本地解码、独立下载、双语歌词、凭据隔离及退出')
}
app.on('browser-window-created',(_event,w)=>{
 w.show=()=>{}
 w.focus=()=>{}
 w.setSkipTaskbar(true)
 w.webContents.setAudioMuted(true)
 w.webContents.setBackgroundThrottling(false)
 if(!main)main=w
})
app.whenReady().then(async()=>{
 await verifyRuntime()
 await verifyBindings()
 require.cache[require.resolve(runtime)].exports=fixture
 globalThis.fetch=async(input,opt={})=>{
   if(![approved,offline].includes(String(input)))throw Error('offline')
   assert(!Object.keys(opt.headers||{}).some(k=>/cookie|authorization/i.test(k)))
   requests.push(input===offline?'download':'play')
   const offset=Number(/bytes=(\d+)/i.exec(opt.headers?.Range||'')?.[1]||0)
   return new Response(tone.subarray(offset),{status:input===offline?200:206,headers:{
     'Content-Type':'audio/flac','Accept-Ranges':'bytes','Content-Length':String(tone.length-offset),
     'Content-Range':'bytes '+offset+'-'+(tone.length-1)+'/'+tone.length}})
 }
 session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{
   const u=new URL(d.url)
   cb({cancel:!['about:','file:','data:','blob:'].includes(u.protocol) && !(u.hostname==='127.0.0.1' && u.pathname.startsWith('/media/'))})
 })
 require(path.join(root,'out/main/index.js'))
 await inspect()
 app.exit(0)
}).catch(e=>{console.log('FAIL '+(e.name||'unknown')+' '+(String(e.message).startsWith('timeout ')?e.message:'')+' '+(e.stack||'').split('\n').find(x=>/verify-netease\.cjs:\d+/.test(x))?.split('verify-netease.cjs:').pop());app.exit(1)})
setTimeout(()=>{console.log('FAIL deadline');app.exit(1)},90000)
