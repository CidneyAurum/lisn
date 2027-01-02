import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AccountError, NeteaseAccount, accountSong, grantedAudio, type AccountTransport, type Grant, type GrantStore } from '../electron/main/neteaseAccount'
import { displayLyrics, lyricText, parseSynced, withTranslation } from '../shared/lrc'
import { NETEASE_ID } from '../shared/netease'
import { exactVersion, kuwoItem } from '../electron/main/sources/catalog'
import { SourceRegistry } from '../electron/main/sources/registry'
import { plan, runPlan } from '../electron/main/sources/playbackResolver'
import { buildMusicInfo } from '../electron/main/sources/lx-runner/manager'
import type { Song, SourceProvider } from '../electron/main/sources/spi'

const row={id:12345,name:'Test',ar:[{name:'QA'}],al:{name:'Signals'},dt:40000}
const track=accountSong(row)!
function box(loaded?:Grant){
  let value=loaded
  const store:GrantStore={load:()=>value,save:v=>{value=v;return true},clear:()=>{value=undefined}}
  return store
}
const web:Grant={uid:'42',nickname:'QA',cookie:{},method:'website'}
function ok(data:object) {return {status:200,body:{code:200,...data}}}
const access=()=>ok({data:{account:{id:42},profile:{nickname:'QA',userId:42}}})
const item=(op:string)=>({id:12345,code:200,type:'mp3',br:128000,url:'https://test.music.126.net/'+op+'?test=fixture'})
const fake:AccountTransport=async (name)=>{
  if(name==='login_qr_key') return ok({data:{unikey:'mock-key-001'}})
  if(name==='login_qr_create') return ok({data:{qrimg:'data:image/png;base64,YWJj'}})
  if(name==='login_qr_check') return {...ok({code:803}),cookie:['MUSIC_U=only-in-memory; HttpOnly; Secure','unrelated=ignored']}
  if(name==='login_status') return access()
  if(name==='cloudsearch') return ok({result:{songs:[row]}})
  if(name==='user_playlist') return ok({playlist:[{id:42,name:'QA',trackCount:1}],more:false})
  if(name==='playlist_track_all')return ok({songs:[row]})
  if(name==='song_url_v1')return ok({data:[item('play')]})
  if(name==='song_download_url_v1')return ok({data:item('download')})
  if(name==='lyric')return ok({lrc:{lyric:'[00:00]TEST A\n[00:04]TEST B'},tlyric:{lyric:'[00:00]测试甲\n[00:04]测试乙'}})
  return ok({})
}
test('扫码授权只返回图片与本轮随机编号，歌单和登录结果都不暴露密钥',async()=>{
  const store=box(),account=new NeteaseAccount(fake,store)
  const challenge=await account.begin()
  assert(!JSON.stringify(challenge).includes('mock-key'))
  assert.equal(await account.poll(challenge.id),'connected')
  assert.equal(await account.poll(challenge.id),'expired')
  const lists=await account.playlists(1), page=await account.songs(lists.lists[0].id,1)
  assert.equal(page.songs[0].origins[0].providerId,NETEASE_ID)
  assert(!JSON.stringify([lists,page,account.state()]).includes('only-in-memory'))
  assert.equal(store.load()?.cookie.MUSIC_U,'only-in-memory')
  assert.equal(store.load()?.cookie.unrelated,undefined)
  assert(new NeteaseAccount(fake,store).state().connected)
  await account.logout()
  assert(!account.state().connected && !store.load())
  await assert.rejects(account.songs('1',1),/账号/)
})
test('二维码待扫码、待确认、过期和异常分开处理',async()=>{
  for(const [code,status] of [[801,'waiting'],[802,'confirm'],[800,'expired']] as const){
    const account=new NeteaseAccount(async(n,d,o)=>n==='login_qr_check'?ok({code}):fake(n,d,o),box())
    assert.equal(await account.poll((await account.begin()).id),status)
    assert.equal(account.state().connected,false)
  }
  const empty=new NeteaseAccount(async(n,d,o)=>n==='login_qr_check'?ok({code:803}):fake(n,d,o),box())
  await assert.rejects(empty.poll((await empty.begin()).id),/授权/)
})
test('过时的扫码响应无法覆盖新请求或在取消后写入登录',async()=>{
  let reply!:()=>void
  const pending=new Promise<void>(r=>{reply=r})
  const account=new NeteaseAccount(async(n,d,o)=>{if(n==='login_qr_check')await pending;return fake(n,d,o)},box())
  const first=await account.begin()
  const result=account.poll(first.id)
  account.cancel(first.id); reply()
  assert.equal(await result,'expired')
  assert.equal(account.state().connected,false)
})
test('官网连接必须确认账号，持久状态只记会话模式',async()=>{
  const store=box(), seen:string[]=[]
  const account=new NeteaseAccount(async(n,d,o)=>{
    assert.equal(o.website,true);seen.push(n)
    return fake(n,d,o)
  },store)
  assert.equal((await account.useWebsite()).connected,true)
  assert.deepEqual(store.load()?.cookie,{})
  await account.playlists(1)
  await account.logout()
  assert.deepEqual(seen,['login_status','user_playlist'])
  const anonymous=new NeteaseAccount(async()=>ok({data:{profile:null}}),store)
  await assert.rejects(anonymous.useWebsite(),/扫码/)
  assert(!anonymous.state().connected)
})
test('播放和下载各调对应接口，核验具体曲目、媒体类型、音质及下载权限',async()=>{
  const account=new NeteaseAccount(fake,box(web))
  const sources=new SourceRegistry({entries:[],resolveOrder:[]} as any,undefined,account)
  sources.rebuild()
  const play=await sources.resolveUrl(track,'flac')
  const download=await sources.resolveUrl(track,'320k',{download:true})
  assert.equal(play.quality,'128k')
  assert.equal(new URL(play.url).pathname,'/play')
  assert.equal(new URL(download.url).pathname,'/download')
  assert.equal((await account.search('test',1)).songs[0].durationMs,40000)
  assert.equal(parseSynced((await sources.getLyric(track))!)[0].translation,'测试甲')
  for(const changes of [{code:403},{id:999},{url:null},{canDownload:false},{type:'ncm'},
    {freeTrialInfo:{start:0,end:30000}},{url:'https://music.126.net.invalid/sample'},{url:'file:///x'},{url:'http://127.0.0.1/a'}]){
    assert.throws(()=>grantedAudio({code:200,data:{...item('dl'),...changes}},'12345','download'),AccountError)
  }
})
test('账号过期或试听不能退回未授权音乐源，也不能把播放地址拿来下载',async()=>{
  let leaked=0
  const service=new NeteaseAccount(async name=>name==='login_status'?access():name==='song_url_v1'?ok({data:[{...item('x'),freeTrialInfo:{}}]}):ok({code:301}),box(web))
  const sources=new SourceRegistry({entries:[],resolveOrder:[]} as any,undefined,service)
  sources.providers=[{id:'old',resolveUrl:async()=>{leaked++;return 'https://example.invalid'}} as any]
  await assert.rejects(sources.resolveUrl(track,'128k'),/试听/)
  await assert.rejects(sources.resolveUrl(track,'128k',{download:true}),/授权/)
  assert(!service.state().connected)
  await assert.rejects(sources.resolveUrl(track,'128k'),/授权/)
  assert.equal(leaked,0)
})
test('时间轴允许微小差异，保留缺译行，中外双行不影响点击定位',()=>{
  const raw=withTranslation('[00:01.00]TEST A\n[00:02.50]TEST B\n[00:04]TEST C','[00:01.25]测试甲\n[00:03.90]测试丙\n[00:06]错行')!
  const parsed=parseSynced(raw)
  assert.deepEqual(parsed.map(x=>x.translation),['测试甲',undefined,'测试丙'])
  assert.deepEqual(displayLyrics(parsed,'zh').map(x=>x.text),['测试甲','TEST B','测试丙'])
  assert.deepEqual(displayLyrics(parsed,'original').map(x=>x.text),['TEST A','TEST B','TEST C'])
  assert.equal(displayLyrics(parsed,'both')[2].translation,'测试丙')
  for(const mode of ['zh','both','original'] as const) assert.deepEqual(displayLyrics(parsed,mode).map(x=>x.timeMs),[1000,2500,4000])
  assert.equal(parseSynced('[1.0]测试\n[1.0]TEST')[0].text,'TEST')
  assert.equal(parseSynced('[01:00.10]中文\n[01:00.10]中文').length,1)
  assert.equal(parseSynced('[offset:100]\n[00:01.000]T')[0].timeMs,900)
  assert.equal(lyricText({rawLrc:'[1.0]one',translation:'[1.0]甲'}), '[00:01.000]one\n[00:01.000]甲')
})
test('同名不同歌手、专辑、现场版、时长冲突和多重匹配均不能补入酷我',()=>{
  const hit=kuwoItem({MUSICRID:'MUSIC_88123',NAME:'Test',ARTIST:'QA',DURATION:40,ALBUM:'Signals'})!
  assert.equal(exactVersion(track,[hit],'kw')?.songId,'88123')
  for (const override of [{name:'Test (Live)'},{album:'Other'},{artist:'other'},{durationMs:55000}])assert.equal(exactVersion(track,[{...hit,...override}],'kw'),undefined)
  assert.equal(exactVersion(track,[hit,{...hit,origins:[{...hit.origins[0],songId:'2'}]}],'kw'),undefined)
  assert.equal(buildMusicInfo({...hit.origins[0],songId:'MUSIC_88123'},hit).songmid,'88123')
  const kg={providerId:'a',platform:'kg',songId:'12345',hash:'a'.repeat(32),extra:{mfItem:{SQFileHash:'b'.repeat(32)}}}
  assert.equal(buildMusicInfo(kg,hit,'flac').hash,'b'.repeat(32))
  assert.equal(buildMusicInfo(kg,hit,'128k').hash,kg.hash)
})
test('星澜不同平台独立调度，首个慢请求不会阻止第二个平台起播',async()=>{
  const calls:string[]=[]
  const star:SourceProvider={id:'lx:pack-xinglan',name:'QA',kind:'lx-script',
    caps:{platforms:['wy','tx','kw'],qualities:['flac','128k'],supportsSearch:false},
    health:{status:'ok',okCount:0,failCount:0},resolveUrl:async o=>{
      calls.push(o.platform)
      if (o.platform==='wy')return new Promise(()=>{})
      return 'http://127.0.0.1/qa'
    }}
  const item:Song={...track,origins:['wy','tx'].map(platform=>({platform,providerId:'qa',songId:'123'}))}
  const options={hedgeMs:25,perAttemptMs:1000}
  const groups=plan([star], item,['flac','128k'],options)
  const t=Date.now()
  const response=await runPlan(groups,options,Date.now()+1300)
  assert.equal(response?.platform,'tx')
  assert(Date.now()-t<750)
  assert.deepEqual(calls,['wy','tx'])
})

test('上游拒绝 Promise 或曲目授权失效时注销，原始错误不得进入 UI',async()=>{
  for(const mode of ['reject','row']) {
    const saved=box(web)
    const account = new NeteaseAccount(async name=>{
      if(name==='login_status')return access()
      if(mode==='reject')throw {status:301,body:{code:301,message:'hidden'}}
      return ok({data:[{id:12345,code:301}]})
    },saved)
    await assert.rejects(account.media(track.origins[0],'flac','play'),/连接账号/)
    assert.equal(account.state().connected,false)
    assert.equal(saved.load(),undefined)
  }
})
test('账号曲目不把名称、歌手、编号外发给社区歌词和封面插件',async()=>{
  const service=new NeteaseAccount(async name=>name==='login_status'?access():ok({lrc:{lyric:''}}),box(web))
  let calls=0
  const reg=new SourceRegistry({entries:[],resolveOrder:[]} as any,undefined,service)
  reg.providers=[{id:'test',health:{status:'ok'},caps:{platforms:['wy'],metadataOnly:true},
    getLyric:async()=>{calls++},getPic:async()=>{calls++}} as any,service.provider]
  await reg.getLyric(track)
  await reg.getPic(track)
  assert.equal(calls,0)
  assert.throws(()=>grantedAudio({data:{...item('x'),id:undefined}},'12345','play'),AccountError)
})

import { lyricBlock, visibleGlyphs } from '../shared/lyricLayout'
test('中外文独立排版，按单词折行并保留组合字符，一个时间点只排一个文本块',()=>{
  const measure=(s:string,px:number)=>Array.from(s).length*px*.62
  const line={text:'alpha bravo hotel india tango',translation:'双语测试文本并排显示'}
  const b=lyricBlock(line,170,280,20,measure)
  assert(b.width<=170 && b.height<=280 && b.rowCount>=3)
  assert.equal(b.glyphs.map(x=>x.char).join('').replaceAll(' ',''),'alphabravohotelindiatango')
  assert.equal(b.translation.map(x=>x.text).join(''),line.translation)
  assert(b.translation[0].baseline>b.glyphs.at(-1)!.y+b.size)
  const combined=lyricBlock({text:'e\u0301'},200,180,26,measure)
  assert.equal(combined.glyphs.length,1)
})
test('快句在下句前显示完整，间奏不拉长逐字时间，反向拖动按实际进度还原',()=>{
  assert.equal(visibleGlyphs(86,920,1000),86)
  assert.equal(visibleGlyphs(86,200,1000),21)
  assert.equal(visibleGlyphs(5,401,24000),5)
  assert.equal(visibleGlyphs(5,-1,2200),0)
  assert.equal(visibleGlyphs(0,200),0)
})

test('恢复时核验账号身份，网络中断不删除有效凭据，换号立即断开',async()=>{
  let result='offline', accessCount=0
  const storage=box(web)
  const api=new NeteaseAccount(async n=>{
    assert.equal(n,'login_status');accessCount++
    if(result==='offline')throw new Error('temporary')
    if(result==='changed')return ok({data:{account:{id:77}}})
    return access()
  },storage)
  await assert.rejects(api.verify(),/暂时无法连接/)
  assert(storage.load())
  result='ok'
  const [a,b]=await Promise.all([api.verify(),api.verify()])
  assert(a.connected&&a.verified&&b.connected)
  assert.equal(accessCount,2)
  result='changed'
  await assert.rejects(api.verify(),/账号已变更/)
  assert.equal(api.state().connected,false)
  assert(!storage.load())
})
test('网易云按歌单编号顺序排回分页，缺失条目单独统计，云盘与喜欢可独立读取',async()=>{
  const ids=Array.from({length:54},(_,i)=>i+101)
  let playlistRequests=0
  const api=new NeteaseAccount(async (n,p)=>{
    if(n==='login_status')return access()
    if(n==='playlist_detail'){playlistRequests++;return ok({playlist:{trackIds:ids.map(id=>({id}))}})}
    if(n==='likelist')return ok({ids:[124,136]})
    if(n==='user_cloud')return ok({count:1,data:[{songId:534,songName:'Test upload',artist:'QA'}]})
    if(n==='song_detail')return ok({songs:String(p.ids).split(',').reverse().map(Number).filter(x=>x!==112).map(id=>({...row,id}))})
    throw Error('unexpected')
  },box(web))
  const page=await api.collection('11',1)
  assert.equal(page.total,54)
  assert.equal(page.unavailable,1)
  assert(page.more)
  assert.deepEqual(page.songs.map(s=>s.origins[0].songId),ids.slice(0,50).filter(x=>x!==112).map(String))
  const last=await api.collection('11',2)
  assert.equal(last.songs.length,4);assert(!last.more)
  assert.equal(playlistRequests,1)
  assert.equal((await api.collection('liked',1)).songs.length,2)
  assert.equal((await api.collection('cloud',1)).songs[0].key,'netease:534')
})

test('网易云 HTTP 200 内嵌 -460 或封装为 400 的拒绝均保留账号，也保留原始服务码',async()=>{
  for(const shape of ['returned','rejected','song']){
    const service=new NeteaseAccount(async name=>{
      if(name==='login_status')return access()
      const body={code:-460}
      if(shape==='rejected')throw {status:400,body}
      if(shape==='song')return ok({data:[{id:12345,...body}]})
      return {status:200,body}
    },box(web))
    await assert.rejects(service.media(track.origins[0],'flac','play'),
      e=>e instanceof AccountError && e.serviceCode===-460 && e.reason==='rejected' && e.message.includes('-460'))
    await assert.rejects(service.media(track.origins[0],'flac','download'),/下载请求（-460）/)
    assert.equal(service.state().connected,true)
  }
})

test('公开条目遇到网易云临时拒绝可用明确的独立同版来源，手动锁定和私人歌单受隔离',async()=>{
  const diagnostics:unknown[]=[]
  let accountRequests=0
  let secondary=0
  const service=new NeteaseAccount(async name=>{
    if(name==='login_status')return access()
    accountRequests++
    throw {status:400,body:{code:-460}}
  },box(web))
  const sources=new SourceRegistry({entries:[],resolveOrder:[]} as any,undefined,service)
  const publicSong={...track,key:'public',origins:[{...track.origins[0],providerId:'mf:sub-wy'},
    {platform:'tx',providerId:'metadata',songId:'same-recording'}]}
  sources.providers=[{id:'independent',kind:'custom',name:'test',health:{status:'ok',okCount:0,failCount:0},
    caps:{platforms:['wy','tx'],qualities:['flac'],supportsSearch:false},
    resolveUrl:async origin=>{secondary++;assert.equal(origin.platform,'tx');return 'http://127.0.0.1/ok'}}]
  const route=await sources.resolveUrl(publicSong,'flac',{onAccountIssue:(...info)=>diagnostics.push(info)})
  assert.equal(route.providerId,'independent')
  assert.deepEqual(diagnostics,[['rejected',-460,true]])
  for(const options of [{pinnedProviderId:NETEASE_ID},{download:true},{preferReliable:false}])
    await assert.rejects(sources.resolveUrl(publicSong,'flac',options),/-460/)
  await assert.rejects(sources.resolveUrl(track,'flac'),/-460/)
  assert.equal(secondary,1)
  const prev=accountRequests
  const backup=await sources.resolveUrl(publicSong,'flac',{excludeProviders:[NETEASE_ID],standby:true})
  assert.equal(backup.providerId,'independent')
  assert.equal(accountRequests,prev)
  await assert.rejects(sources.resolveUrl(track,'flac',{excludeProviders:[NETEASE_ID]}),/授权/)
  assert.equal(secondary,2)
})

test('试听、禁止播放、登录失效和下载无权的条目不会改走公开扩展',async()=>{
  for(const reason of ['denied','preview','login']){
    const api=new NeteaseAccount(async name=>{
      if(name==='login_status')return access()
      if(reason==='login')return {status:401,body:{code:401}}
      return ok({data:[{...item('x'),...reason==='preview'?{freeTrialInfo:{}}:{canPlay:false,canDownload:false}}]})
    },box(web))
    const reg=new SourceRegistry({entries:[],resolveOrder:[]} as any,undefined,api)
    let attempts=0
    reg.providers=[{id:'independent',kind:'custom',name:'test',health:{status:'ok',okCount:0,failCount:0},
       caps:{platforms:['tx'],qualities:['flac'],supportsSearch:false},resolveUrl:async()=>{attempts++;return 'http://127.0.0.1/test'}}]
    const song={...track,origins:[{...track.origins[0],providerId:'catalog'}, {providerId:'catalog',platform:'tx',songId:'test'}]}
    await assert.rejects(reg.resolveUrl(song,'flac'),AccountError)
    assert.equal(attempts,0)
  }
})
