// Live HTTPS requests are restricted to script files with verified digests
// and a single, credential-free, JSON-only search for a non-musical test term.
// No music URL can pass through this launcher. No session credentials are used.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, session } = require('electron')
const assert = require('node:assert/strict')
const {setTimeout:wait}=require('node:timers/promises')
const cfg=require('../shared/musicfree-subscription.json')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lisn-sub-test-'))
const evidence={loaded:[],downloads:[],blocked:0,query:'左右声道测试',lookup:'not-attempted'}
const approved=new Map()
for(const row of cfg.plugins){
  approved.set('https://raw.githubusercontent.com/'+cfg.repo+'/'+cfg.revision+'/'+row.file,row.id)
  approved.set(row.entry,row.id)
}
const lx=require('../shared/lx-catalog.json')
for(const row of lx){
  approved.set('https://raw.githubusercontent.com/'+row.repo+'/'+row.revision+'/'+row.file,row.id)
  approved.set('https://fastly.jsdelivr.net/gh/'+row.repo+'@'+row.revision+'/'+row.file,row.id)
}
let simulate=false
const tone=fs.readFileSync(path.join(__dirname,'../../qa-local/tones/LISN - Tone 40.flac'))
const mockAudio='http://127.0.0.1:19876/generated-tone.mp3'
const actualFetch=globalThis.fetch
app.setPath('userData',root)
app.setPath('sessionData',root)
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('disable-background-timer-throttling')
delete process.env.ELECTRON_RENDERER_URL
delete process.env.GLASS_DEBUG_SHOT
const deny=()=>{evidence.blocked++;throw Error('blocked')}
globalThis.fetch=async(addr,opts)=>{
  const key=approved.get(String(addr))
  if(key){
    if (process.env.LISN_QA_SUB_CACHE) {
      const folder=process.env.LISN_QA_SUB_CACHE
      const item=cfg.plugins.find(e=>e.id===key)
      const file=item?'bundle-hub-'+path.basename(item.file).replace('-source.plugin.js','')+'.js.src':
        'bundle-'+(key==='pack-xinghai'?'xh-':'lx-')+key.slice(5)+'.js.src'
      evidence.downloads.push({id:key,fixture:true})
      return new Response(fs.readFileSync(path.join(folder,file)),{status:200})
    }
    const result=await actualFetch(addr,{redirect:'error',signal:opts?.signal})
    evidence.downloads.push({id:key,http:result.status})
    return result
  }
  const url=new URL(addr)
  if(!process.env.LISN_QA_SUB_CACHE && evidence.lookup==='not-attempted' && url.origin==='https://music.163.com' && url.pathname==='/api/cloudsearch/pc' && url.searchParams.get('s')===evidence.query){
    evidence.lookup='requested'
    const endpoint=new URL('https://music.163.com/api/cloudsearch/pc')
    endpoint.search=new URLSearchParams({s:evidence.query,type:'1',limit:'3',offset:'0'})
    const response=await actualFetch(endpoint,{signal:opts?.signal,redirect:'error',headers:{'Accept':'application/json','User-Agent':'LISN/0.1.11 metadata-check (github.com/CidneyAurum/lisn)'}})
    evidence.lookup=response.status
    if(!response.headers.get('content-type')?.includes('json'))return deny()
    return response
  }
  if(simulate){
    if(String(addr)===mockAudio) {
      const offset=Number((opts?.headers?.Range||'').match(/bytes=(\d+)/)?.[1]||0)
      return new Response(tone.subarray(offset),{status:206,headers:{'Content-Type':'audio/flac','Accept-Ranges':'bytes',
        'Content-Length':String(tone.length-offset),'Content-Range':'bytes '+offset+'-'+(tone.length-1)+'/'+tone.length}})
    }
    const reply={code:200,status:200,success:true,url:mockAudio,data:{url:mockAudio,name:'LISN-QA',artist:'LISN',title:'LISN-QA',singer:'LISN'},title:'LISN-QA',singer:'LISN'}
    return new Response(JSON.stringify(reply),{status:200,headers:{'content-type':'application/json'}})
  }
  return deny()
}
function done(code,error){
  console.log('SUBSCRIPTION '+JSON.stringify({...evidence,code,error}))
  app.exit(code)
}
app.whenReady().then(()=>{
  session.defaultSession.webRequest.onBeforeRequest((info,callback)=>{
    const url=new URL(info.url)
    const localMedia=url.protocol==='http:' && url.hostname==='127.0.0.1' && url.pathname.startsWith('/media/')
    callback({cancel:!localMedia && !['file:','data:','about:','blob:','devtools:'].includes(url.protocol)})
  })
  fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({autoCheckUpdates:false,mode:'manual',pinnedProviderId:'lx:ikun',quality:'flac'}))
  const archive=process.env.LISN_QA_ASAR
  require(archive?path.join(archive,'out/main/index.js'):'../out/main/index.js')
}).catch(e=>done(1,e.name))
app.on('browser-window-created',(_ev,win)=>{
  win.show=()=>{}
  win.setSkipTaskbar(true)
  win.webContents.setAudioMuted(true)
  win.webContents.once('did-finish-load',()=>inspect(win).then(()=>done(0),e=>done(1,e.name+' '+String(e.message).slice(0,95))))
})
setTimeout(()=>done(1,'deadline exceeded'),360000)
async function inspect(w){
  const run=s=>w.webContents.executeJavaScript(s,true)
  const until=async(test,timeout=12000)=>{
    const end=Date.now()+timeout
    while(Date.now()<end){ if(await run(test))return;await wait(150) }
    throw Error('UI timeout')
  }
  const capture=async name=>{
    if(!process.env.LISN_QA_CAPTURE)return
    await wait(650);w.webContents.invalidate();await w.webContents.capturePage();await wait(520)
    fs.mkdirSync(process.env.LISN_QA_CAPTURE,{recursive:true})
    fs.writeFileSync(path.join(process.env.LISN_QA_CAPTURE,name+'.png'),(await w.webContents.capturePage()).toPNG())
  }
  await run('window.S=()=>__store.getState(); S().setView("sources"); true')
  await until('!!document.querySelector(".subscription-panel button") && !!S().settings')
  assert.equal(await run('S().pinnedSourceId'),null)
  assert.equal(await run('S().sources.lxEntries.some(e=>["ikun","sixyin","lx"].includes(e.id))'),false)
  evidence.retiredVisible=false
  await capture('plugins-before')
  await run('document.querySelector(".subscription-panel button").click();true')
  await until('!document.querySelector(".subscription-panel button") || !document.querySelector(".subscription-panel button").disabled',125000)
  await wait(750)
  evidence.loaded=await run('S().sources.mfEntries.filter(e=>e.id.startsWith("sub-")).map(e=>({id:e.id,version:e.version,loaded:e.loaded}))')
  await capture('plugins-loaded')
  assert.equal(evidence.loaded.filter(x=>x.loaded).length,cfg.plugins.length)
  assert.ok(evidence.loaded.every(x=>cfg.plugins.find(c=>c.id===x.id && c.version===x.version)))
  await run('void S().doSearch("左右声道测试");true')
  await until('S().searched && !S().searching',23000)
  evidence.search=await run('S().results.filter(s=>s.origins.some(o=>o.providerId==="mf:sub-wy")).map(s=>({hasId:!!s.origins[0].songId,hasNative:!!s.origins[0].extra?.mfItem?._src}))')
  evidence.noPlayback=await run('!S().playing && __audio.paused')
  await run('void S().refreshSources();true')
  await wait(300)
  assert.equal(await run('S().sources.providers.some(p=>p.health.lastPlaybackOk>0)'),false)
  await run('void window.glass.setMfEnabled("sub-tx",false);true')
  await wait(500)
  const off=await run('window.glass.sources().then(s=>s.mfEntries.find(e=>e.id==="sub-tx").enabled)')
  assert.equal(off,false)
  const calls=evidence.downloads.length
  await run('window.glass.setMfEnabled("sub-tx",true).then(()=>true)')
  assert.equal(evidence.downloads.length,calls)
  evidence.cached=true
  simulate=true
  await run('document.querySelector(".lx-bundle button").click();true')
  await wait(420)
  await until('!document.querySelector(".lx-bundle button") || !document.querySelector(".lx-bundle button").disabled',150000)
  await wait(700)
  evidence.lx=await run('S().sources.lxEntries.filter(e=>e.id.startsWith("pack-")).map(e=>({id:e.id,loaded:e.loaded}))')
  evidence.optional=[]
  for(const plugin of cfg.plugins.filter(p=>p.id.startsWith('extra-'))){
    const loaded=await run('window.glass.setMfEnabled("'+plugin.id+'",true).then(r=>r.mfEntries.find(t=>t.id==="'
      +plugin.id+'")?.loaded===true)')
    evidence.optional.push({id:plugin.id,loaded})
  }
  await run('S().refreshSources().then(()=>true)')
  await wait(1800)
  await capture('extensions-loaded')
  evidence.localTests=[]
  const fixtures = [
    {providerId:'legacy',platform:'kw',songId:'99990001234'},
    {providerId:'mf:sub-wy',platform:'wy',songId:'netease_99990001234',extra:{mfItem:{id:'netease_99990001234',_src:{netease:{id:'99990001234'}}}}},
    {providerId:'mf:sub-tx',platform:'tx',songId:'qq_000qAtEst1234U',extra:{mfItem:{id:'qq_000qAtEst1234U',_src:{qq:{mid:'000qAtEst1234U'}}}}}
  ]
  assert.equal(await run('S().sources.providers.filter(p=>p.caps.metadataOnly).length'),2)
  assert.equal(await run('S().sources.providers.some(p=>p.caps.platforms.includes("mg"))'),false)
  for(const p of evidence.lx.filter(p=>p.loaded)) for (const origin of fixtures) {
    const id='lx:'+p.id
    const start=Date.now()
    await run('S().setPinnedSource(null)')
    const item={key:'qa:'+p.id+':'+origin.platform,name:'LISN-QA',artist:'LISN',album:'test',durationMs:40000,origins:[origin]}
    await run('void S().play('+JSON.stringify(item)+');true')
    await until('S().stage==="failed" || (S().playing && S().resolveInfo?.providerId==="'+id+'" && __audio.currentTime>1.1)',18000)
    const state=await run('({stage:S().stage,source:S().resolveInfo?.providerId,code:S().playbackError,decoded:__audio.webkitAudioDecodedByteCount,length:__audio.duration,at:__audio.currentTime})')
    const passed=state.stage==='playing' && state.source===id && state.decoded>0 && state.at>1 && state.length>39 && state.length<41
    evidence.localTests.push({id,platform:origin.platform,passed,ms:Date.now()-start,...state})
    await run('S().pause()')
  }
  assert.equal(evidence.lx.filter(e=>e.loaded).length,lx.length)
  assert.equal(evidence.optional.filter(e=>e.loaded).length,cfg.plugins.filter(p=>p.id.startsWith('extra-')).length)
  assert.equal(evidence.localTests.filter(e=>e.passed).length,lx.length*fixtures.length)
}
