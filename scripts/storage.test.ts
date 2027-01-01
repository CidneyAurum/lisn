import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readState, writeState, libraryPath } from '../electron/main/stateFiles'
import { ScriptSlots } from '../electron/main/sources/scriptSlots'
import { MusicFreeManager } from '../electron/main/sources/musicfree/manager'
import { LxSourceManager } from '../electron/main/sources/lx-runner/manager'
import { restoreQueue, saveQueue } from '../src/utils/queueStorage'
import { PlaylistStore } from '../electron/main/playlists'
import { SettingsStore } from '../electron/main/settings'
import { DownloadManager } from '../electron/main/downloader'
import { SourceRegistry } from '../electron/main/sources/registry'
import { setTimeout as wait } from 'node:timers/promises'

function sandbox(t: TestContext) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lisn-regression-'))
  t.after(() => {
    assert.equal(path.dirname(path.resolve(folder)), path.resolve(os.tmpdir()))
    assert.ok(path.basename(folder).startsWith('lisn-regression-'))
    fs.rmSync(folder, { recursive: true, force: true })
  })
  return folder
}

test('歌单保留升级前原件，损坏后能读取并保全上一版本', t => {
  const dir = sandbox(t)
  const file = path.join(dir, 'playlists.json')
  const legacy = JSON.stringify({ playlists: [{ id: 'old', name: '原歌单', createdAt: 0, songs: [] }] })
  fs.writeFileSync(file, legacy)
  const store = new PlaylistStore(file)
  store.create('第二张')
  store.create('第三张')
  assert.equal(fs.readFileSync(file + '.original', 'utf8'), legacy)
  fs.writeFileSync(file, '{broken')
  assert.equal(store.list().length, 2)
  store.rename('old', '已恢复')
  assert.ok(store.list().some(p => p.name === '已恢复'))
  assert.ok(fs.readdirSync(dir).some(name => name.startsWith('playlists.json.damaged-')))
})

test('安卓歌单的插件条目可以在桌面恢复，保存搜索不再丢弃第 51 首之后的歌曲', t => {
  const file = path.join(sandbox(t), 'playlists.json')
  const store = new PlaylistStore(file)
  const metadata = { id: 42, title: '测试' }
  const mobile = { key: 'first', name: '测试', artist: 'LISN',
    origins: [{ providerId: 'mf:dummy', songId: '42', platform: 'kw', extra: { __mfItem: JSON.stringify(metadata) } }] }
  assert.ok(store.importJson(JSON.stringify({ name: '导入', songs: [mobile] })).ok)
  assert.deepEqual(store.list()[0].songs[0].origins[0].extra?.mfItem, metadata)
  store.saveFromSearch('长歌单', '测试', Array.from({length: 91}, (_, i) => ({...mobile, key: String(i)})))
  assert.equal(store.list()[0].songs.length, 91)
})

test('损坏的设置不会被启动过程覆盖，更新后可回读', t => {
  const file = path.join(sandbox(t), 'settings.json')
  fs.writeFileSync(file, '{broken')
  const store = new SettingsStore(file, 'library')
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken')
  store.patch({ quality: 'flac' })
  assert.equal(new SettingsStore(file, '').get().quality, 'flac')
  assert.throws(() => writeState(file, { playlists: {} }, 'playlists'))
  assert.ok(readState(file))
})

test('本地文件仅能由选定的媒体库签发', t => {
  const dir = sandbox(t)
  const library = path.join(dir, 'library')
  fs.mkdirSync(library)
  const valid = path.join(library, 'artist - demo.mp3')
  const external = path.join(dir, 'outside.mp3')
  fs.writeFileSync(valid, 'test')
  fs.writeFileSync(external, 'outside')
  assert.equal(libraryPath(library, valid), fs.realpathSync(valid))
  assert.throws(() => libraryPath(library, external))
})

test('长队列在配额不足时仍保留当前曲，兼容历史越界下标', () => {
  const queue = Array.from({length: 620}, (_, n) => ({ key: String(n), name: '测试', artist: 'LISN', origins: [] }))
  const current = queue[601]
  let raw = JSON.stringify({ current, queue: queue.slice(0, 300), queueIdx: 601 })
  const store = { getItem: () => raw, setItem: (_k: string, value: string) => {
    if (JSON.parse(value).queue.length > 20) throw new Error('quota')
    raw = value
  } }
  const old = restoreQueue(store)
  assert.equal(old.queue[old.queueIdx].key, '601')
  saveQueue(store, { current, queue, queueIdx: 601 })
  const restored = restoreQueue(store)
  assert.equal(restored.queue.length, 20)
  assert.equal(restored.queue[restored.queueIdx].key, '601')
})

test('升级校验失败不改旧脚本或运行实例，回退先验证再生效', async t => {
  const dir = sandbox(t)
  let disposed = 0
  const slots = new ScriptSlots<{text:string; dispose():void}>(dir)
  const check = async (text: string) => {
    if (text === 'broken') throw new Error('invalid')
    return { text, dispose() { disposed++ } }
  }
  const pathFor = path.join(dir, 'scripts', 'demo.js')
  await slots.install('demo', 'load', async () => 'v1', check)
  await assert.rejects(slots.install('demo', 'upgrade', async () => 'broken', check))
  assert.equal(slots.active.get('demo')?.text, 'v1')
  assert.equal(fs.readFileSync(pathFor, 'utf8'), 'v1')
  assert.equal(disposed, 0)
  await slots.install('demo', 'upgrade', async () => 'v2', check)
  assert.equal(disposed, 1)
  await slots.install('demo', 'rollback', async () => { throw new Error('network is forbidden') }, check)
  assert.equal(slots.active.get('demo')?.text, 'v1')
  assert.equal(fs.readFileSync(pathFor, 'utf8'), 'v1')
  assert.equal(disposed, 2)
  fs.writeFileSync(pathFor, 'broken')
  const restarted = new ScriptSlots<{text:string; dispose():void}>(dir)
  await restarted.install('demo', 'load', async () => 'unused', check)
  assert.equal(restarted.active.get('demo')?.text, 'v2')
})

test('禁用中的插件不会被较晚完成的初始化重新打开', async t => {
  const slots = new ScriptSlots(sandbox(t))
  let discarded = false
  const load = slots.install('demo', 'load', async () => 'test', async () => ({dispose() { discarded = true }}))
  slots.disable('demo')
  await assert.rejects(load, /取消/)
  assert.ok(discarded)
  assert.equal(slots.active.size, 0)
})

test('下载期间取消只清理本次临时文件，不改已有媒体、歌词和播放任务', async t => {
  const dir = sandbox(t)
  const library = path.join(dir, 'music')
  fs.mkdirSync(library)
  const name = 'LISN - local'
  fs.writeFileSync(path.join(library, name + '.flac'), 'existing')
  fs.writeFileSync(path.join(library, name + ' (1).lrc'), 'edited')
  const reg = new SourceRegistry({ entries: [] } as any)
  reg.resolveUrl = async () => ({ url: 'http://localhost/test', resourceId: 'fixture', providerId: 'p', platform: 'kw', quality: 'flac' })
  reg.getLyric = async () => 'sidecar'
  const settings = new SettingsStore(path.join(dir, 'settings.json'), library)
  let mode = 'stream'
  t.mock.method(globalThis, 'fetch', async () => {
    if (mode === 'stream') return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(2048)) } }))
    if (mode === 'html') return new Response('invalid', { headers: { 'content-type': 'text/html' } })
    return new Response(new Uint8Array(4096), { headers: { 'content-type': 'audio/flac' } })
  })
  const mgr = new DownloadManager(reg, settings, () => {})
  const song = { name: 'local', artist: 'LISN', origins: [], key: 'local-test' }
  const item = mgr.enqueue(song, 'flac')
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 300; i++) { if (check()) return; await wait(10) }
    assert.fail('等待下载状态超时')
  }
  await until(() => item.received > 0)
  assert.ok(fs.readdirSync(library).some(f => f.endsWith('.part')))
  mgr.cancel(item.id)
  await until(() => item.status === 'cancelled' && !fs.readdirSync(library).some(f => f.endsWith('.part')))
  mode = 'html'
  mgr.retry(item.id)
  await until(() => item.status === 'failed')
  mode = 'complete'
  mgr.retry(item.id)
  await until(() => item.status === 'completed')
  assert.equal(fs.readFileSync(path.join(library, name + '.flac'), 'utf8'), 'existing')
  assert.equal(fs.readFileSync(path.join(library, name + ' (1).lrc'), 'utf8'), 'edited')
  assert.equal(fs.statSync(item.filePath!).size, 4096)
})

test('两类脚本升级、停用、重新启用与回退使用真实宿主，所有请求由桩拦截', async t => {
  const dir = sandbox(t)
  const lx = new LxSourceManager(dir)
  const mf = new MusicFreeManager(dir)
  await lx.init()
  await mf.init()
  let code = ''
  t.mock.method(globalThis, 'fetch', async () => new Response(code, {status: 200}))
  for (const manager of [lx, mf]) {
    const id = 'local-fixture'
    const entry = {id, name:'Local fixture', enabled:true, rawUrl:'https://example.invalid/fixture.js'}
    if (manager === lx) lx.entries.push(entry)
    else mf.entries.push({...entry,platform:'kw',jsdelivrUrl:'https://example.invalid/cache.js',file:'fixture.js',repo:'fixture/fixture',branch:'main'})
    const v = (version: number) => manager === lx
      ? "/* @version " + version + " */\nlx.on('request', async () => 'http://localhost/fixture');lx.send('inited',{sources:{kw:{qualitys:['128k']}}})"
      : "module.exports={platform:'test',version:'" + version + "', search:async()=>({data:[]}),getMediaSource:async()=>({url:'http://localhost/test'})}"
    code = v(1)
    assert.ok((await manager.reload(id)).ok)
    const active = manager.hosts.get(id)
    code = 'throw new Error("invalid plugin candidate cannot start")'
    assert.equal((await manager.upgrade(id)).ok, false)
    assert.equal(active, manager.hosts.get(id))
    code = v(2)
    assert.ok((await manager.upgrade(id)).ok)
    assert.ok((await manager.rollback(id)).ok)
    manager.setEnabled(id, false)
    assert.ok(!manager.hosts.has(id))
    manager.setEnabled(id, true)
    assert.ok((await manager.reload(id)).ok)
    assert.ok(manager.hosts.has(id))
    if (manager === lx) assert.equal(manager.hosts.get(id)?.meta.version, '1')
    else assert.equal(mf.hosts.get(id)?.plugin?.version, '1')
    manager.setEnabled(id, false)
  }
})

test('只解除已下架内置项的旧锁定，保留备份、旧文件和其他偏好', async t => {
  const dir=sandbox(t)
  const config=path.join(dir,'lx-config.json')
  const settings=path.join(dir,'settings.json')
  fs.writeFileSync(settings,JSON.stringify({mode:'manual',pinnedProviderId:'lx:ikun',quality:'flac'}))
  fs.writeFileSync(config,JSON.stringify({entries:[{id:'lx',rawUrl:'https://example.invalid/old',enabled:true},
    {id:'qdy',rawUrl:'https://example.invalid/qdy',enabled:false}],resolveOrder:['lx:ikun','lx:lx','gd']}))
  const store=new SettingsStore(settings,dir)
  assert.equal(store.get().mode,'auto')
  assert.equal(store.retiredPin,'lx:ikun')
  assert.equal(store.get().pinnedProviderId,null)
  assert.equal(store.get().quality,'flac')
  const lx=new LxSourceManager(dir)
  await lx.init()
  assert.equal(lx.entries.some(e=>e.id==='qdy'),false)
  lx.setEnabled('lx',true)
  assert.equal(lx.entries.find(e=>e.id==='lx'),undefined)
  assert.equal(lx.snapshot().some(e=>['lx','ikun','sixyin'].includes(e.id)),false)
  assert.ok(!JSON.parse(fs.readFileSync(config,'utf8')).entries.some((e: {id:string})=>e.id==='lx'))
  assert.deepEqual(lx.resolveOrder,[])
  assert.equal((await lx.reload('lx')).ok,false)
  assert.equal((await lx.addCustom('retired','https://raw.githubusercontent.com/pdone/lx-music-source/main/lx/latest.js')).ok,false)
  const saved=JSON.parse(fs.readFileSync(config+'.original','utf8'))
  assert.equal(saved.entries[0].enabled,true)
  store.patch({mode:'manual',pinnedProviderId:'custom-1'})
  assert.equal(new SettingsStore(settings,dir).get().pinnedProviderId,'custom-1')
})

test('扩展目录默认不执行第三方脚本，订阅与 LX 校验失败均不进入活动列表', async t => {
  const dir=sandbox(t)
  const lx=new LxSourceManager(dir), mf=new MusicFreeManager(dir)
  await lx.init()
  await mf.init()
  assert.deepEqual(mf.entries.map(e=>e.id).sort(),['sub-tx','sub-wy'])
  assert.deepEqual(lx.entries.map(e=>e.id),['pack-xinglan'])
  assert.ok(!lx.snapshot().some(e=>e.id==='lx'||e.id==='ikun'||e.id==='sixyin'))
  assert.ok(!lx.snapshot().some(e=>e.id.startsWith('pack-') && e.enabled))
  assert.ok(!mf.snapshot().some(e=>e.id.startsWith('sub-') && e.enabled))
  t.mock.method(globalThis,'fetch', async()=>new Response('module.exports={platform:"fake",search:()=>[],getMediaSource:()=>null}'))
  for(const [manager,id] of [[lx,'pack-xinglan'],[mf,'sub-tx']] as const) {
    manager.setEnabled(id,true)
    assert.equal((await manager.reload(id)).ok,false)
    assert.ok(!manager.hosts.has(id))
  }
})

test('订阅适配按平台读取主键，不能仅凭同名匹配旧歌单', async () => {
  const {trackId,matchSong}=await import('../electron/main/sources/musicfree/subscription')
  const item={artist:'LISN',title:'QA',id:'42',songmid:'MID',copyrightId:'COPY',hash:'HASH',duration:186,_src:{extra:'saved'}}
  assert.equal(trackId(item,'kg'),'HASH')
  assert.equal(trackId(item,'tx'),'MID')
  assert.equal(trackId(item,'mg'),'COPY')
  const origin={songId:'42',providerId:'gd',platform:'kw'}
  const track={name:'QA',artist:'LISN',key:'test',durationMs:186000,origins:[origin]}
  assert.equal(matchSong([item],origin,track),item)
  assert.equal(matchSong([item],origin,{...track,artist:'其他歌手'}),undefined)
  assert.equal(matchSong([item],origin,{...track,durationMs:60000}),undefined)
  assert.equal(matchSong([item,item],{...origin,songId:'not-in-list'},track),undefined)
})

import { LocalLibrary, siblingText } from '../electron/main/localLibrary'
test('新曲库按位置授权，递归去重，重启保留，移除目录不删文件', async t=>{
  const home=sandbox(t), dir=path.join(home,'test'), child=path.join(dir,'nested')
  fs.mkdirSync(child,{recursive:true})
  const file=path.join(child,'QA - One.wav'), data=path.join(home,'refs.json')
  fs.writeFileSync(file,'signal')
  fs.writeFileSync(path.join(child,'QA - One.lrc'),'[00:00]QA')
  const library=new LocalLibrary(data,()=>path.join(home,'downloads'))
  assert.throws(()=>library.resolve(file))
  library.add([dir],true)
  library.add([file,file],false)
  const reopened=new LocalLibrary(data,()=>path.join(home,'downloads'))
  assert.equal(reopened.resolve(file),fs.realpathSync.native(file))
  const result=await reopened.scan()
  assert.equal(result.files.length,1)
  assert.equal(result.files[0].artist,'QA')
  assert.equal(result.files[0].name,'One')
  assert.equal(await siblingText(file,'.lrc'),'[00:00]QA')
  reopened.forget(result.folders[0])
  assert.equal((await reopened.scan()).files.length,1)
  reopened.forget(result.singles[0])
  assert.throws(()=>reopened.resolve(file))
  assert.equal(fs.readFileSync(file,'utf8'),'signal')
})
test('导入旧歌单路径不能授予本地访问，不跟随跳出目录的链接',async t=>{
  const home=sandbox(t), folder=path.join(home,'library'), privateDir=path.join(home,'other')
  fs.mkdirSync(folder);fs.mkdirSync(privateDir)
  const file=path.join(privateDir,'private.mp3')
  fs.writeFileSync(file,'off')
  const library=new LocalLibrary(path.join(home,'library.json'),()=>folder)
  library.add([folder],true)
  assert.throws(()=>library.resolve(file))
  assert.throws(()=>library.resolve(path.join(folder,'..','other','private.mp3')))
  const link=path.join(folder,'link')
  fs.symlinkSync(privateDir,link,process.platform==='win32'?'junction':'dir')
  assert.throws(()=>library.resolve(path.join(link,'private.mp3')))
  assert.equal((await library.scan()).files.length,0)
})
