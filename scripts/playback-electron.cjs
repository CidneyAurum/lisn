// Builds are exercised unchanged. Only loopback and generated non-musical tones are used.
const { app, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { once } = require('node:events')
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lisn-audio-'))
const root = path.resolve(process.env.LISN_QA_TONES || path.join(__dirname, '../../qa-local/tones'))
const mp3 = path.join(root, 'LISN - Tone 186.mp3')
const flac = path.join(root, 'LISN - Tone 40.flac')
const short = fs.readFileSync(path.join(root, 'LISN - Tone 6.mp3'))
// A single synthetic 6 s file is also served at the exact size observed for the account warning.
assert.ok(short.length < 101273)
const notice = Buffer.concat([short, Buffer.alloc(101273 - short.length)])
const duration = Math.max(0, Number(process.env.LISN_QA_SECONDS || 0))
const stats = { opens: [], requests: [], advances: [], blockedRemote: 0, resumedRanges: [], interrupted: false }
const summary = m => console.log('[验证] ' + m)
const diagnostic = (event, data = {}) => {
  if (!process.env.LISN_QA_TRACE) return
  fs.appendFileSync(process.env.LISN_QA_TRACE, JSON.stringify({ time: new Date().toISOString(), event, ...data }) + '\n')
}
diagnostic('launch', {pid: process.pid, runtime: process.versions.electron, duration, archive: !!process.env.LISN_QA_ASAR})
process.on('exit', code => diagnostic('process-exit', { code }))
process.on('uncaughtExceptionMonitor', error => diagnostic('uncaught', { type: error.name }))
app.on('before-quit', () => diagnostic('before-quit'))
app.on('will-quit', () => diagnostic('will-quit'))
app.on('quit', (_event, code) => diagnostic('app-exit', { code }))
app.on('child-process-gone', (_event, details) => diagnostic('child-exit',
  { kind: details.type, reason: details.reason, code: details.exitCode }))
if (!fs.existsSync(mp3) || !fs.existsSync(flac)) throw new Error('请先生成 LISN QA 测试音')
delete process.env.ELECTRON_RENDERER_URL
delete process.env.GLASS_DEBUG_SHOT
app.setPath('userData', base)
app.setPath('sessionData', base)
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
const nativeFetch = global.fetch
global.fetch = (url, options) => {
  if (new URL(url).hostname !== '127.0.0.1') {
    stats.blockedRemote++
    return Promise.reject(new Error('offline fixture'))
  }
  return nativeFetch(url, options)
}
const server = http.createServer((req, res) => {
  const route = req.url.split('/')[1]
  if (route === 'lookup') {
    const id = req.url.split('/')[2]
    stats.requests.push(id)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ url: origin + '/' + id }))
    return
  }
  if (route === 'lagging') {
    stats.laggingRequests = (stats.laggingRequests ?? 0) + 1
    const timer = setTimeout(() => {
      if (!res.destroyed) { res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); res.end(notice) }
    }, 6300)
    res.on('close', () => clearTimeout(timer))
    return
  }
  if (route === 'unreadable') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><html>expired</html>')
    return
  }
  const sample = ['lx:qdy', 'warning', 'held'].includes(route) ? notice :
    ['short', 'wrong', 'account-expired.mp3'].includes(route) ? short : null
  const size = sample?.length ?? fs.statSync(mp3).size
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
  const start = range ? Number(range[1]) : 0
  const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start >= size) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); res.end(); return }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': 'audio/mpeg', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
    ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size } : {}), 'ETag': '"fixture-' + route + '"'
  })
  if (sample) {
    const send = () => { if (!res.destroyed) res.end(sample.subarray(start, end + 1)) }
    if (route === 'held') setTimeout(send, 950)
    else send()
    return
  }
  if (route === 'cut' && !stats.interrupted && start === 0 && end >= 16000) {
    stats.interrupted = true
    const piece = fs.createReadStream(mp3, {start:0, end:15999})
    piece.pipe(res, {end:false})
    piece.on('end', () => setTimeout(() => res.destroy(), 70))
    return
  }
  if (route === 'cut') stats.resumedRanges.push(start)
  const input = fs.createReadStream(mp3, { start, end })
  res.on('close', () => input.destroy())
  input.pipe(res)
})
let origin
const deadline = setTimeout(() => finish(2, '测试超时'), (duration + 165) * 1000)
function finish(code, error) {
  clearTimeout(deadline)
  diagnostic('finish', {code, seconds: stats.continuousSeconds, issue: error ? String(error).slice(0, 180) : undefined})
  if (error) {
    console.error(String(error.stack || error))
    const file = path.join(base, 'lisn.log')
    if (fs.existsSync(file)) console.error(fs.readFileSync(file, 'utf8').split('\n').slice(-16).join('\n'))
  }
  server.closeAllConnections()
  server.close()
  console.log('RESULT ' + JSON.stringify({ code, ...stats }))
  app.exit(code)
}
app.on('browser-window-created', (_event, window) => {
  window.on('close', () => diagnostic('window-close'))
  window.webContents.on('render-process-gone', (_event, details) => diagnostic('renderer-exit', details))
  window.show = () => {}
  window.setSkipTaskbar(true)
  window.webContents.setAudioMuted(true)
  window.webContents.setBackgroundThrottling(false)
  window.webContents.once('did-finish-load', () => verify(window).then(() => finish(0), error => finish(1, error)))
})
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((d, done) => {
    const u = new URL(d.url)
    done({ cancel: !['file:', 'data:', 'blob:', 'devtools:', 'about:'].includes(u.protocol) && u.hostname !== '127.0.0.1' })
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  origin = 'http://127.0.0.1:' + server.address().port
  const fixtures = [['unreadable','kw'],['clean','kw'],['interrupted','kg'],['recovered','kg'],['cut','qa-cut'],
    ['lx:qdy','qa-account'], ['replacement','qa-account'], ['wrong','qa-mismatch'], ['second','qa-mismatch'],
    ['warning','qa-no-backup'], ['short','qa-short'], ['held','qa-late'], ['backup-late','qa-late'],
    ['lagging','qa-slow'],['available','qa-slow']]
  const sources = path.join(base, 'sources')
  fs.mkdirSync(sources, { recursive: true })
  const json = (dir, name, data) => fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(data))
  json(base, 'settings', { downloadDir: root, autoCheckUpdates: false, quality: '128k', mode:'manual', pinnedProviderId:'lx:ikun' })
  json(sources, 'lx-config', { resolveOrder: fixtures.map(([id]) => id) })
  json(sources, 'http-templates', { templates: fixtures.map(([id, platform]) => ({
    id, name: '本机测试 · ' + id, enabled: true, platforms: [platform], qualities: platform.startsWith('qa-') ? ['flac','320k','128k'] : ['128k'],
    urlTemplate: origin + '/lookup/' + id + '/{songId}/{quality}'
  })) })
  const archive = process.env.LISN_QA_ASAR
  if (archive && !path.isAbsolute(archive)) throw new Error('请传入测试包中 app.asar 的绝对路径')
  require(archive ? path.join(archive, 'out', 'main', 'index.js') : '../out/main/index.js')
}).catch(e => finish(1, e))

async function verify(win) {
  const run = script => win.webContents.executeJavaScript(script, true)
  const capture = async (name, selector) => {
    if (!process.env.LISN_QA_CAPTURE) return
    await until('!!document.querySelector(' + JSON.stringify(selector) + ')')
    await run('document.fonts.ready.then(()=>true)')
    // Hidden windows may retain an older compositor surface. Discard the first capture.
    win.webContents.invalidate()
    await win.webContents.capturePage()
    await wait(1250)
    win.webContents.invalidate()
    await wait(360)
    const img = await win.webContents.capturePage()
    assert.ok(!img.isEmpty())
    const folder = process.env.LISN_QA_CAPTURE
    fs.mkdirSync(folder, {recursive:true})
    fs.writeFileSync(path.join(folder,name+'.png'), img.toPNG())
  }
  const until = async (condition, ms = 10000) => {
    const end = Date.now() + ms
    do {
      if (await run(condition)) return
      await wait(80)
    } while (Date.now() < end)
    throw new Error('等待失败 ' + condition + ' / ' + JSON.stringify(await state()))
  }
  const state = () => run('({stage: S().stage, error: S().error, at: A.currentTime, decoded: A.webkitAudioDecodedByteCount, source: S().resolveInfo?.providerId, duration: A.duration, key: S().current?.key?.slice(-12)})')
  const bind = async () => {
    await run('window.S = () => __store.getState(); window.A = __audio; true')
    await run('window.makeQaSong = (key,platform) => ({key,name:"本地解码测试",artist:"LISN",origins:[{providerId:"qa",platform,songId:key}]}); true')
  }
  await bind()
  await until('S().sources?.providers.some(p=>p.id==="recovered") && S().settings')
  assert.equal(await run('S().settings.mode==="auto" && S().pinnedSourceId===null'),true)
  stats.retiredPinCleared = true
  await capture('windows-home', '.hero')
  const measure = async (name, action, minDuration) => {
    const start = Date.now()
    await run(action)
    await until('S().playing && !A.paused && A.currentTime > 0.12 && A.duration >= ' + minDuration)
    const item = await state()
    assert.ok(item.decoded > 0, '未解码音频')
    stats.opens.push({ name, ms: Date.now() - start, ...item })
    summary(name + ' ' + JSON.stringify(stats.opens.at(-1)))
  }
  for (const [name, file, seconds] of [['MP3',mp3,185],['FLAC',flac,39]]) {
    await measure(name, 'S().playLocalFile(' + JSON.stringify(file) + ',"' + name + '","LISN")', seconds)
    await run('A.currentTime=10; true')
    await until('A.currentTime > 10.1')
    await run('S().pause()')
    await wait(220)
    assert.equal(await run('A.paused && !S().playing'), true)
    await run('S().togglePlay()')
    await until('A.currentTime > 10.4 && S().playing')
    if (name === 'MP3' && process.env.LISN_QA_CAPTURE) {
      await run('S().setFullPlayer(true)')
      await capture('windows-playing', '.record-stack .jacket')
      await run('S().setFullPlayer(false)')
    }
  }
  await measure('错误网页换源', 'S().play(makeQaSong("early","kw"))', 185)
  assert.equal((await state()).source, 'clean')
  assert.ok(stats.requests.includes('unreadable'))
  await run('S().setPinnedSource("unreadable")')
  await run('S().play(makeQaSong("pinned","kw"))')
  assert.equal(await run('S().playbackError'), 'locked')
  await capture('windows-retry', '.playback-error')
  assert.equal(await run('window.glass.getSettings().then(s=>s.mode)'), 'manual')
  await run('S().setPinnedSource(null)')
  assert.equal(await run('window.glass.getSettings().then(s=>s.mode)'), 'auto')
  await run('S().retryPlayback()')
  await until('S().playing && S().resolveInfo?.providerId==="clean"')
  summary('锁定失败及解锁重试通过')
  await run('A.currentTime=22; true')
  await until('A.currentTime>22.25 && !A.seeking')
  await run('S().pause(); S().setQuality("flac")')
  await wait(320)
  assert.equal(await run('A.paused && !S().playing && S().quality==="flac"'), true)
  await run('S().togglePlay()')
  await until('S().playing && A.currentTime>22.5 && S().resolveInfo?.quality==="128k"')
  assert.ok((await state()).at < 30)
  await run('S().pause()')
  const pausedAt = (await state()).at
  const pageLoaded = once(win.webContents,'did-finish-load')
  win.webContents.reload()
  await pageLoaded
  await bind()
  await until('S().settings && S().current?.key==="pinned" && S().queue.length===1')
  assert.equal(await run('A.paused && !S().playing && S().quality==="flac" && S().stage==="idle"'), true)
  await run('S().togglePlay()')
  await until('S().playing && A.currentTime>' + pausedAt)
  stats.coldRestoreDrift = Math.abs((await state()).at - pausedAt)
  assert.ok(stats.coldRestoreDrift < 2)
  summary('暂停换音质、实际音质降级、重载后恢复原队列与位置通过')
  await run('window.qaStarts=[]; A.addEventListener("playing",()=>qaStarts.push({key:S().current?.key, duration:A.duration})); true')
  const payload = (key, platform, ms) => '({...makeQaSong(' + JSON.stringify(key) + ',' + JSON.stringify(platform) + '), durationMs:' + ms + '})'
  const choose = (key, platform, ms) => 'S().play(' + payload(key,platform,ms) + ')'
  const testStart = stats.requests.length
  await measure('过期提示在出声前换源', choose('account','qa-account','undefined'),185)
  assert.equal((await state()).source,'replacement')
  assert.deepEqual(stats.requests.slice(testStart), ['lx:qdy','replacement'])
  assert.equal(await run('qaStarts.length===1 && qaStarts[0].key==="account" && qaStarts[0].duration>185'), true)
  await measure('六秒错配与正常长曲', choose('mismatch','qa-mismatch',186000),185)
  assert.equal((await state()).source,'second')
  assert.equal(await run('qaStarts.length===2 && qaStarts.every(x=>x.duration>185)'),true)
  const only = payload('none','qa-no-backup',186000)
  await run('S().play(' + only + ',[' + only + ',makeQaSong("keep","kw")])')
  await until('S().stage==="failed"')
  assert.equal(await run('S().playbackError==="notice" && A.paused && qaStarts.length===2 && S().queueIdx===0 && S().queue.length===2 && S().current.key==="none"'),true)
  assert.equal(await run('S().recent.every(s=>s.key!=="none")'),true)
  await capture('windows-notice', '.playback-error')
  await measure('六秒真实短曲',choose('real-short','qa-short',6000),5.9)
  assert.ok((await state()).duration < 7)
  await measure('无标注时长的正常短曲', choose('unknown','qa-short','undefined'),5.9)
  assert.equal(await run('qaStarts.length===4'),true)
  await run('void ' + choose('pause-check','qa-late',186000) + '; true')
  await until('S().stage==="buffering" && S().current?.key==="pause-check"')
  await run('S().pause()')
  await wait(1200)
  assert.equal(await run('A.paused && S().stage==="paused" && !S().playing && qaStarts.length===4'),true)
  await run('void ' + choose('cancel-check','qa-late',186000) + '; true')
  await until('S().stage==="buffering" && S().current?.key==="cancel-check"')
  await measure('检查期间改点另一首', choose('chosen','kw',186000),185)
  await wait(1150)
  assert.equal(await run('S().current.key==="chosen" && S().playing && qaStarts.length===5'),true)
  assert.ok(!stats.requests.includes('backup-late'))
  stats.noticeCheck = { profileBytes:notice.length, blockedBeforePlaying:true, exhausted:'notice', keptQueue:true,
    acceptsRealShort:true, acceptsUnknownShort:true, pause:true, superseded:true }
  summary('过期提示与短曲 ' + JSON.stringify(stats.noticeCheck))
  const stalledAt = stats.requests.length
  await measure('首包超时并使用备用地址',choose('standby','qa-slow',186000),185)
  assert.equal((await state()).source,'available')
  assert.equal(stats.laggingRequests,1)
  assert.deepEqual(stats.requests.slice(stalledAt),['lagging','available'])
  assert.match(fs.readFileSync(path.join(base,'lisn.log'),'utf8'),/standby-ready/)
  stats.standby = {requests:stats.laggingRequests,played:'available',ms:stats.opens.at(-1).ms}
  assert.ok(stats.standby.ms < 12000)
  await measure('中途断开 TCP', 'S().play(makeQaSong("disconnect","qa-cut"))', 185)
  await until('A.currentTime > 2.5 && S().playing')
  assert.ok(stats.interrupted && stats.resumedRanges.includes(16000), '断流续传未使用原始字节位置')
  assert.equal((await state()).source, 'cut')
  summary('中断后从 16000 字节处继续播放')
  await measure('断点前播放', 'S().play(makeQaSong("middle","kg"))', 185)
  assert.equal((await state()).source, 'interrupted')
  await run('A.currentTime=145.1; true')
  await until('A.currentTime>145.4 && !A.seeking')
  // 仅注入现场记录的错误事件，原始流和恢复后的流都由真实 Electron 解码。
  await run('Object.defineProperty(A,"error",{configurable:true,value:{code:4,message:"PTS is not defined"}}); A.dispatchEvent(new Event("error")); delete A.error; true')
  await until('S().resolveInfo?.providerId==="recovered" && S().playing && A.currentTime>145.5')
  assert.ok((await state()).at < 150)
  summary('已切换候选，等待越过故障点后持续推进')
  await until('A.currentTime>176.5', 44000)
  assert.equal((await state()).source, 'recovered')
  assert.match(fs.readFileSync(path.join(base, 'lisn.log'), 'utf8'), /recovered position=/)
  summary('恢复后连续播放 30 秒通过')
  const timings = []
  for (let i = 0; i < 20; i++) {
    const before = Date.now()
    await run('S().play(makeQaSong("sample-' + i + '","kw"))')
    await until('S().playing && A.currentTime > 0.12 && A.webkitAudioDecodedByteCount>0')
    assert.equal((await state()).source, 'clean')
    timings.push(Date.now() - before)
  }
  timings.sort((a, b) => a - b)
  stats.localHttp = { count: timings.length, p50: timings[9], p95: timings[18], max: timings[19], samplesMs: timings }
  assert.ok(stats.localHttp.p95 < 5000, '本地 HTTP 的 95% 起播时间未达标')
  summary('本地 HTTP 连续起播 ' + JSON.stringify(stats.localHttp))
  await run('for(let i=0;i<20;i++)void S().play(makeQaSong("quick"+i,"kw"));true')
  await until('S().current.key==="quick19" && S().playing && A.currentTime>0.3')
  assert.equal((await state()).key, 'quick19')
  summary('快速连续切歌 20 次通过')
  if (duration > 0) {
    await run('S().cyclePlayMode(); S().cyclePlayMode(); true')
    assert.equal(await run('A.loop'), true)
    const begin = Date.now()
    let last = await state()
    let samples = 0
    let wraps = 0
    diagnostic('soak-start', { at: last.at, decoded: last.decoded })
    while (Date.now() - begin < duration * 1000) {
      await wait(5000)
      const cur = await state()
      if (cur.at < last.at && last.at > 175 && cur.at < 12) wraps++
      samples++
      diagnostic('sample', { samples, wraps, seconds: Math.floor((Date.now() - begin) / 1000),
        at: cur.at, decoded: cur.decoded, stage: cur.stage, rss: process.memoryUsage().rss })
      assert.equal(cur.stage, 'playing')
      assert.equal(cur.key, 'quick19')
      assert.ok(cur.at > last.at || (last.at > 175 && cur.at < 12), '进度停滞')
      last = cur
      const elapsed = Math.round((Date.now() - begin) / 1000)
      if (elapsed >= (stats.advances.length + 1) * 300) {
        stats.advances.push(elapsed)
        summary('长时播放通过 ' + elapsed + ' s')
      }
    }
    stats.continuousSeconds = Math.floor((Date.now() - begin) / 1000)
    stats.checks = samples
    stats.loops = wraps
  }
  await run('S().pause()')
  if (process.env.LISN_QA_SIGNAL === '1') {
    // 正常播放回归完成后，只对该隔离窗口的本机测试流开启 Web Audio 读取。
    // 不修改播放器或代理的生产配置。采样只返回幅度和主频，输出端保持静音。
    const proxy = new URL(await run('A.src'))
    assert.equal(proxy.hostname, '127.0.0.1')
    session.defaultSession.webRequest.onHeadersReceived((details, done) => {
      if (details.resourceType !== 'media' || new URL(details.url).origin !== proxy.origin) return done({})
      done({ responseHeaders: { ...details.responseHeaders, 'Access-Control-Allow-Origin': ['*'] } })
    })
    await run(`(async () => {
      A.crossOrigin = 'anonymous'
      const context = new AudioContext()
      const analyser = context.createAnalyser()
      analyser.fftSize = 8192
      analyser.smoothingTimeConstant = 0
      const silent = context.createGain()
      silent.gain.value = 0
      context.createMediaElementSource(A).connect(analyser).connect(silent).connect(context.destination)
      await context.resume()
      window.readSignal = () => {
        const samples = new Float32Array(analyser.fftSize)
        analyser.getFloatTimeDomainData(samples)
        const bins = new Float32Array(analyser.frequencyBinCount)
        analyser.getFloatFrequencyData(bins)
        const peak = bins.indexOf(Math.max(...bins))
        return { hz: peak * context.sampleRate / analyser.fftSize,
          rms: Math.sqrt(samples.reduce((n,v) => n + v*v, 0) / samples.length) }
      }
      window.closeProbe = () => context.close()
    })()`)
    stats.signals = []
    for (const [file, expected] of [[mp3, 440], [flac, 660]]) {
      await run('S().playLocalFile(' + JSON.stringify(file) + ',"QA","LISN")')
      await until('S().playing && A.currentTime > 0.45 && readSignal().rms > 0.0002')
      const signal = await run('readSignal()')
      assert.ok(Math.abs(signal.hz - expected) <= 10, JSON.stringify(signal))
      stats.signals.push({ expected, ...signal })
      summary('PCM ' + JSON.stringify(stats.signals.at(-1)))
      await run('S().pause()')
    }
    await run('closeProbe()')
    session.defaultSession.webRequest.onHeadersReceived(null)
  }
}
