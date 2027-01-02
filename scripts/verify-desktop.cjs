// 隔离桌面回归。只用合成测试音和自写行，不读系统用户目录。
// 可选 LISN_QA_COVERS 指向两个已确认的 https jpg 封面地址，LISN_QA_OFFICIAL=1 允许打开公开登录页。
const { app, BrowserWindow, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {setTimeout:wait} = require('node:timers/promises')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lisn-desktop-'))
app.setPath('userData', userData)
app.setPath('sessionData', userData)
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('disable-background-timer-throttling')
delete process.env.ELECTRON_RENDERER_URL
delete process.env.GLASS_DEBUG_SHOT

const covers = process.env.LISN_QA_COVERS ? JSON.parse(fs.readFileSync(process.env.LISN_QA_COVERS, 'utf8')) : []
for (const address of covers) {
  const u = new URL(address)
  assert(['https://img4.kuwo.cn','https://y.gtimg.cn'].includes(u.origin))
  assert(!u.username && !u.password && !u.search && u.pathname.endsWith('.jpg'))
}
const captured = process.env.LISN_QA_CAPTURE
const live = process.env.LISN_QA_OFFICIAL === '1'
const qaTrack = path.join(userData,'QA - Local.mp3')
fs.copyFileSync(path.join(__dirname,'../../qa-local/tones/LISN - Tone 186.mp3'),qaTrack)
fs.writeFileSync(qaTrack.replace(/\.mp3$/,'.lrc'),'[00:00.00]TEST 001\n[00:05.00]TEST 002\n[00:14.00]TEST 003\n[00:16.00]A long layout test with enough words to span two rows and confirm the fast transition before the next label\n[00:17.20]TEST 005')
fs.writeFileSync(qaTrack.replace(/\.mp3$/,'.zh.lrc'),'[00:00.12]测试一\n[00:05.00]测试二\n[00:14.10]测试三\n[00:16.00]这是一行用于检查独立折行和快速切换的中文测试文字，足够长以检验两行是否有重叠\n[00:17.20]测试五')
fs.writeFileSync(path.join(userData,'settings.json'),JSON.stringify({autoCheckUpdates:false,downloadDir:userData,desktopLyrics:true,limbus:{position:'top'}}))
const fixture = path.join(userData,'sources')
fs.mkdirSync(fixture)
fs.writeFileSync(path.join(fixture,'lx-config.json'),JSON.stringify({entries:[{id:'pack-feichangdao',enabled:true,rawUrl:'https://example.invalid/gone.js'}],resolveOrder:['lx:pack-feichangdao','gd']}))
let main, overlay, tests=0
const test=msg=>{tests++;console.log('PASS '+msg)}
const until=async(fn,what,ms=12500)=>{
  const end=Date.now()+ms
  while (Date.now()<end){ if(await fn())return;await wait(100) }
  throw new Error('timeout '+what)
}
const js=(w,expr)=>w.webContents.executeJavaScript(expr,true)
const run=s=>js(main,s)
const onOverlay=s=>js(overlay,s)
const counts={cover:0,denied:0}
globalThis.fetch=async()=>{counts.denied++;throw Error('offline')}
app.on('browser-window-created',(_e,w)=>{
  w.show=()=>{}
  w.showInactive=()=>{}
  w.focus=()=>{}
  w.setSkipTaskbar(true)
  w.webContents.setAudioMuted(true)
  w.webContents.setBackgroundThrottling(false)
  const pref=w.webContents.getLastWebPreferences()
  if(w.webContents.session!==session.defaultSession){
    const begin=Date.now()
    for(const event of ['did-start-navigation','did-navigate','did-finish-load','dom-ready','did-fail-load']){
      w.webContents.on(event,(_event,url,...args)=>{
        const link=typeof url==='string'?url:w.webContents.getURL()
        if(event==='did-start-navigation' && !args[1])return
        let domain=''
        try {domain=new URL(link).hostname}catch{}
        console.log('CHECK remote '+event+' '+(Date.now()-begin)+'ms '+domain+' '+(typeof url==='number'?url:''))
      })
    }
  }
  if(pref.transparent||w.isAlwaysOnTop())overlay=w
  w.webContents.on('did-finish-load',()=>{
    const url=w.webContents.getURL()
    if(!url.startsWith('file:'))return
    if(url.endsWith('#overlay'))overlay=w
    else main=w
  })
})
const picture=async (w,name)=>{
  if(!captured)return
  fs.mkdirSync(captured,{recursive:true})
  await wait(800)
  w.webContents.invalidate()
  await w.webContents.capturePage()
  await wait(610)
  w.webContents.invalidate()
  await wait(190)
  const shot=await w.webContents.capturePage()
  assert(!shot.isEmpty())
  fs.writeFileSync(path.join(captured,name+'.png'),shot.toPNG())
}
const pixels=async()=>onOverlay("(()=>{const c=document.querySelector('canvas');if(!c)return 0;const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i]>64)n++;return n})()")
const samplePNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
async function account(site) {
  const s=session.fromPartition('persist:lisn-official-'+site)
  assert.notEqual(s,session.defaultSession)
  const base=site==='wy'?'https://music.163.com':'https://y.qq.com'
  const allowed=new Set(['music.163.com','y.qq.com','s2.music.126.net','s1.music.126.net','s3.music.126.net','y.qq.com','y.gtimg.cn','y.qq.com.cn','qzonestyle.gtimg.cn'])
  // 未登录的临时会话，不点击登录，不装载媒体、不提交任何表单或搜索。
  s.webRequest.onBeforeRequest((d,cb)=>{
    const u=new URL(d.url)
    const document=['mainFrame','subFrame'].includes(d.resourceType) && u.origin===base &&
      (u.pathname==='/' || u.pathname==='/login' || u.pathname==='/n/ryqq/' || u.pathname==='/n/ryqq_v2/')
    const style=['script','stylesheet','font'].includes(d.resourceType) && allowed.has(u.hostname) &&
      /\.(?:js|css|woff2?|ttf)$/i.test(u.pathname)
    if ((d.resourceType==='mainFrame'||d.resourceType==='subFrame') && !document) console.log('CHECK denied '+u.hostname+' path='+u.pathname.replace(/[a-z0-9]{9,}/gi,'_').slice(0,50))
    cb({cancel:!live || u.protocol!=='https:' || d.method!=='GET' || !(document||style)})
  })
  const out=await run('window.glass.openOfficial({site:'+JSON.stringify(site)+'}).then(()=>true,()=>false)')
  const w=BrowserWindow.getAllWindows().find(w=>w.webContents.session===s)
  if(!live){assert.equal(out,false);if(w)w.destroy();return}
  assert(out && w)
  const prefs=w.webContents.getLastWebPreferences()
  assert(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration && !prefs.preload)
  assert.equal(new URL(w.webContents.getURL()).origin,base)
  await wait(2800)
  const status=await js(w,"({hasLogin:document.body.innerText.includes('登录'),hasFrame:!!document.querySelector('iframe'),bridge:typeof window.glass==='object',nonempty:document.body.innerText.length>12})")
  status.loginFrames=0
  for (const frame of w.webContents.mainFrame.framesInSubtree) {
    if (!frame.url.startsWith(base+'/')) continue
    try { if (await frame.executeJavaScript("document.body?.innerText?.includes('登录')")) status.loginFrames++ } catch{}
  }
  assert.equal(status.bridge,false)
  assert(status.loginFrames>0, '未能确认公开登录页显示')
  console.log('CHECK official '+site+' '+JSON.stringify(status))
  w.destroy()
}
async function inspect() {
  await until(()=>main && overlay,'windows')
  await until(()=>run("typeof __store!=='undefined' && !!__store.getState().settings"),'renderer')
  await run('window.S=()=>__store.getState();window.A=__audio;true')
  assert.equal(await run('glass.limbusVisible()'),true)
  assert.equal(await run('S().sources.lxEntries.some(e=>e.id==="pack-feichangdao")'),false)
  await until(async()=>await pixels()>25,'idle overlay')
  test('恢复桌面歌词开关，未播放时悬浮窗有反馈')
  const song={key:'art-1',name:'LISN Test',artist:'QA',picUrl:'https://blocked.invalid/broken.jpg',origins:[{providerId:'sample',platform:'kw',songId:'1234',extra:{mfItem:{artwork:samplePNG}}}]}
  const select=async item=>run('__store.setState({current:'+JSON.stringify(item)+',queue:['+JSON.stringify(item)+'],queueIdx:0});true')
  await picture(main,'fresh')
  await select(song)
  const ready="document.querySelector('.to-stage [data-art=ready] img')?.naturalWidth>0"
  await until(()=>run(ready),'alternate cover')
  test('坏链接自动切换到同曲备用图片')
  await select({...song,key:'art-2',origins:[]})
  await until(()=>run("!!document.querySelector('.to-stage [data-art=empty]')&&!document.querySelector('.to-stage img')"),'placeholder')
  test('所有封面均失败时显示本地图标')
  if(covers.length===2){
    await select({...song,key:'cover-test',name:'Cover QA',artist:'LISN',picUrl:covers[0],
      origins:[{providerId:'legacy',platform:'kw',songId:'001',extra:{mfItem:{artwork:covers[0]}}},
        {providerId:'legacy2',platform:'tx',songId:'002',extra:{mfItem:{artwork:covers[1]}}}]})
    await until(()=>run(ready),'verified album',17500)
    const data=await run("(()=>{const i=document.querySelector('.to-stage img');return [new URL(i.currentSrc).hostname,i.naturalWidth,i.naturalHeight]})()")
    assert(data[1]>=60 && data[2]>=60)
    test('截图同曲封面实际解码 '+data.join(' '))
    await wait(2300)
    await until(()=>run(ready),'stable album')
    await picture(main,'repaired-cover')
    assert(await run(ready+" && getComputedStyle(document.querySelector('.to-stage img')).visibility==='visible'"))
    await run('S().setFullPlayer(true);true')
    await until(()=>run("document.querySelector('.record-stack [data-art=ready] img')?.naturalWidth>=60"),'full cover')
    await run('S().setFullPlayer(false);true')
  }
  const item={key:'local:'+qaTrack,name:'Local QA',artist:'LISN',origins:[]}
  await run('void S().play('+JSON.stringify(item)+');true')
  await until(()=>run('S().playing && A.currentTime>1.2 && A.webkitAudioDecodedByteCount>0'),'local playback')
  const text=()=>onOverlay("document.querySelector('canvas')?.dataset.mode")
  await until(async()=>await text()==='line' && await pixels()>25,'timed lyrics')
  await run('S().pause();true')
  await wait(3000)
  assert(await pixels()>25)
  test('真实测试音驱动歌词，暂停超过 2.5 秒后仍显示')
  await picture(overlay,'paused-lyrics')
  const before=await onOverlay("document.querySelector('canvas').dataset.index")
  await run('A.currentTime=10;true')
  await until(async()=>await onOverlay("document.querySelector('canvas').dataset.index")!==before && await pixels()>25,'seek')
  test('暂停拖动后切句')
  await run('S().setFullPlayer(true);true')
  await until(()=>run("document.querySelectorAll('.focus-frame .lyric-language button').length===3"),'mode controls')
  const change=async mode=>{
    await run("document.querySelector('[data-language="+mode+"]').click();true")
    await until(()=>run("S().settings.lyricLanguage==="+JSON.stringify(mode)),'saved mode')
  }
  const pauseAt=await run('A.currentTime')
  if(await run("document.querySelector('.motion-btn')?.getAttribute('aria-pressed')==='true'"))await run("document.querySelector('.motion-btn').click();true")
  await change('both')
  await until(()=>run("document.querySelector('.lrc-line.on .lrc-translation')?.textContent==='测试二'"),'bilingual row')
  await until(async()=>await onOverlay("document.querySelector('canvas').dataset.rows")==='2' && await pixels()>50,'overlay translation')
  // 不能只比较 DOM 状态。逐行读像素，确认两组字形之间确实留有空隙。
  const rowBands=async (execute,selector)=>execute('('+(() => {
    const c=document.querySelector('CANVAS_QA')
    const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data
    const bands=[]
    for(let y=0;y<c.height;y++){
      let count=0
      for(let x=0;x<c.width&&count<4;x++)if(d[(y*c.width+x)*4+3]>205)count++
      if(count<4)continue
      const last=bands.at(-1)
      if(!last||y-last[1]>3)bands.push([y,y])
      else last[1]=y
    }
    return bands.filter(([a,b])=>b-a>4)
  }).toString().replace('CANVAS_QA',selector)+')()')
  const separate=rows=>rows.length===2 && rows[1][0]-rows[0][1]>=5
  await until(async()=>separate(await rowBands(onOverlay,'canvas')),'overlapping bilingual overlay')
  const bands=await rowBands(onOverlay,'canvas')
  console.log('CHECK 桌面歌词两行间距 '+(bands[1][0]-bands[0][1])+'px')
  await picture(overlay,'bilingual-overlay')
  await picture(main,'bilingual-list')
  await run("document.querySelector('[title^=Limbus]').click();true")
  await until(()=>run("document.querySelector('.fp-limbus canvas')?.dataset.rows==='2'"),'performance translation')
  await until(async()=>separate(await rowBands(run,'.fp-limbus canvas')),'overlapping bilingual performance')
  await wait(550)
  assert(separate(await rowBands(run,'.fp-limbus canvas')),'暂停画面在首次布局后被清除')
  await picture(main,'bilingual-performance')
  await run('A.currentTime=17.10;true')
  await until(()=>run("Number(document.querySelector('.fp-limbus canvas')?.dataset.renderedRows)>=3"),'multi-row performance')
  await until(()=>onOverlay("Number(document.querySelector('canvas')?.dataset.renderedRows)>=3"),'multi-row overlay')
  await wait(1400)
  await picture(main,'wrapped-performance')
  await picture(overlay,'wrapped-overlay')
  for(const [execute,selector] of [[onOverlay,'canvas'],[run,'.fp-limbus canvas']]){
    const rows=await rowBands(execute,selector)
    console.log('CHECK 文字分区 '+selector+' '+JSON.stringify(rows))
    assert(rows.length>=3,'长句没有独立折行')
    const safe=await execute('('+(() => {
      const c=document.querySelector('CANVAS_QA')
      const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data
      for(let i=3;i<d.length;i+=4)if(d[i]>205){
        const pixel=(i-3)/4, x=pixel%c.width,y=Math.floor(pixel/c.width)
        if(x<2||x>=c.width-2||y<2||y>=c.height-2)return false
      }
      return true
    }).toString().replace('CANVAS_QA',selector)+')()')
    assert(safe,'字形超出屏幕')
  }
  test('原文和译文分别折行，短句切换前完成，无字形碰到画布边缘')
  await run('A.currentTime=10;true')
  await until(async()=>await onOverlay("document.querySelector('canvas')?.dataset.renderedRows")==='2','seek back')
  await change('zh')
  await until(()=>run("document.querySelector('.fp-limbus canvas')?.dataset.rows==='1'"),'one row')
  await run("document.querySelector('[title^=Limbus]').click();true")
  await until(()=>run("document.querySelector('.lrc-line.on')?.textContent==='测试二'"),'Chinese')
  await change('original')
  await until(()=>run("document.querySelector('.lrc-line.on')?.textContent==='TEST 002'"),'original')
  await change('both')
  assert.equal(await run('A.paused'),true)
  assert(Math.abs(await run('A.currentTime')-pauseAt)<.1)
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData,'settings.json'))).lyricLanguage,'both')
  await run('S().setFullPlayer(false);true')
  test('原文、中文、双语在桌面、全屏列表和演出切换，不改暂停位置')
  assert.equal(await run('glass.limbusToggle()'),false)
  assert.equal(await run('glass.limbusToggle()'),true)
  await until(async()=>await text()==='line' && await pixels()>25,'reopen')
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData,'settings.json'))).desktopLyrics,true)
  test('反复开关、重新推送及设置持久化')
  await select({...song,key:'art-other',origins:[]})
  await until(async()=>await text()==='waiting' && await pixels()>25,'missing lyrics')
  test('无时间轴时显示曲目信息，不残留旧歌词')
  await run("S().setView('sources');true")
  await until(()=>run("document.querySelectorAll('.official-actions button').length===2"),'official entry')
  await picture(main,'sources')
  assert.equal(await run("glass.openOfficial({site:'bad'}).then(()=>true,()=>false)"),false)
  if(live){await account('wy');await account('tx')}
  test('平台白名单及账号入口')
}
app.whenReady().then(async()=>{
  session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{
    const u=new URL(d.url)
    const local=['data:','file:','blob:','about:'].includes(u.protocol) || (u.protocol==='http:' && u.hostname==='127.0.0.1' && u.pathname.startsWith('/media/'))
    const image=covers.includes(d.url)&&d.resourceType==='image'
    if(image)counts.cover++
    cb({cancel:!local&&!image})
  })
  const root=process.env.LISN_QA_ASAR || path.join(__dirname,'..')
  require(path.join(root,'out/main/index.js'))
  await inspect()
  console.log('RESULT '+JSON.stringify({tests,...counts}))
  app.exit(0)
}).catch(e=>{console.log('FAIL '+e.name+' '+String(e.message).slice(0,130));app.exit(1)})
setTimeout(()=>{console.log('FAIL timeout');app.exit(1)},100000)
