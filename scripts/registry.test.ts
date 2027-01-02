import assert from 'node:assert/strict'
import { after, before, mock, test } from 'node:test'
import { SourceRegistry, QUALITY_CHAIN } from '../electron/main/sources/registry'
import { MAX_OPENS, PLAYBACK_BUDGET_MS, STABLE_SECONDS } from '../shared/playback'
import contract from '../shared/playback-contract.json'
import { buildMusicInfo } from '../electron/main/sources/lx-runner/manager'
import { networkSignal, resourceId, plan } from '../electron/main/sources/playbackResolver'
import { routeKey } from '../shared/playback'
import { RequestCache } from '../electron/main/sources/requestCache'
import type { Song, SourceProvider } from '../electron/main/sources/spi'
import { currentIndex, lyricHasTimeline, parseLrc } from '../shared/lrc'

// These regressions use local fake providers only. Fail closed if a real API slips in.
before(() => { mock.method(globalThis, 'fetch', () => { throw new Error('Network disabled in registry tests') }) })
after(() => { mock.restoreAll() })

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}

function song(name = '晴天', providerId = 'first', songId = '1'): Song {
  return { key: `${name}|周杰伦`, name, artist: '周杰伦', origins: [{ providerId, platform: 'kw', songId }] }
}

function provider(id: string, overrides: Partial<SourceProvider> = {}): SourceProvider {
  return {
    id, name: id, kind: 'custom',
    caps: { platforms: ['kw'], qualities: ['128k'], supportsSearch: true },
    health: { status: 'ok', okCount: 0, failCount: 0 },
    resolveUrl: async () => { throw new Error('URL resolution is outside these tests') },
    ...overrides
  }
}

function registry(...providers: SourceProvider[]): SourceRegistry {
  const result = new SourceRegistry({ entries: [], resolveOrder: [] } as any)
  result.providers = providers
  return result
}

test('跨端协议样本覆盖质量优先级、恢复预算、搜索键与来源去重', async () => {
  assert.equal(contract.budgetMs, PLAYBACK_BUDGET_MS)
  assert.equal(contract.maxOpens, MAX_OPENS)
  assert.equal(contract.stableSeconds, STABLE_SECONDS)
  assert.deepEqual(contract.qualities, QUALITY_CHAIN)
  for (const fixture of contract.cases) {
    const source = provider('x', { search: async () => contract.origins.map(origin => ({...fixture, origins: [origin]})) })
    const result = await registry(source).search('local')
    assert.equal(result.songs.length, 1)
    assert.equal(result.songs[0].key, fixture.key)
    assert.deepEqual(result.songs[0].origins.map(item => item.providerId), contract.mergedProviders)
  }
})

test('同一平台同一 ID 的多个插件保留各自歌曲数据', async () => {
  const a = song('A', 'x')
  const b = song('A', 'y')
  b.origins[0].extra = { mfItem: { id: '1' } }
  const sources = registry(provider('x', {search: async () => [a]}), provider('y', {
    kind: 'musicfree-plugin', search: async () => [b],
    resolveUrl: async o => { assert.equal(o.providerId, 'y'); return 'http://localhost/y' }
  }))
  const merged = (await sources.search('A')).songs[0]
  assert.equal(merged.origins.length, 2)
  assert.equal((await sources.resolveUrl(merged, '128k')).providerId, 'y')
})

test('相同地址由不同来源返回时继续换源，拒绝已失败的内容', async () => {
  const bad = 'http://localhost/bad'
  const sources = registry(provider('x', { resolveUrl: async () => bad }),
    provider('y', { resolveUrl: async () => bad }), provider('z', { resolveUrl: async () => 'http://localhost/good' }))
  const result = await sources.resolveUrl(song(), '128k', {
    resources: [resourceId(bad)], exclude: [routeKey({ providerId: 'x', platform: 'kw', quality: '128k' })]
  })
  assert.equal(result.providerId, 'z')
})

test('首选慢时才并发，胜出后会取消首选源的网络任务', async () => {
  let cancelled = false
  const sources = registry(provider('slow', {resolveUrl: () => new Promise((_, reject) => {
    networkSignal()!.addEventListener('abort', () => { cancelled = true; reject(new Error('cancelled')) })
  })}), provider('fast', {resolveUrl: async () => 'http://localhost/ok'}))
  assert.equal((await sources.resolveUrl(song(), '128k', { hedgeMs: 8 })).providerId, 'fast')
  assert.equal(cancelled, true)
})

test('指定音源失败时不会擅自尝试第二个源', async () => {
  let fallback = 0
  const sources = registry(provider('locked'), provider('another', {resolveUrl: async () => { fallback++; return 'http://localhost/song' }}))
  await assert.rejects(sources.resolveUrl(song(), '128k', { pinnedProviderId: 'locked' }), /锁定/)
  assert.equal(fallback, 0)
})

test('短暂超时优先于已知坏内容，手动锁定仍保留选择', async () => {
  const sources = registry(provider('bad', {resolveUrl: async () => 'http://localhost/invalid'}),
    provider('slow', {resolveUrl: async () => 'http://localhost/valid'}))
  const base = {requestId: 'test', platform: 'kw', quality: '128k', status: 'failed' as const}
  sources.reportPlayback({...base, providerId:'bad', kind:'format'})
  sources.reportPlayback({...base, providerId:'slow', kind:'timeout'})
  assert.equal((await sources.resolveUrl(song(), '128k')).providerId, 'slow')
  assert.equal((await sources.resolveUrl(song(), '128k', {pinnedProviderId:'bad'})).providerId,'bad')
})

test('耗尽总预算的解析即使插件无响应也能退出', async () => {
  const sources = registry(provider('x', {resolveUrl: () => new Promise(() => {})}))
  await assert.rejects(sources.resolveUrl(song(), '128k', { remainingMs: 35 }), /超时/)
})

test('单源冷启动超时可以重试一次，但不得重置总预算', async () => {
  let count = 0
  const sources = registry(provider('cold', {
    resolveUrl: () => ++count === 1 ? new Promise(() => {}) : Promise.resolve('http://localhost/ready')
  }))
  const result = await sources.resolveUrl(song(), '128k', { perAttemptMs: 20, remainingMs: 500 })
  assert.equal(result.providerId, 'cold')
  assert.equal(count, 2)
  count = 0
  sources.providers[0].resolveUrl = () => { count++; return new Promise(() => {}) }
  await assert.rejects(sources.resolveUrl(song(), '128k', { perAttemptMs: 20, remainingMs: 500 }), /超时/)
  assert.equal(count, 2)
})

test('concurrent keywords and pages keep their own results despite reverse completion', async () => {
  const gates = new Map<string, ReturnType<typeof deferred<Song[]>>>()
  const source = provider('first', { search: (keyword, page) => {
    const gate = deferred<Song[]>()
    gates.set(`${keyword}:${page}`, gate)
    return gate.promise
  } })
  const sources = registry(source)
  const first = sources.search('A', 1)
  const recommended = sources.search('B', 1)
  const next = sources.search('A', 2)
  gates.get('A:2')!.resolve([song('A2')])
  gates.get('B:1')!.resolve([song('B1')])
  gates.get('A:1')!.resolve([song('A1')])
  const pages = await Promise.all([first, recommended, next])
  assert.deepEqual(pages.map(p => p.songs.map(s => s.name)), [['A1'], ['B1'], ['A2']])
  assert.deepEqual(pages.map(p => p.page), [1, 1, 2])
})

test('search normalizes real provider songs without changing the provider objects', async () => {
  const original = song('Ｈｅｌｌｏ－世界')
  original.artist = 'Artist feat. Guest'
  const duplicate = song(' hello 世界 ', 'second', '1')  // 同一平台的同一个编号
  duplicate.artist = 'artist/Guest'
  duplicate.album = 'album'
  const result = await registry(
    provider('first', { search: async () => [original] }),
    provider('second', { search: async () => [duplicate] })
  ).search('hello')
  assert.equal(result.songs.length, 1)
  assert.equal(result.songs[0].key, 'hello世界|artist')
  assert.equal(result.songs[0].origins.length, 2)
  assert.equal(result.songs[0].album, 'album')
  assert.equal(original.origins.length, 1)
  assert.equal(original.album, undefined)
})

test('simultaneous cover consumers share one request and retain the successful result', async () => {
  const gate = deferred<string>()
  const entered = deferred<void>()
  let calls = 0
  const sources = registry(provider('first', { getPic: async () => {
    calls++
    entered.resolve()
    return gate.promise
  } }))
  const track = song()
  const first = sources.getPic(track)
  const second = sources.getPic({ ...track })
  await entered.promise
  assert.equal(calls, 1)
  gate.resolve('https://example.invalid/cover.jpg')
  assert.deepEqual(await Promise.all([first, second]), ['https://example.invalid/cover.jpg', 'https://example.invalid/cover.jpg'])
  assert.equal(await sources.getPic(track), 'https://example.invalid/cover.jpg')
  assert.equal(calls, 1)
})

test('simultaneous lyric consumers share one request and accept minute-zero timestamps', async () => {
  const gate = deferred<string>()
  const entered = deferred<void>()
  let calls = 0
  const sources = registry(provider('first', { getLyric: async () => {
    calls++
    entered.resolve()
    return gate.promise
  } }))
  const first = sources.getLyric(song())
  const second = sources.getLyric(song())
  await entered.promise
  assert.equal(calls, 1)
  const lyrics = '[00:01.20]第一行\n[00:05.30]第二行'
  gate.resolve(lyrics)
  assert.deepEqual(await Promise.all([first, second]), [lyrics, lyrics])
  assert.equal(await sources.getLyric(song()), lyrics)
  assert.equal(calls, 1)
})

test('cover and lyric lookup continue to the second compatible source on the same platform', async () => {
  const calls: string[] = []
  const lyrics = '[1.20]第一行\n[5.30]第二行'
  const sources = registry(
    provider('first', {
      getPic: async () => { calls.push('first:pic'); return undefined },
      getLyric: async () => { calls.push('first:lyric'); return '[00:00]暂无歌词' }
    }),
    provider('second', {
      getPic: async () => { calls.push('second:pic'); return 'https://example.invalid/cover' },
      getLyric: async () => { calls.push('second:lyric'); return lyrics }
    })
  )
  assert.equal(await sources.getPic(song()), 'https://example.invalid/cover')
  assert.equal(await sources.getLyric(song()), lyrics)
  assert.deepEqual(calls, ['first:pic', 'second:pic', 'first:lyric', 'second:lyric'])
})

test('parser handles seconds, standard minutes, multiple stamps, sorting and metadata', () => {
  assert.deepEqual(parseLrc('[ti:ignored]\n[01:23.45]标准\n[10.52]秒制\n[00:02.5][00:04.005]重复'), [
    { timeMs: 2500, text: '重复' }, { timeMs: 4005, text: '重复' },
    { timeMs: 10520, text: '秒制' }, { timeMs: 83450, text: '标准' }
  ])
  assert.equal(lyricHasTimeline('[00:01]一\n[00:02]二'), true)
  assert.equal(lyricHasTimeline('[1.2]一\n[5.3]二'), true)
  assert.equal(lyricHasTimeline('[ti:metadata]\n[00:00]暂无歌词'), false)
})

test('binary lyric lookup preserves the 300ms lead and selects the last equal timestamp', () => {
  const lines = [
    { timeMs: 1000, text: 'first' }, { timeMs: 2000, text: 'second' },
    { timeMs: 2000, text: 'translation' }, { timeMs: 3000, text: 'last' }
  ]
  assert.equal(currentIndex([], 10), -1)
  assert.equal(currentIndex(lines, 0.699), -1)
  assert.equal(currentIndex(lines, 0.7), 0)
  assert.equal(currentIndex(lines, 1.699), 0)
  assert.equal(currentIndex(lines, 1.7), 2)
  assert.equal(currentIndex(lines, 1000), 3)
})

test('request cache deduplicates pending work and expires positive values using its clock', async () => {
  let now = 0
  let calls = 0
  const cache = new RequestCache<string>(100, 30, 4, () => now)
  const gate = deferred<string>()
  const load = () => { calls++; return gate.promise }
  const first = cache.get('song', load)
  const second = cache.get('song', load)
  assert.equal(first, second)
  await Promise.resolve()
  assert.equal(calls, 1)
  gate.resolve('cover')
  assert.equal(await first, 'cover')
  now = 99
  assert.equal(await cache.get('song', async () => 'unexpected'), 'cover')
  now = 100
  assert.equal(await cache.get('song', async () => 'updated'), 'updated')
})

test('request cache retries empty metadata after the shorter TTL', async () => {
  let now = 0
  let calls = 0
  const cache = new RequestCache<string | undefined>(100, 30, 4, () => now)
  const load = async () => { calls++; return calls === 1 ? undefined : 'available' }
  assert.equal(await cache.get('song', load), undefined)
  now = 29
  assert.equal(await cache.get('song', load), undefined)
  assert.equal(calls, 1)
  now = 30
  assert.equal(await cache.get('song', load), 'available')
  assert.equal(calls, 2)
})

test('request cache does not cache thrown errors or synchronously thrown loader errors', async () => {
  const cache = new RequestCache<string>()
  let calls = 0
  await assert.rejects(cache.get('song', async () => { calls++; throw new Error('temporary') }), /temporary/)
  await assert.rejects(cache.get('song', () => { calls++; throw new Error('sync') }), /sync/)
  assert.equal(await cache.get('song', async () => { calls++; return 'success' }), 'success')
  assert.equal(calls, 3)
})

test('clear prevents an old completion from repopulating values or deleting a newer pending request', async () => {
  const cache = new RequestCache<string>()
  const oldGate = deferred<string>()
  const newGate = deferred<string>()
  const oldRequest = cache.get('song', () => oldGate.promise)
  await Promise.resolve()
  cache.clear()
  const newRequest = cache.get('song', () => newGate.promise)
  oldGate.resolve('stale')
  assert.equal(await oldRequest, 'stale')
  const sharedNew = cache.get('song', async () => { throw new Error('new request was lost') })
  assert.equal(sharedNew, newRequest)
  newGate.resolve('fresh')
  assert.equal(await newRequest, 'fresh')
  assert.equal(await cache.get('song', async () => 'unexpected'), 'fresh')
})

test('request cache evicts the oldest stored result when the configured bound is exceeded', async () => {
  const cache = new RequestCache<string>(100, 30, 2, () => 0)
  await cache.get('A', async () => 'A1')
  await cache.get('B', async () => 'B1')
  await cache.get('C', async () => 'C1')
  assert.equal(await cache.get('B', async () => 'unexpected'), 'B1')
  assert.equal(await cache.get('A', async () => 'A2'), 'A2')
  assert.equal(await cache.get('C', async () => 'unexpected'), 'C1')
})

test('过期提示淘汰整家候选，备用的同曲来源优先，手动选择仍然生效', async () => {
  const calls: string[] = []
  const source = (id: string) => provider(id, {
    caps: {platforms:['kw'],qualities:['flac','320k','128k'],supportsSearch:false},
    resolveUrl:async () => { calls.push(id);return 'http://localhost/' + id }
  })
  const reg = registry(source('bad'), source('good'))
  const first = await reg.resolveUrl(song(), 'flac', {excludeProviders:['bad']})
  assert.equal(first.providerId, 'good')
  assert.deepEqual(calls,['good'])
  reg.reportPlayback({requestId:'test',providerId:'bad',platform:'kw',quality:'flac',status:'failed',kind:'notice'})
  assert.equal((await reg.resolveUrl(song(), 'flac')).providerId, 'good')
  assert.equal((await reg.resolveUrl(song(), 'flac', {pinnedProviderId:'bad'})).providerId, 'bad')
})

test('LX 消息只携带同一曲目的必要信息，区分平台 mid 与编号', () => {
  const track = {...song('LISN-QA'), album:'Test', durationMs:186000}
  const info = buildMusicInfo({providerId:'mf:xiaoqiu',platform:'tx',songId:'120',
    extra:{mfItem:{id:120,songmid:'TESTMID',strMediaMid:'MEDIA',privateField:'not-forwarded'}}},track)
  assert.equal(info.name,track.name)
  assert.equal(info.singer,track.artist)
  assert.equal(info.albumName,'Test')
  assert.equal(info.songmid,'TESTMID')
  assert.equal(info.meta.qq.songid,'120')
  assert.equal(info.strMediaMid,'MEDIA')
  assert.doesNotMatch(JSON.stringify(info),/not-forwarded/)
  assert.equal(buildMusicInfo({...track.origins[0],platform:'mg',copyrightId:'copyright'},track).copyrightId,'copyright')
})

test('LX 在别的平台声明无损，不意味着本平台支持无损', () => {
  const p = provider('lx:test',{caps:{platforms:['kw','wy'],qualities:['128k','flac'],
    qualityByPlatform:{kw:['128k'],wy:['flac']},supportsSearch:false}})
  assert.deepEqual(plan([p],song(),['flac','128k'],{})[0].map(a=>a.route.quality),['128k'])
})

test('共享上游让位给独立候选，不影响手动选择', () => {
  const candidates = [provider('lx:huibq'), provider('mf:xiaowo'), provider('other')]
  assert.deepEqual(plan(candidates,song(),['128k'],{}).map(g=>g[0].p.id),['lx:huibq','other','mf:xiaowo'])
  assert.equal(plan(candidates,song(),['128k'],{pinnedProviderId:'mf:xiaowo'})[0][0].p.id,'mf:xiaowo')
  assert.equal(plan([provider('lx:lx'),provider('lx:ikun'),provider('lx:sixyin')],song(),['128k'],{}).length,0)
})

test('已核对的 MusicFree 条目优先使用自己的 _src，旧歌单才回查', () => {
  const p = provider('mf:sub-kw', {kind:'musicfree-plugin',caps:{platforms:['kw'],qualities:['128k'],supportsSearch:true,canMatchLegacy:true}})
  const legacy = song('LISN-Test','gd','1')
  assert.equal(plan([p],legacy,['128k'],{})[0][0].origin.providerId,'gd')
  const original = {...legacy.origins[0], providerId:p.id, extra:{mfItem:{id:'1',_src:{native:'QA'}}}}
  const withNative = {...legacy, origins:[...legacy.origins,original]}
  const options=plan([p],withNative,['128k'],{})
  assert.equal(options[0][0].origin,original)
  assert.equal(options[0].length,1)
})

test('备用地址准备不触发第二轮搜索，也不重复尝试已排除的来源', async () => {
  let calls=0
  const gd=provider('gd',{search:async()=>{calls++;return []}})
  await assert.rejects(registry(gd).resolveUrl(song(),'flac',{standby:true,excludeProviders:['gd']}))
  assert.equal(calls,0)
})

import { officialTrack, officialUrl, allowedOfficialPage } from '../shared/official'
import { trackId, matchSong } from '../electron/main/sources/musicfree/subscription'
import { artworkUrls } from '../src/utils/artwork'
import { invalidPlaybackPin } from '../shared/sourcePolicy'
import { noticeResponse } from '../shared/mediaValidation'

test('网易云插件的私有键不能代替平台 ID，老队列也能还原', () => {
  const item = {id:'netease_12345',_src:{netease:{id:'12345'}}}
  const origin = {platform:'wy',providerId:'mf:sub-wy',songId:item.id,extra:{mfItem:item}}
  const track = {...song(),origins:[origin]}
  assert.equal(trackId(item, 'wy'),'12345')
  assert.equal(trackId({id:item.id}, 'wy'),'12345')
  assert.equal(buildMusicInfo(origin,track).songmid,'12345')
  assert.equal(buildMusicInfo(origin,track).songId,'12345')
  assert.equal(officialUrl(officialTrack(track)!), 'https://music.163.com/#/song?id=12345')
  assert.equal(officialTrack({...track,key:'local:testing'}),undefined)
})
test('QQ 跨插件时保留歌曲 MID 和媒体 MID 两种不同的编号', () => {
  const native = {id:'qq_0123ABCxyz',_src:{qq:{mid:'0123ABCxyz',mediaMid:'MIDDLE01'}}}
  const origin = {platform:'tx',providerId:'mf:sub-tx',songId:native.id,extra:{mfItem:native}}
  const track = {...song(),origins:[origin]}
  assert.equal(trackId(native,'tx'),'0123ABCxyz')
  assert.equal(buildMusicInfo(origin,track).strMediaMid,'MIDDLE01')
  assert.equal(officialUrl(officialTrack(track)!), 'https://y.qq.com/n/ryqq/songDetail/0123ABCxyz')
  assert.equal(officialTrack(track,'wy'),undefined)
})
test('官方窗口只接收站点与平台编号，拒绝外链、伪造域名和跨站跳转', () => {
  assert.equal(allowedOfficialPage('wy',officialUrl({site:'wy'})),true)
  assert.equal(allowedOfficialPage('tx',officialUrl({site:'tx'})),true)
  for(const link of ['javascript:void(0)','file:///x','http://music.163.com/','https://music.163.com.bad.invalid',
     'https://music.163.com:8443/','https://foo@music.163.com/','https://y.qq.com/']){
    assert.equal(allowedOfficialPage('wy',link),false)
  }
  for(const id of ['1&other=1','https://example.invalid/','../../..','netease_1','0',''])assert.throws(()=>officialUrl({site:'wy',id}))
  assert.throws(()=>officialUrl({site:'mg' as any,id:'55'}))
})
test('封面候选保留同曲其他平台的图片，去重并拒绝本地路径和 URL 凭证', () => {
  const origin=song().origins[0]
  const list=['https://assets.invalid/1.jpg','//assets.invalid/2.jpg','https://assets.invalid/1.jpg','file:///x','javascript:void(0)','https://a:b@example.invalid/x']
  const s = {...song(),picUrl:list[0],origins:list.map(artwork=>({...origin,extra:{mfItem:{artwork}}}))}
  assert.deepEqual(artworkUrls(s),['https://assets.invalid/1.jpg','https://assets.invalid/2.jpg'])
  assert.deepEqual(artworkUrls({...s,origins:[{...origin,platform:'mg'}]}),[])
})
test('只有检索能力的项不参加自动解析，旧的强制锁定可迁移', () => {
  const lookup=provider('mf:sub-wy',{caps:{platforms:['kw'],qualities:['128k'],metadataOnly:true,supportsSearch:true}})
  const primary=provider('lx:pack-xinglan')
  assert.deepEqual(plan([lookup,primary],song(),['128k'],{}).map(row=>row[0].p.id),['lx:pack-xinglan'])
  assert.equal(plan([lookup],song(),['128k'],{pinnedProviderId:lookup.id}).length,0)
  for(const id of ['lx:pack-feichangdao','lx:changqing','lx:juhe','mf:sub-wy','mf:sub-tx','gd'])assert(invalidPlaybackPin(id))
  for(const id of ['lx:pack-xinglan','lx:custom-my-source','http:my-library'])assert(!invalidPlaybackPin(id))
})
test('即便脚本声明了已排除平台，旧歌单仍保留，同曲仅走其他平台', async () => {
  const origin={providerId:'legacy',platform:'mg',songId:'qa'}
  const p=provider('lx:pack-xinglan',{caps:{platforms:['kw','mg'],qualities:['128k'],supportsSearch:true}})
  const t=song()
  t.origins.unshift(origin)
  assert.deepEqual(plan([p],t,['128k'],{})[0].map(a=>a.route.platform),['kw'])
  assert.equal(t.origins.length,2)
  assert.equal(plan([p],{...t,origins:[origin]},['128k'],{}).length,0)
})
test('无时长歌曲也拦截已定位的非常刀提示响应，保留有标注的六秒真短曲', () => {
  const p={providerId:'lx:pack-feichangdao'}
  assert.equal(noticeResponse(p,'audio/mpeg',101273,'/fixture'),true)
  assert.equal(noticeResponse({...p,expectedMs:6000},'audio/mpeg',101273,'/fixture'),false)
  assert.equal(noticeResponse({providerId:'other'},'audio/mpeg',101273,'/fixture'),false)
})
test('旧曲无时长时只接受同专辑唯一匹配，不接受同名异人或歧义', () => {
  const t={...song('QA','legacy',''),artist:'LISN',album:'QA record'}
  const v={id:'12',title:t.name,artist:t.artist,album:t.album}
  assert.equal(matchSong([v],t.origins[0],t),v)
  assert.equal(matchSong([v,{...v,id:'34'}],t.origins[0],t),undefined)
  assert.equal(matchSong([{...v,album:'Other'}],t.origins[0],t),undefined)
  assert.equal(matchSong([{...v,artist:'Other'}],t.origins[0],t),undefined)
})
test('旧平台的同步歌词获取慢时由另一份匹配记录接替，普通英文 live 不视为现场版', async () => {
  const lines='[00:01]test live state\n[00:05]test line'
  const a=provider('first',{getLyric:()=>new Promise(()=>{})})
  const b=provider('other',{getLyric:async()=>lines})
  const t=Date.now()
  assert.equal(await registry(a,b).getLyric(song()),lines)
  assert(Date.now()-t < 2500)
})

test('显示键相同，平台编号不同又缺少版本信息时保留两条独立结果',async()=>{
  const a=song('TEST','first','1'), b=song(' TEST ','second','2')
  const result=await registry(provider('first',{search:async()=>[a,b]})).search('TEST')
  assert.equal(result.songs.length,2)
  assert.notEqual(result.songs[0].key,result.songs[1].key)
})
test('合并结果检查歌手全名、专辑、时长与同一平台的歧义，保留唯一同版',async()=>{
  const base={...song('Signal'),artist:'LongName QA',album:'Set',durationMs:121000}
  const alt={...base,origins:[{providerId:'other',platform:'wy',songId:'34'}]}
  const hits=async(...arr:Song[])=>(await registry(provider('first',{search:async()=>[base,...arr]})).search('Signal')).songs
  for(const mismatch of [{artist:'LongName XY'},{durationMs:130000},{album:'Set II'}]) {
    const result=await hits({...alt,...mismatch})
    assert.equal(result.length,2)
    assert.notEqual(result[0].key,result[1].key)
  }
  assert.equal((await hits({...alt,durationMs:119500}))[0].origins.length,2)
  const many=await hits(alt,{...alt,origins:[{...alt.origins[0],songId:'35'}]})
  assert.equal(many.length,3)
})
test('星澜只淘汰发生提示音的那个平台，包括此平台的所有音质',async()=>{
  const star=provider('lx:pack-xinglan',{caps:{platforms:['kw','wy'],qualities:['flac','128k'],supportsSearch:false}})
  const t=song();t.origins.push({platform:'wy',songId:'60',providerId:'test'})
  const options={excludeProviders:['lx:pack-xinglan@kw']}
  const groups=plan([star],t,['flac','128k'],options)
  assert.deepEqual(groups.flat().map(it=>it.route.platform),['wy','wy'])
  assert.equal(plan([star],t,['128k'],{excludeProviders:[star.id]}).length,0)
})

test('只有 QQ 编号的旧歌单可由启用的网易云检索补齐，已关掉的插件不会被调用',async()=>{
  const item:Song={...song('Signal','first','012ABC98700000'),artist:'QA',durationMs:40000,
    origins:[{providerId:'qa',platform:'tx',songId:'012ABC98700000'}]}
  const hits:Song={...item,origins:[{providerId:'mf:sub-wy',platform:'wy',songId:'88333123'}]}
  let lookups=0
  const mf=provider('mf:sub-wy',{caps:{metadataOnly:true,supportsSearch:true,qualities:[],platforms:['wy']},
    search:async()=>{lookups++;return [hits]}})
  const star=provider('lx:pack-xinglan',{caps:{platforms:['wy','tx'],qualities:['128k'],supportsSearch:false},
    resolveUrl:async o=>{
      if(o.platform!=='wy')throw Error('empty')
      assert.equal(o.songId,'88333123')
      return 'http://localhost/ok'
    }})
  const reg=registry(star,mf)
  const response=await reg.resolveUrl(item,'128k',{hedgeMs:1})
  assert.equal(response.platform,'wy')
  assert.equal(response.crossPlatform,true)
  assert.equal(item.origins.length,1)
  assert.equal(lookups,1)
  mf.health.status='disabled'
  await assert.rejects(reg.resolveUrl(item,'128k'))
  assert.equal(lookups,1)
})
test('星澜缓存再次给出已识别的提示音时，换同曲另一平台，不再打开错误内容',async()=>{
  const bad='http://localhost/short'
  const star=provider('lx:pack-xinglan',{caps:{platforms:['kw','tx'],qualities:['128k'],supportsSearch:false},
    resolveUrl:async o=>o.platform==='kw'?bad:'http://localhost/valid'})
  const reg=registry(star)
  const item=song('Check')
  item.origins.push({platform:'tx',providerId:'legacy',songId:'012QATEST56789'})
  const first=await reg.resolveUrl(item,'128k',{hedgeMs:1})
  assert.equal(first.url,bad)
  assert.equal(first.hasAlternative,true)
  reg.reportPlayback({requestId:'test',providerId:star.id,platform:'kw',quality:'128k',
    status:'failed',kind:'notice',resourceId:first.resourceId})
  const second=await reg.resolveUrl(item,'128k',{hedgeMs:1})
  assert.equal(second.platform,'tx')
  assert.notEqual(second.url,bad)
})

import { matchingDuration, consistentDuration } from '../electron/main/sources/catalog'
import { implausibleDuration, mediaFormat } from '../shared/mediaValidation'

test('旧记录只采用同专辑、同歌手、同名且无歧义的时长，平台内编号冲突时拒绝猜测',()=>{
  const old:Song={...song('Signal'),album:'QA'}
  const item={...old,origins:[{providerId:'mf:sub-wy',platform:'wy',songId:'123'}],durationMs:179000}
  assert.equal(matchingDuration(old,[item]),179000)
  for(const change of [{album:'Other'},{artist:'other'}, {name:'Signal (Live)'}, {origins:[{...old.origins[0],songId:'new'}]}])
    assert.equal(matchingDuration(old,[{...item,...change}]),undefined)
  assert.equal(matchingDuration(old,[item,{...item,origins:[{...item.origins[0],songId:'456'}]}]),undefined)
  assert.equal(consistentDuration([179100,178744,undefined]),178744)
  assert.equal(consistentDuration([179000,11000]),undefined)
  assert.equal(implausibleDuration(179000,11050),true)
  assert.equal(implausibleDuration(248000,30000),true)
  assert.equal(implausibleDuration(11000,11050),false)
  assert.equal(implausibleDuration(undefined,11050),false)
  assert.equal(implausibleDuration(180000,176000),false)
})

test('酷我异常响应须符合来源、平台、总大小和媒体格式，短曲不能单凭大小或时长丢弃',()=>{
  const route={providerId:'lx:pack-xinglan',platform:'kw',quality:'flac'}
  assert(noticeResponse(route,'audio/mpeg',185336,'/test'))
  assert(!noticeResponse({...route,expectedMs:11000},'audio/mpeg',185336,'/test'))
  assert(!noticeResponse({...route,providerId:'other'},'audio/mpeg',185336,'/test'))
  assert(!noticeResponse({...route,platform:'kg'},'audio/mpeg',185336,'/test'))
  assert(!noticeResponse(route,'audio/flac',185336,'/test'))
  assert(!noticeResponse(route,'audio/mpeg',undefined,'/test'))
  assert(!noticeResponse(route,'audio/mpeg',185337,'/test'))
  assert.equal(mediaFormat('audio/mpeg',Buffer.from('fLaC')),'FLAC')
  assert.equal(mediaFormat('audio/mpeg',Buffer.from('ID3test')),'MP3')
  assert.equal(mediaFormat('application/octet-stream'),undefined)
})

import {cloudMusicLink} from '../electron/main/cloudMusicLink'

test('官方客户端只接收网易云数字编号，协议和命令由主进程固定',async()=>{
  for(const bad of ['0',0,{},'1?s=2','１２３','123\n','1" --flag','https://invalid.test','9'.repeat(20)])
    assert.throws(()=>cloudMusicLink(bad))
  const link=cloudMusicLink('2345678901')
  assert(link.startsWith('orpheus://'))
  assert.deepEqual(JSON.parse(Buffer.from(link.slice('orpheus://'.length),'base64').toString()),
    {type:'song',id:'2345678901',cmd:'play',channel:'webset'})
  const target={...song('Signal'),album:'QA',durationMs:40000}
  const rows=[{...target,origins:[{platform:'wy',providerId:'mf:sub-wy',songId:'12345'}]}]
  const p=provider('mf:sub-wy',{search:async()=>rows,caps:{metadataOnly:true,supportsSearch:true,qualities:[],platforms:['wy']}})
  assert.equal(await registry(p).cloudMusicId(target),'12345')
  assert.equal(await registry(p).cloudMusicId({...target,key:'local:private'}),undefined)
  assert.equal(await registry(p).cloudMusicId({...target,origins:[{providerId:'library:navidrome',platform:'nav',songId:'private'}]}),undefined)
  assert.equal(await registry(p).cloudMusicId({...target,durationMs:95000}),undefined)
  rows.push({...target,origins:[{platform:'wy',providerId:'mf:sub-wy',songId:'67890'}]})
  assert.equal(await registry(p).cloudMusicId(target),undefined)
})

test('自动模式跨曲暂时后移发生短片段的平台，手动选择仍按原平台顺序',async()=>{
  const star=provider('lx:pack-xinglan',{caps:{platforms:['kw','tx'],qualities:['128k'],supportsSearch:false},
    resolveUrl:async o=>'http://localhost/'+o.platform+'/'+o.songId})
  const reg=registry(star)
  reg.reportPlayback({requestId:'t',providerId:star.id,platform:'kw',quality:'128k',status:'failed',kind:'notice'})
  const next=song('Another')
  next.origins.push({platform:'tx',providerId:'other',songId:'other-version-id'})
  assert.equal((await reg.resolveUrl(next,'128k')).platform,'tx')
  assert.equal((await reg.resolveUrl(next,'128k',{pinnedProviderId:star.id})).platform,'kw')
  reg.reportPlayback({requestId:'t2',providerId:star.id,platform:'kw',quality:'128k',status:'playing'})
  assert.equal((await reg.resolveUrl(next,'128k')).platform,'kw')
})

import { scriptWindow, beginSourceRequest } from '../electron/main/sources/playbackResolver'
import { MusicFreeManager } from '../electron/main/sources/musicfree/manager'
import { MusicFreeHost } from '../electron/main/sources/musicfree/host'
import { reviewedPlugins, publisherStream } from '../electron/main/sources/musicfree/subscription'

test('星澜在总时限内给首批候选留时间，并区分本机取消和 HTTP 408',async()=>{
  assert.equal(scriptWindow(6400,10000),4200)
  assert.equal(scriptWindow(6400,1000),1000)
  assert.equal(scriptWindow(2100,10000),2100)
  const events:any[]=[]
  const star=provider('lx:pack-xinglan',{resolveUrl:async()=>{
    const requests=[1,2,3].map(()=>beginSourceRequest(10000,'https://fixture.invalid/request?private=hidden'))
    requests[0].report(0,'timeout')
    requests[1].report(408)
    requests[2].report(200,'http',{data:{surl:'http://127.0.0.1/authorized'}})
    return 'http://127.0.0.1/authorized'
  }})
  const r=await registry(star).resolveUrl(song('QA'),'128k',{onAttempt:e=>events.push(e)})
  assert.equal(r.providerId,star.id)
  assert.deepEqual(events[0].statuses,[408,200])
  assert.equal(events[0].winner,'3@other')
  assert.match(events[0].attempts[0],/timeout/)
  assert(!/fixture|authorized|private|hidden|https?:/.test(JSON.stringify(events)))
})

test('MusicFree 单曲授权仅接受对应平台完整媒体，拒绝试听、跨站、重定向凭据和授权失败',()=>{
  const ok='https://qa.stream.qqmusic.qq.com/test.mp3'
  assert.equal(publisherStream({url:ok},'tx'),ok)
  for(const row of [{url:'http://qa.stream.qqmusic.qq.com/test.mp3'},{url:'https://qqmusic.qq.com.invalid/test.mp3'},
    {url:'https://qa.stream.qqmusic.qq.com/RS02000test.mp3'},{url:'https://test.music.126.net/file.mp3'},
    {freeTrialInfo:{}},{isPreview:true},{canPlay:false},{code:403},{drm:true},{headers:{Cookie:'test'}}])
    assert.equal(publisherStream({url:ok,...row},'tx'),undefined)
  assert.equal(publisherStream({url:ok},'wy'),undefined)
})

test('仅本曲选择只用当前启用插件自己的匹配条目，禁止私人来源，未确认时不调用取流',async()=>{
  const old:Song={key:'same',artist:'QA',name:'Validation',album:'Test',durationMs:40000,
    origins:[{platform:'kw',providerId:'legacy',songId:'98012134'}]}
  const manager=new MusicFreeManager('unused')
  const e={...reviewedPlugins.find(p=>p.platform==='tx')!,enabled:true}
  manager.entries=[e]
  const host=new MusicFreeHost(e)
  host.load(`module.exports={platform:'test',calls:0,
    search:async()=>({data:[{title:'Validation',artist:'QA',album:'Test',duration:40,id:'000QA1234',songmid:'000QA1234',proof:'own'}]}),
    getMediaSource:async function(item){this.calls++;if(item.proof!=='own')throw Error('unverified');return {url:'https://test.stream.qqmusic.qq.com/recording.flac'}}}`)
  manager.hosts.set(e.id,host)
  const reg=new SourceRegistry({entries:[],resolveOrder:[]} as any,manager)
  reg.rebuild()
  const choice={providerId:'mf:sub-tx',platform:'tx'}
  const rows=await reg.choices(old)
  assert.equal(rows.length,1)
  assert.equal(rows[0].kind,'musicfree')
  assert.equal(host.plugin?.calls,0)
  await assert.rejects(reg.resolveUrl(old,'flac'))
  const options={choice,pinnedProviderId:'mf:sub-tx'}
  await assert.rejects(reg.resolveUrl(old,'flac',{choice}))
  await assert.rejects(reg.resolveUrl(old,'flac',{...options,download:true}))
  for(const providerId of ['account:netease','library:navidrome','catalog:audius']){
    const item={...old,origins:[{providerId,platform:providerId==='account:netease'?'wy':'nav',songId:'44'}]}
    assert.equal((await reg.choices(item)).length,0)
    await assert.rejects(reg.resolveUrl(item,'flac',options))
  }
  assert.equal(host.plugin?.calls,0)
  const reply=await reg.resolveUrl(old,'flac',options)
  assert.equal(reply.providerId,choice.providerId)
  assert.equal(host.plugin?.calls,1)
  assert.equal(old.origins.length,1)
  e.enabled=false
  await assert.rejects(reg.resolveUrl(old,'flac',options))
  assert.equal(host.plugin?.calls,1)
  host.dispose()
})

test('MusicFree 读取的二进制在插件环境中是 ArrayBuffer，字节与断点范围一致，HEAD 不取正文',async()=>{
  const seen:string[]=[]
  const saved=globalThis.fetch
  globalThis.fetch=async(req,init)=>{
    const url=new URL(String(req))
    assert.equal(url.origin,'https://fixture.invalid')
    seen.push(init?.method??'')
    if(init?.method==='HEAD')return new Response(null,{status:200,headers:{'Content-Length':'55000000'}})
    assert.equal(new Headers(init?.headers).get('Range'),'bytes=0-4')
    const stream=new ReadableStream<Uint8Array>({start(ctrl){
      ctrl.enqueue(Uint8Array.from([0xff,0xfb,0]))
      ctrl.enqueue(Uint8Array.from([0xfe,1]));ctrl.close()
    }})
    return new Response(stream,{status:206,headers:{'Content-Type':'audio/mpeg','Content-Length':'5','Content-Range':'bytes 0-4/5000'}})
  }
  const host=new MusicFreeHost({id:'qa-musicfree-bytes',name:'qa'})
  try{
    host.load(`const axios=require('axios')
      module.exports={platform:'fixture',search:async()=>({data:[]}),getMediaSource:async()=>{
        const meta=await axios.head('https://fixture.invalid/',{responseType:'arraybuffer'})
        if(meta.data.byteLength!==0 || meta.headers['content-length']!=='55000000')throw Error('HEAD')
        const reply=await axios.get('https://fixture.invalid/',{responseType:'arraybuffer',headers:{Range:'bytes=0-4'}})
        if(reply.status!==206 || !(reply.data instanceof ArrayBuffer) ||
           Array.from(new Uint8Array(reply.data)).join(',')!=='255,251,0,254,1')throw Error('binary body')
        return {url:'https://fixture.invalid/matched'}
      }}`)
    assert.equal(await host.resolveUrl({},'standard'),'https://fixture.invalid/matched')
    assert.deepEqual(seen,['HEAD','GET'])
  }finally{host.dispose();globalThis.fetch=saved}
})

test('MusicFree 拒绝超出预算的二进制响应，不受伪造 Content-Length 影响',async()=>{
  const saved=globalThis.fetch
  const host=new MusicFreeHost({id:'qa-musicfree-limit',name:'qa'})
  try{
    host.load(`const axios=require('axios')
      module.exports={platform:'fixture',search:()=>({data:[]}),getMediaSource:async()=>{
        await axios.get('https://fixture.invalid/oversize',{responseType:'arraybuffer'})
        return {url:'https://fixture.invalid/never'}
      }}`)
    for(const declared of ['9000000','1']){
      globalThis.fetch=async()=>new Response(new Uint8Array(8*1024*1024+1),{headers:{'content-length':declared}})
      await assert.rejects(host.resolveUrl({},'standard'),/二进制响应过大/)
    }
  }finally{host.dispose();globalThis.fetch=saved}
})
