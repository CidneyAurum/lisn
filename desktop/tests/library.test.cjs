'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {Vault,portable,rangeMedia,parseSidecar}=require('../dist/app/vault.cjs')
const {displayOptions,findPublicLyrics}=require('../dist/app/lyrics.cjs')
const {Gateway}=require('../dist/app/gateway.cjs')
const {createAccount,trustedAudio,reason}=require('../dist/app/account.cjs')
const {NeteaseAccount,AccountError}=require('../dist/app/services.cjs')
const {createTransport}=require('../dist/app/controller.js')
const row={id:'1234',title:'Signal',artist:'Player',duration:180,album:'Fixture',platform:'bc',page:'https://test.bandcamp.com/track/signal'}
function folder(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lisn-library-test-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 return dir
}
test('文件记录的二次序列化仍然只保留标识',()=>{
 const local={id:'a'.repeat(32),filePath:'sensitive',artist:'Test',platform:'file',title:'Song'}
 assert.deepEqual(portable(portable(local)),{id:local.id,platform:'file'})
 assert.equal(portable({...local,id:'../x'}),undefined)
})
test('只读迁移旧歌单，保留旧文件，恢复新队列、收藏和播放位置',async t=>{
 const root=folder(t)
 const link=path.join(root,'playlists.json')
 const original=JSON.stringify({playlists:[{name:'Previous',songs:[{name:'Test',artist:'Artist',url:'private',origins:[{songId:'11'}]}]}]})
 fs.writeFileSync(link,original)
 const v=new Vault(root),g=new Gateway({},()=>{},v)
 const item=g.issue({...row,page:row.page+'?access=private'})
 assert(!JSON.stringify(v.legacy()).includes('private'))
 v.like(row);v.persist({queue:[item.handle],current:item.handle,volume:.32,position:32.25},g)
 const group=v.saveSheet('New',[item.handle],g)
 clearTimeout(v.timer);v.flush()
 const b=new Vault(root)
 const r=await b.resume(g)
 assert.equal(r.liked.length,1);assert.equal(r.position,32.25);assert.equal(r.volume,.32)
 assert.equal(r.current.handle,r.queue[0].handle)
 assert.equal(b.sheets[0].key,group.key);b.removeSheet(group.key)
 assert(!fs.readFileSync(b.stateFile,'utf8').includes('private'))
 assert.equal(fs.readFileSync(link,'utf8'),original)
})
test('只允许已登记的文件，停止后原媒体令牌失效',async t=>{
 const root=folder(t)
 const file=path.join(root,'Signal.wav')
 fs.writeFileSync(file,'synthetic')
 const v=new Vault(root),g=new Gateway({},()=>{},v)
 assert.throws(()=>v.library.resolve(file))
 const item=(await v.add([file]))?.rows[0]
 const ref=g.issue(item)
 assert(!JSON.stringify(ref).includes(root))
 const media=await g.open(ref.handle)
 const res=await g.stream(new Request(media.url,{headers:{range:'bytes=1-3'}}))
 assert.equal(res.status,206);assert.equal(await res.text(),'ynt')
 g.stop()
 assert.equal((await g.stream(new Request(media.url))).status,404)
})
test('音频区间不越界，HEAD 不返回正文',async()=>{
 const wave=Buffer.from('123456')
 const run=(range,method='GET')=>rangeMedia('',wave.length,'audio/wav',new Request('https://fixture.invalid/',{method,headers:{range}}),null,wave)
 assert.equal(run('bytes=6-').status,416)
 assert.equal(run('bytes=-23').status,416)
 assert.equal(await run('bytes=2-99').text(),'3456')
 assert.equal(await run('bytes=1-5','HEAD').text(),'')
})
test('歌词缺译文可显示原文，译文严格以时间配对，字号与偏移限制',()=>{
 const lines=parseSidecar('[00:01.000]First\n[00:02.000]Second','[00:01.12]第一行\n[00:12.000]不应匹配')
 assert.equal(lines.length,2)
 assert.equal(lines[0].translation,'第一行')
 assert.equal(lines[1].translation,undefined)
 const opts=displayOptions({size:900,strength:-1,offset:1e7,language:'zh',color:'url(a)'})
 assert.equal(opts.size,84);assert.equal(opts.offset,5000);assert.equal(opts.strength,0)
 assert.equal(opts.language,'zh');assert.equal(opts.color,'#fffbea')
})
test('公开歌词按演出者、曲名和时长唯一匹配，不发送本地或账号条目',async()=>{
 const signal=new AbortController().signal
 let touched=0
 const read=async()=>{touched++;return Response.json([{artistName:'Player',albumName:'Fixture',trackName:'Signal',duration:180,syncedLyrics:'[00:01.0]Test'}])}
 for(const platform of ['file','wy'])assert.deepEqual(await findPublicLyrics(read,{...row,platform},signal),[])
 assert.equal(touched,0)
 assert.equal((await findPublicLyrics(read,row,signal)).length,1)
 assert.deepEqual(await findPublicLyrics(read,{...row,duration:90},signal),[])
})
test('扫码未连接时不调用上游，媒体限定对应域名',async t=>{
 const root=folder(t)
 const acc=await createAccount(new Vault(root),{isAsyncEncryptionAvailable:async()=>false},()=>assert.fail('unexpected call'))
 assert.equal((await acc.info()).connected,false)
 assert(!trustedAudio('https://music.126.net.other.invalid/stream'))
 assert(!trustedAudio('http://music.126.net/stream'))
 assert(trustedAudio('https://test.music.126.net/stream'))
 assert.equal(reason(new AccountError('rejected',-460)),'rejected')
})
test('推荐歌单使用当前账号，拒绝响应不会变成试听或下载',async()=>{
 const calls=[]
 const service=new NeteaseAccount(async name=>{
   calls.push(name)
   if(name==='login_status')return {status:200,body:{code:200,profile:{userId:'1'}}}
   if(name==='recommend_songs')return {status:200,body:{code:200,data:{dailySongs:[{id:3,name:'Signal',dt:180000}]}}}
   return {status:200,body:{code:-460}}
 },{load:()=>({uid:'1',nickname:'QA',cookie:{MUSIC_U:'fixture'},method:'qr'}),save:()=>true,clear:()=>assert.fail('must not clear')})
 const page=await service.daily()
 assert.equal(page.total,1)
 await assert.rejects(service.media(page.songs[0].origins[0],'128k','play'),err=>reason(err)==='rejected')
 assert.deepEqual(calls,['login_status','recommend_songs','song_url_v1'])
})
test('账号受限只查已授权的本机同版，不把账号曲目交给公共网络',async()=>{
 const calls=[],events=[]
 const impl=createTransport({},async(k,opt)=>{
   if(k==='stop')return {}
   calls.push([k,opt.alternate,opt.device])
   return {error:opt.device?'mismatch':'rejected'}
 },e=>events.push(e),true)
 await impl.play({...row,platform:'wy',scope:'account'})
 assert.deepEqual(calls,[['open',false,false],['open',false,true]])
 assert.equal(events.at(-1).reason,'rejected')
})
