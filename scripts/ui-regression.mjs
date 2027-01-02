// Offline integration checks against the built production renderer.
// Requires a local Chrome and Node with native fetch/WebSocket; never uses a user profile.
// Run: node scripts/ui-regression.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { access, mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const renderer = join(root, 'out', 'renderer')
const chromePath = process.env.LISN_TEST_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const sleep = ms => new Promise(done => setTimeout(done, ms))

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 0
    this.pending = new Map()
    this.listeners = new Map()
    ws.addEventListener('message', event => {
      const message = JSON.parse(String(event.data))
      if (message.id) {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        clearTimeout(pending.timer)
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)))
        else pending.resolve(message.result)
      } else {
        for (const listener of this.listeners.get(message.method) || []) listener(message.params, message.sessionId)
      }
    })
    ws.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(new Error('CDP connection closed'))
      }
      this.pending.clear()
    })
  }
  static async connect(url) {
    const ws = new WebSocket(url)
    await new Promise((done, fail) => {
      ws.addEventListener('open', done, { once: true })
      ws.addEventListener('error', fail, { once: true })
    })
    return new Cdp(ws)
  }
  on(method, listener) {
    const list = this.listeners.get(method) || []
    list.push(listener)
    this.listeners.set(method, list)
  }
  send(method, params = {}, sessionId) {
    const id = ++this.nextId
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP timeout: ${method}`))
      }, 10_000)
      this.pending.set(id, { resolve: resolvePromise, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }
}

function installFixtures() {
  const makeSong = (key, platform = 'kw') => ({
    key, name: `离线歌曲 ${key}`, artist: '离线歌手', origins: [{ providerId: 'offline', platform, songId: key }]
  })
  const search = [makeSong('search-a'), makeSong('search-b', 'wy'), makeSong('search-c')]
  const daily = [makeSong('daily-a'), makeSong('daily-b')]
  const custom = { id: 'custom-one', name: '离线自建歌单', createdAt: 1, songs: [makeSong('custom-a')] }
  const settings = { quality: '320k', playMode: 'loop', mode: 'auto', intervalMs: 2500, autoCheckUpdates: false, downloadDir: 'offline' }
  const sources = {
    providers: [
      { id: 'offline', name: '本机测试音源', kind: 'http-api', health: { status: 'ok', lastPlaybackOk: 10, playbackOk: 3 }, caps: { platforms: ['kw'], qualities: ['320k','128k'] } },
      { id: 'lx:second', name: '备用音源', kind: 'lx-script', health: { status: 'ok', lastPlaybackFailure: 30, playbackFailures: 1 }, caps: { platforms: ['kw','wy'], qualities: ['flac','320k','128k'] } },
      { id: 'gd', name: '内置音源', kind: 'gd', health: { status: 'ok' }, caps: { platforms: ['kw','wy'], qualities: ['320k','128k'] } }
    ],
    mode: 'auto', lxEntries: [{id:'second',name:'备用音源',enabled:true,canRollback:true,localVersion:'1.2'}],
    mfEntries: [{id:'extra',name:'已关闭的插件',enabled:false}], templates: [{id:'offline',name:'本机测试音源',enabled:true}], resolveOrder: []
  }
  const favorites = { id: 'lisn-favorites', name: '我的收藏', songs: [] }
  const cover = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#39c5bb"/></svg>')
  const mock = window.__mock = {
    makeSong, search, daily, custom, calls: [], unhandled: [], holdLyrics: new Set(), holdResolve: new Set(),
    pendingLyrics: new Map(), pendingResolve: new Map(), playCount: 0,
    releaseLyrics(key, raw) {
      for (const done of this.pendingLyrics.get(key) || []) done(raw)
      this.pendingLyrics.delete(key)
      this.holdLyrics.delete(key)
    },
    releaseResolve(key) {
      for (const done of this.pendingResolve.get(key) || []) done(stream(key))
      this.pendingResolve.delete(key)
      this.holdResolve.delete(key)
    }
  }
  const stream = key => ({ url: `${location.origin}/offline-audio/${key}`, streamUrl: `${location.origin}/offline-audio/${key}`, providerId: 'offline', platform: 'kw', quality: '320k' })
  const hold = (map, key) => new Promise(done => map.set(key, [...(map.get(key) || []), done]))
  const noOpSubscription = () => () => {}
  const api = {
    netease:{state:async()=>({connected:false}),onChange:noOpSubscription},
    getSettings: async () => ({ ...settings }),
    setMode: async (mode, pinnedProviderId) => {
      Object.assign(settings, {mode, pinnedProviderId})
      return Object.assign(sources, {mode, pinnedProviderId})
    },
    patchSettings: async patch => Object.assign(settings, patch),
    sources: async () => sources,
    queue: async () => [],
    plList: async () => favorites.songs.length ? [custom, { ...favorites }] : [custom],
    toggleLike: async song => {
      const added = !favorites.songs.some(item => item.key === song.key)
      favorites.songs = added ? [...favorites.songs, song] : favorites.songs.filter(s => s.key !== song.key)
      return added
    },
    plSaveFromSearch: async (name, keyword, songs) => { mock.saved = {name, keyword, count:songs.length} },
    pic: async () => cover,
    search: async (keyword, page = 1) => {
      mock.calls.push({ method: 'search', keyword, page })
      return { songs: keyword === '离线搜索' ? search : keyword === '长列表' ? Array.from({length:80}, (_,i) => makeSong('row-'+i)) : daily, page, hasMore: false }
    },
    resolve: async song => {
      mock.calls.push({ method: 'resolve', key: song.key })
      if (mock.blocked) throw new Error('所有音源均无法解析')
      return mock.holdResolve.has(song.key) ? hold(mock.pendingResolve, song.key) : stream(song.key)
    },
    lyric: async song => {
      mock.calls.push({ method: 'lyric', key: song.key })
      if (mock.holdLyrics.has(song.key)) return hold(mock.pendingLyrics, song.key)
      const text = song.key.startsWith('local:') ? 'LOCAL_LYRIC' : song.key === 'quick-new' ? 'NEW_LYRIC' : 'STEADY_LYRIC'
      return `[00:00]${text}\n[01:00]SECOND_LYRIC`
    },
    localStreamUrl: async path => `${location.origin}/offline-local/${encodeURIComponent(path)}`,
    libraryScan: async () => ({ dir: 'offline', files: [{ filePath: 'offline-song.mp3', name: '离线本地歌', artist: '本地歌手', isFlac: false, size: 1000, mtime: 1 }] }),
    enqueue: async song => ({ id: song.key, status: 'waiting' }),
    limbusVisible: async () => false,
    limbusToggle: async () => false,
    onOfficialAudio: noOpSubscription, openOfficial: async () => {},
    overlayPushLyrics() {}, overlayPushPos() {}, overlaySetConfig() {}, diag() {}, cancelResolve() {}, playbackReport() {}, streamFailure: async () => undefined, streamFormat:async()=>undefined,recoverLocal:async()=>undefined,releaseLocal:()=>{},cloudMusicInstalled:async()=>false,trackChoices:async()=>[],
    minimize() {}, maximize() {}, close() {},
    onQueue: noOpSubscription, onTrayControl: noOpSubscription, onSourcesChanged: noOpSubscription,
    onPlaylistsChanged: noOpSubscription, onLimbusState: noOpSubscription,
    onOverlayRepush: noOpSubscription, onLimbusConfig: noOpSubscription
  }
  window.glass = new Proxy(api, {
    get(target, key) {
      if (key in target) return target[key]
      return () => { mock.unhandled.push(String(key)); throw new Error(`Unmocked IPC: ${String(key)}`) }
    }
  })

  // Preserve real HTMLAudioElement/EventTarget behavior without decoding or requesting audio.
  const media = new WeakMap()
  const state = element => {
    if (!media.has(element)) media.set(element, { src: '', time: 0, paused: true })
    return media.get(element)
  }
  Object.defineProperties(HTMLMediaElement.prototype, {
    src: { configurable: true, get() { return state(this).src }, set(value) {
      const data = state(this)
      data.src = String(value); data.time = 0
      queueMicrotask(() => { this.dispatchEvent(new Event('loadedmetadata')); this.dispatchEvent(new Event('durationchange')) })
    } },
    currentSrc: { configurable: true, get() { return state(this).src } },
    currentTime: { configurable: true, get() { return state(this).time }, set(value) { state(this).time = Number(value) } },
    duration: { configurable: true, get() { return 180 } },
    paused: { configurable: true, get() { return state(this).paused } },
    readyState: { configurable: true, get() { return 4 } },
    buffered: { configurable: true, get() { return { length: 1, start: () => 0, end: () => 180 } } }
  })
  HTMLMediaElement.prototype.play = function () {
    state(this).paused = false
    mock.playCount++
    this.dispatchEvent(new Event('play'))
    return Promise.resolve()
  }
  HTMLMediaElement.prototype.pause = function () {
    if (!state(this).paused) {
      state(this).paused = true
      this.dispatchEvent(new Event('pause'))
    }
  }
  HTMLMediaElement.prototype.load = function () {}

  // React's production DevTools hook reports commits. Count performed work only when the
  // current fiber changed; untouched subtrees can retain old flags and must not be counted.
  const previous = new Map()
  window.__renderCounts = {}
  window.__reactInjected = false
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    inject() { window.__reactInjected = true; return 1 },
    onCommitFiberRoot(_renderer, root) {
      const next = new Map()
      const visit = fiber => {
        if (!fiber) return
        const type = fiber.type
        const name = type?.name || type?.displayName || type?.type?.name
        if (['FullPlayer', 'AddToPlaylistDialog', 'LyricLines', 'PlaybackProgress'].includes(name)) {
          next.set(name, fiber)
          if (previous.has(name) && previous.get(name) !== fiber && (fiber.flags & 1)) {
            window.__renderCounts[name] = (window.__renderCounts[name] || 0) + 1
          }
        }
        visit(fiber.child)
        visit(fiber.sibling)
      }
      visit(root.current)
      previous.clear()
      for (const [key, fiber] of next) previous.set(key, fiber)
    },
    onCommitFiberUnmount() {}
  }
}

await access(chromePath)
await access(join(renderer, 'index.html'))
const tempBase = await mkdtemp(join(tmpdir(), 'lisn-ui-regression-'))
const profile = join(tempBase, 'profile')
const results = []
const runtimeErrors = []
const blockedRequests = []
let chrome, cdp, sessionId
let chromeExited = false
let chromeLog = ''
const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname)
    const path = resolve(renderer, `.${pathname === '/' ? '/index.html' : pathname}`)
    if (!path.startsWith(renderer + sep)) { response.writeHead(403).end(); return }
    const content = await readFile(path)
    response.writeHead(200, { 'Content-Type': contentTypes[extname(path)] || 'application/octet-stream' })
    response.end(content)
  } catch { response.writeHead(404).end() }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}`

try {
  chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-default-apps', '--metrics-recording-only', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, '--window-size=1440,1000',
    '--autoplay-policy=no-user-gesture-required', 'about:blank'
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  chrome.once('exit', () => { chromeExited = true })
  chrome.stderr.on('data', data => { chromeLog = (chromeLog + String(data)).slice(-5000) })
  let endpoint
  for (let attempt = 0; attempt < 100; attempt++) {
    if (chromeExited) throw new Error(`Chrome exited before CDP started: ${chromeLog}`)
    try {
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/)
      endpoint = `ws://127.0.0.1:${port}${path}`
      break
    } catch { await sleep(100) }
  }
  if (!endpoint) throw new Error(`Chrome CDP startup timed out: ${chromeLog}`)
  cdp = await Cdp.connect(endpoint)
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  ;({ sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }))
  cdp.on('Runtime.exceptionThrown', event => runtimeErrors.push(event.exceptionDetails.exception?.description || event.exceptionDetails.text))
  cdp.on('Runtime.consoleAPICalled', event => {
    if (event.type === 'error') runtimeErrors.push(event.args.map(arg => arg.value || arg.description || '').join(' '))
  })
  cdp.on('Fetch.requestPaused', (event, session) => {
    const url = event.request.url
    const local = url.startsWith(origin + '/') || /^(data:|blob:|about:)/.test(url)
    if (!local) blockedRequests.push(url)
    void cdp.send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
      requestId: event.requestId, ...(!local ? { errorReason: 'BlockedByClient' } : {})
    }, session).catch(() => {})
  })
  await cdp.send('Page.enable', {}, sessionId)
  await cdp.send('Runtime.enable', {}, sessionId)
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId)
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${installFixtures.toString()})()` }, sessionId)
  await cdp.send('Page.navigate', { url: origin + '/' }, sessionId)

  const evaluate = async (fn, ...args) => {
    const response = await cdp.send('Runtime.evaluate', {
      expression: `(${fn.toString()})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true
    }, sessionId)
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text)
    return response.result.value
  }
  const waitFor = async (fn, description) => {
    // DOM nodes carry React references; return only a boolean across the CDP boundary.
    const predicate = new Function(`return Boolean((${fn.toString()})())`)
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(predicate)) return
      if (runtimeErrors.length) throw new Error(runtimeErrors.join('\n'))
      await sleep(30)
    }
    throw new Error(`UI condition timed out: ${description}`)
  }
  const click = selector => evaluate(selector => {
    const element = document.querySelector(selector)
    if (!element) throw new Error(`Missing UI element: ${selector}`)
    element.click()
  }, selector)
  const check = async (name, action) => {
    const detail = await action()
    assert.deepEqual(runtimeErrors, [], 'No renderer exceptions')
    results.push({ name, status: 'PASS', ...(detail ? { detail } : {}) })
    console.log(`PASS ${name}${detail ? ' ' + JSON.stringify(detail) : ''}`)
  }

  await waitFor(() => window.__store && document.querySelector('.hero') && window.__store.getState().playlists.length === 1, 'production app mount')
  const capture = async name => {
    const folder = process.env.LISN_SHOTS_DIR
    if (!folder) return
    await mkdir(folder, { recursive: true })
    await sleep(460)
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
    await writeFile(join(folder, name + '.png'), Buffer.from(data, 'base64'))
  }
  await capture('01-home')

  await check('filtered search row plays only the visible result queue', async () => {
    await evaluate(async () => {
      window.__store.getState().setView('search')
      await window.__store.getState().doSearch('离线搜索')
    })
    await waitFor(() => document.querySelectorAll('.song-row').length === 3, 'search rows')
    await evaluate(() => [...document.querySelectorAll('.segments button')].find(button => button.textContent.trim() === '酷我').click())
    await waitFor(() => document.querySelectorAll('.song-row').length === 2, 'filtered search rows')
    await click('.song-row button[title="播放"]')
    await waitFor(() => window.__store.getState().playing, 'filtered song playback')
    await capture('02-search')
    assert.deepEqual(await evaluate(() => window.__store.getState().queue.map(song => song.key)), ['search-a', 'search-c'])
  })

  await check('歌单独立于搜索页，切换时保留搜索结果',async()=>{
    await click('[data-view=shelf]')
    await waitFor(()=>document.querySelector('.playlist-nav button'),'library albums')
    await click('.playlist-nav button')
    await waitFor(()=>document.querySelectorAll('.song-row').length===1,'custom collection')
    await click('.song-identity')
    await waitFor(()=>window.__store.getState().current?.key==='custom-a','personal queue')
    assert.equal(await evaluate(()=>window.__store.getState().results.length),3)
    assert.equal(await evaluate(()=>window.__store.getState().queue.length),1)
  })
  await check('音乐库与播放台使用相同的当前曲目',async()=>{
    await click('[data-view=shelf]')
    await click('[data-view=library]')
    await click('.to-stage')
    await waitFor(()=>document.querySelector('.stage-caption h1')?.innerText.includes('custom-a'),'stage')
    await click('.motion-btn')
  })
  await check('local tracks without online origins display their local lyrics', async () => {
    await evaluate(() => window.__store.getState().setView('library'))
    await waitFor(() => document.querySelector('.song-row .song-identity strong')?.textContent === '离线本地歌', 'local library row')
    await evaluate(() => document.querySelector('.song-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    await waitFor(() => window.__store.getState().current?.key === 'local:offline-song.mp3' && window.__store.getState().playing, 'local track playback')
    await click('.to-stage')
    await waitFor(() => document.querySelector('.lyrics-zone')?.textContent.includes('LOCAL_LYRIC'), 'local lyrics')
    await capture('03-player')
    assert.equal(await evaluate(() => window.__mock.calls.some(call => call.method === 'lyric' && call.key === 'local:offline-song.mp3')), true)
  })

  await check('slower lyrics from a previous track cannot overwrite the current lyrics', async () => {
    await evaluate(() => {
      window.__mock.holdLyrics.add('quick-old')
      void window.__store.getState().play(window.__mock.makeSong('quick-old'))
    })
    await waitFor(() => window.__mock.pendingLyrics.has('quick-old'), 'delayed old lyric request')
    await evaluate(() => { void window.__store.getState().play(window.__mock.makeSong('quick-new')) })
    await waitFor(() => document.querySelector('.lyrics-zone')?.textContent.includes('NEW_LYRIC'), 'new track lyrics')
    await evaluate(() => window.__mock.releaseLyrics('quick-old', '[00:00]STALE_LYRIC'))
    await sleep(120)
    assert.equal(await evaluate(() => document.querySelector('.lyrics-zone')?.textContent.includes('NEW_LYRIC') && !document.querySelector('.lyrics-zone')?.textContent.includes('STALE_LYRIC')), true)
  })

  for(const view of ['stage','library']){
    await check('暂停加载后不会因迟到的地址恢复播放 '+view,async()=>{
      await evaluate(key=>{
        const s=window.__store.getState()
        s.setView(key)
        window.__mock.holdResolve.add(key)
        void s.play(window.__mock.makeSong(key))
      },view)
      await waitFor(()=>window.__store.getState().loading,'loading')
      const n=await evaluate(()=>window.__mock.playCount)
      await click(view==='stage'?'.focusbar .play-master':'.deck .play-master')
      await waitFor(()=>!window.__store.getState().loading,'pause')
      await evaluate(key=>window.__mock.releaseResolve(key),view)
      await sleep(100)
      assert.equal(await evaluate(()=>window.__mock.playCount),n)
    })
  }
  await check('播放进度不重建歌词节点和歌单弹窗',async()=>{
    await evaluate(async()=>{
      const s=window.__store.getState()
      s.setView('stage')
      await s.play(window.__mock.makeSong('steady'))
    })
    await waitFor(()=>document.querySelector('.lrc-line.on'),'active line')
    await evaluate(()=>window.__store.setState({playlistAction:{kind:'create'}}))
    await waitFor(()=>document.querySelector('dialog[open]'),'editor open')
    assert(await evaluate(async()=>{
      const line=document.querySelector('.lrc-line.on'),dialog=document.querySelector('dialog[open]')
      for(let x=1;x<40;x++){window.__audio.currentTime=x;window.__audio.dispatchEvent(new Event('timeupdate'))}
      await new Promise(r=>setTimeout(r,80))
      return document.querySelector('.lrc-line.on')===line && document.querySelector('dialog[open]')===dialog
    }))
    await click('dialog [aria-label="关闭"]')
  })
  await check('收藏列表与播放台同步，重复收藏可取消',async()=>{
    await click('.stage-caption .like-button')
    await click('.collapse')
    await click('[data-view=shelf]')
    await click('[data-view=favorites]')
    await waitFor(()=>document.querySelector('.song-row'),'favorite')
    await click('.song-actions .like-button')
    await waitFor(()=>!document.querySelector('.song-row'),'removed')
  })
  await check('将 80 首检索记录完整保存为歌单',async()=>{
    await evaluate(()=>{
      window.__store.setState({view:'search',searched:true,keyword:'测试',results:Array.from({length:80},(_,i)=>window.__mock.makeSong('copy-'+i))})
    })
    await waitFor(()=>document.querySelectorAll('.song-row').length===80,'80 rows')
    await click('.collection-commands button:nth-child(2)')
    await waitFor(()=>document.querySelector('dialog input'),'name')
    await click('dialog button[type=submit]')
    await waitFor(()=>window.__mock.saved?.count===80,'saved')
  })
  await check('区分播放记录与已加载状态，支持切回自动',async()=>{
    await click('[data-view=sources]')
    await waitFor(()=>document.querySelectorAll('.provider').length>=2,'sources')
    assert(await evaluate(()=>document.body.innerText.includes('本次会话有播放记录') && document.body.innerText.includes('上次起播失败')))
    await click('.provider:nth-child(2)')
    await waitFor(()=>window.__store.getState().pinnedSourceId==='offline','manual')
    await click('.provider')
    await waitFor(()=>!window.__store.getState().pinnedSourceId,'automatic')
  })
  await check('失败保留原曲、点击重试后恢复',async()=>{
    await evaluate(()=>{
      window.__mock.blocked=true
      const state=window.__store.getState()
      state.setView('stage')
      void state.play(window.__mock.makeSong('retry'))
    })
    await waitFor(()=>document.querySelector('.playback-error .mini-btn'),'retry')
    await capture('06-retry')
    await evaluate(()=>{window.__mock.blocked=false})
    await click('.focus-frame .playback-error .mini-btn')
    await waitFor(()=>window.__store.getState().playing && !document.querySelector('.playback-error'),'recovered')
    assert.equal(await evaluate(()=>window.__store.getState().current.key),'retry')
  })
  await check('最小窗口可访问播放器、歌词、队列和侧栏',async()=>{
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:980,height:660,deviceScaleFactor:1,mobile:false},sessionId)
    await sleep(420)
    await capture('05-compact')
    for(const selector of ['.focus-tools','.focus-controls','.titlebar .collapse','.lyrics-zone']){
      const box=await evaluate(s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]},selector)
      assert.ok(box[0]>=0 && box[1]>=0 && box[2]<=981 && box[3]<=661,selector+' '+box.join(','))
    }
    await click('.focusbar .queue-btn')
    await waitFor(()=>document.querySelector('.focus-queue .queue-item'),'queue')
    assert(await evaluate(()=>document.querySelector('.focus-queue').getBoundingClientRect().top>=0))
  })
  await check('五千首队列定位当前曲，仅绘制可见范围',async()=>{
    await evaluate(()=>{
      const items=Array.from({length:5000},(_,i)=>window.__mock.makeSong('large-'+i))
      window.__store.setState({queue:items,queueIdx:2345,current:items[2345],view:'home',fullPlayer:false,queueOpen:true})
    })
    await sleep(700)
    console.log('VIRTUAL '+JSON.stringify(await evaluate(()=>[...document.querySelectorAll('.queue-body')].map(w=>[w.clientHeight,w.scrollHeight,w.scrollTop,w.querySelector('[data-track]')?.dataset.track,w.querySelectorAll('[data-track]').length]))))
    await waitFor(()=>document.querySelector('.queue-body [data-track="2345"]'),'virtual focus')
    const rows=await evaluate(()=>document.querySelectorAll('.queue-entry').length)
    assert(rows>1&&rows<100)
    await click('[data-track="2345"] button[title="下移"]')
    await waitFor(()=>window.__store.getState().queueIdx===2346,'new order')
    assert.equal(await evaluate(()=>window.__store.getState().queue[2346].key),'large-2345')
    return {rows}
  })
  assert.deepEqual(await evaluate(() => window.__mock.unhandled), [], 'All IPC stayed inside explicit offline fixtures')
  console.log(JSON.stringify({ passed: results.length, renderer: 'production out/renderer', realAudioDecoding: false, network: 'renderer requests intercepted; only local server allowed', blockedRequests, results }, null, 2))
} catch (error) {
  console.error(error.stack || error)
  if (runtimeErrors.length) console.error('Renderer errors:', runtimeErrors)
  process.exitCode = 1
} finally {
  if (cdp) {
    await cdp.send('Browser.close').catch(() => {})
    cdp.ws.close()
  }
  if (chrome && !chromeExited) {
    for (let attempt = 0; attempt < 50 && !chromeExited; attempt++) await sleep(100)
    // Only the process spawned above is eligible for termination.
    if (!chromeExited) chrome.kill()
  }
  await new Promise(done => server.close(done))
  // Never recursively remove a computed path without confirming the task's exact temp root.
  assert.equal(dirname(tempBase), resolve(tmpdir()))
  assert.ok(basename(tempBase).startsWith('lisn-ui-regression-'))
  assert.equal(resolve(profile), resolve(tempBase, 'profile'))
  await rm(tempBase, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
