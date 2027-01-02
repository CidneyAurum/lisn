// Read only generated signals from prepare-tones.ps1. A private profile holds all scratch data.
const {app,session}=require('electron')
const {setTimeout:wait}=require('node:timers/promises')
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os')
const {createHash}=require('node:crypto')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lisn-damaged-'))
const library=path.join(dir,'library')
fs.mkdirSync(library)
const base=process.env.LISN_QA_ASAR||path.join(__dirname,'..')
const signals=process.env.LISN_QA_TONES||path.resolve(__dirname,'../../qa-local/tones')
const tone=fs.readFileSync(path.join(signals,'LISN - Tone 40.flac'))
const broken=path.join(library,'Test - Gap.flac')
const truncated=path.join(library,'Test - Incomplete.flac')
const clean=path.join(library,'Test - Clean.flac')
const source=Buffer.from(tone)
assert.equal(tone.subarray(0,4).toString(),'fLaC')
source.fill(0,Math.floor(tone.length/2),Math.floor(tone.length/2)+1600)
fs.writeFileSync(clean,tone)
fs.writeFileSync(broken,source)
fs.writeFileSync(truncated,tone.subarray(0,Math.floor(tone.length*.4)))
const sha=b=>createHash('sha256').update(b).digest('hex')
const hash=sha(source)
fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({downloadDir:library,autoCheckUpdates:false,audius:false,desktopLyrics:false}))
app.setPath('userData',dir)
app.setPath('sessionData',dir)
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const net=globalThis.fetch
globalThis.fetch=async()=>{throw Error('offline')}
let main,stage='startup'
app.on('browser-window-created',(_,w)=>{
 w.show=()=>{};w.showInactive=()=>{};w.focus=()=>{};w.setSkipTaskbar(true)
 w.webContents.setAudioMuted(true);w.webContents.setBackgroundThrottling(false)
 if(!main)main=w
})
const run=s=>main.webContents.executeJavaScript(s,true)
async function until(expr,ms=13000){
 const deadline=Date.now()+ms
 while(Date.now()<deadline){
  if(main&&!main.webContents.isLoadingMainFrame()&&await run(expr))return
  await wait(100)
 }
 throw Error('timeout')
}
async function check(){
 await until("typeof __store!=='undefined'&&__store.getState().library?.files?.length===3")
 await run('window.S=()=>__store.getState();window.A=__audio;true')
 const issue=async file=>{
   const url=await run('glass.localStreamUrl('+JSON.stringify(file)+')')
   assert.equal(new URL(url).hostname,'127.0.0.1')
   assert.equal((await net(url,{method:'HEAD'})).status,200)
   return url
 }
 const recover=url=>run('glass.recoverLocal('+JSON.stringify(url)+')')
 stage='access'
 assert(!await recover(broken))
 assert(!await recover('https://example.invalid/track.flac'))
 const cut=await issue(truncated)
 assert(!await recover(cut))
 console.log('PASS 拒绝路径和外部地址，截断过多的音频不作修补')
 stage='recovery'
 const original=await issue(clean),sample=await issue(broken)
 const perfect=await recover(original)
 assert.equal(perfect.missingMs,0)
 const before=Buffer.from(await (await net(perfect.streamUrl)).arrayBuffer())
 const result=await recover(sample)
 assert(result?.streamUrl && result.missingMs>=0 && result.missingMs<=2000)
 assert.equal((await net(perfect.streamUrl,{method:'HEAD'})).status,404)
 const wave=Buffer.from(await (await net(result.streamUrl)).arrayBuffer())
 assert.equal(wave.subarray(0,4).toString(),'RIFF')
 assert.equal(wave.length,before.length)
 assert.equal(wave.length,44+40*wave.readUInt32LE(28))
 assert(wave.subarray(0,110000).equals(before.subarray(0,110000)))
 assert(wave.subarray(-110000).equals(before.subarray(-110000)))
 assert(!wave.equals(before))
 const range=await net(result.streamUrl,{headers:{range:'bytes=98000-99000'}})
 assert.equal(range.status,206)
 assert(Buffer.from(await range.arrayBuffer()).equals(wave.subarray(98000,99001)))
 assert.equal(sha(fs.readFileSync(broken)),hash)
 assert(!await recover(result.streamUrl))
 await run('glass.releaseLocal('+JSON.stringify(result.streamUrl)+');true')
 await wait(100)
 assert.equal((await net(result.streamUrl,{method:'HEAD'})).status,404)
 console.log('PASS 坏帧前后 PCM 与正常样本一致，时间轴和区间读取可用，切歌后撤销旧地址')
 stage='change'
 const stale=await issue(clean)
 fs.appendFileSync(clean,Buffer.alloc(2))
 assert(!await recover(stale))
 assert.equal((await net(stale,{method:'HEAD'})).status,409)
 console.log('PASS 原文件变更后拒绝复用先前许可')
 stage='play'
 await run('void S().playLocalFile('+JSON.stringify(broken)+',"Gap","Test");true')
 await until('S().playing&&A.currentTime>.4')
 await run('A.currentTime=14;true')
 await until('S().playing&&A.currentTime>23&&A.webkitAudioDecodedByteCount>0',24000)
 const repaired=fs.readFileSync(path.join(dir,'lisn.log'),'utf8').includes('local-recovery')
 const address=await run('A.src')
 const pos=await run('A.currentTime')
 await run('S().pause();true')
 assert(sha(fs.readFileSync(broken))===hash)
 assert(repaired)
 await run('void S().playLocalFile('+JSON.stringify(clean)+',"Clean","Test");true')
 await until('S().playing&&S().current.name==="Clean"')
 assert.equal((await net(address,{method:'HEAD'})).status,404)
 console.log('RESULT '+JSON.stringify({repaired,position:pos,originalUnchanged:true,archive:!!process.env.LISN_QA_ASAR}))
}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{
   const u=new URL(d.url)
   cb({cancel:!['data:','about:','file:','blob:'].includes(u.protocol)&&!(u.hostname==='127.0.0.1'&&u.pathname.startsWith('/media/'))})
 })
 require(path.join(base,'out/main/index.js'))
 await check()
 app.exit(0)
}).catch(e=>{console.log('FAIL '+stage+' '+e.name+' '+(e.stack||'').split('\n').find(l=>l.includes('verify-local-flac.cjs:'))?.split('verify-local-flac.cjs:').at(-1));app.exit(1)})
setTimeout(()=>app.exit(2),75000)