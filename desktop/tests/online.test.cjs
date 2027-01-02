'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {setTimeout:wait}=require('node:timers/promises')
const {Gateway,objectEdge}=require('../dist/app/gateway.cjs')
const {safe,discography,sources,audiusFields,bandAllowed,artwork}=require('../dist/app/sources.cjs')
const {createTransport}=require('../dist/app/controller.js')
const playerCore=require('../dist/app/core.cjs')
const item={title:'Signal',artist:'Test',album:'Testing',platform:'bc',id:'123',duration:186,page:'https://sample.bandcamp.com/track/signal',scope:'public'}
const peer={...item,platform:'au',id:'aaaaaaaa'}
const meta={artist:'Test',trackinfo:[{title:'Signal',duration:186,track_id:123,streaming:1,file:{'mp3-128':'https://sample.bcbits.com/signal'}}]}
const au={id:'example',title:'Signal',user:{name:'Test'},duration:186,is_streamable:true,access:{stream:true}}
function fixture(options={}){
 const issued=[],events=[],played=[]
 const call=async (method,p)=>{
   if(method!=='open')return {}
   const key=p.alternate?'au':'bc'
   issued.push(key)
   if(options.slow&&key==='bc')await wait(45)
   if(options[key])return {error:options[key]}
   return {url:'lisn-stream://current/'+key,track:p.alternate?{...peer,...options.bad}:item}
 }
 const player=createTransport({...playerCore,probeAudio:async url=>{
   const key=url.split('/').at(-1)
   const len=(key==='bc'?options.length:186)??186
   const media={currentTime:0,duration:len,pause(){},async play(){played.push(key)}}
   return {audio:media,seconds:len,close(){}}
 }},call,e=>events.push(e))
 return {player,issued,events,played}
}
test('Bandcamp 限定同一曲号、歌手及公开串流，排除预售与草稿',()=>{
 assert.equal(bandAllowed(item,meta).duration,186)
 for(const value of [{streaming:0},{album_preorder:true},{is_draft:true},{unreleased_track:true},{private:true},
   {track_id:789},{title:'Signal (Live)'},{artist:'Other'},{duration:11},{file:{'mp3-128':'https://untrusted.invalid/track'}}]){
    assert.throws(()=>bandAllowed(item,{...meta,trackinfo:[{...meta.trackinfo[0],...value}]}))
 }
})
test('独立音乐人页只取本站歌曲，禁止同名冒认和站外跳转',()=>{
 const head='data-band="{&quot;id&quot;:11,&quot;name&quot;:&quot;Test&quot;}"'
 const row='<li data-item-id="track-123" data-band-id="11"><a href="/track/signal"><p class="title">Signal</p></a></li>'
 const r=discography(item,head+row+row.replace('123','9').replace('/track/signal','//other.invalid/track/signal')+row.replace('123','8').replace('11','4'))
 assert.equal(r.length,1);assert.equal(r[0].id,'123')
 assert.throws(()=>discography({...item,artist:'Another'},head))
})
test('Audius 屏蔽受限、私人、删除和未明示串流权限的结果',()=>{
 assert.equal(audiusFields(au).id,au.id)
 for(const change of [{id:null},{is_stream_gated:true},{access:{}},{is_unlisted:true},{is_streamable:false},{is_hidden:true},{is_delete:true},{is_premium:true},{stream_conditions:{}},{is_available:false}]){
   assert.equal(audiusFields({...au,...change}),null)
 }
})
test('封面与媒体有独立的白名单，临时链接只接受指定上游发出的单跳转',()=>{
 const target='https://validator.'+'a'.repeat(32)+'.r2.cloudflarestorage.com/stream?X-Amz-Signature=fixture'
 assert.equal(objectEdge('https://creatornode.audius.co/tracks/example',target,'au'),true)
 for(const from of ['https://example.invalid/tracks/1','https://creatornode.audius.co/other',target]){
   assert.equal(objectEdge(from,target,'au'),false)
 }
 assert(!objectEdge('https://creatornode.audius.co/tracks/example',target.split('?')[0],'au'))
 assert(!safe(target,'au'))
 for(const link of ['https://f4.bcbits.com.example.org/img/a12345678_2.jpg','file:///audio','http://api.audius.co/v1','https://name@api.audius.co/v1','https://cdn.bcbits.com:123/file']){
  assert(!safe(link,'au')&&!safe(link,'bc')&&!artwork(link,'bc'))
 }
 assert(artwork('https://f4.bcbits.com/img/a0249310819_2.jpg','bc'))
})
test('一侧接口报错仍可检索，排除重复及无关模糊结果',async()=>{
 const g=new Gateway({})
 g.sources.sv=g.sources.fm=async()=>[]
 g.sources.bc=async()=>[{...item,title:'Test Test',artist:'Tester'},item,{...item,title:'Test Test',artist:'Tester'}]
 g.sources.au=async()=>[{...peer,title:'Unrelated',artist:'Testera Cristian'}]
 const page=await g.search('Test Test Tester')
 assert.equal(page.rows.length,1)
 assert(!Object.hasOwn(page.rows[0],'page'))
 g.sources.au=async()=>{throw Error('offline')}
 assert.deepEqual((await g.search('Tester')).failed,['au'])
})
test('核对不请求音频，不暴露媒体地址，停止立即使票据作废',async()=>{
 let details=0
 const g=new Gateway({fetch:async()=>assert.fail('不应发起媒体请求')})
 const entry=g.issue({...item,duration:0})
 g.sources.detail=async()=>{details++;return {duration:186,source:'https://a.bcbits.com/a?signed=secret'}}
 const checked=await g.check(entry.handle)
 assert.equal(checked.duration,186)
 const opened=await g.open(entry.handle)
 assert.equal(details,1)
 assert(!JSON.stringify([checked,opened]).includes('signed'))
 assert(opened.url.startsWith('lisn-stream://current/'))
 g.stop()
 assert.equal((await g.stream(new Request(opened.url))).status,404)
})
test('短响应、网页以及无效范围不能当成完整音频',async()=>{
 let mime='audio/mpeg',size='185336'
 const g=new Gateway({fetch:async()=>new Response('fixture',{headers:{'content-type':mime,'content-length':size}})})
 const rec=g.issue(item)
 g.sources.detail=async()=>({duration:186,source:'https://host.bcbits.com/media'})
 const addr=(await g.open(rec.handle)).url
 assert.equal((await g.stream(new Request(addr))).status,422)
 size='3000000';mime='text/html'
 assert.equal((await g.stream(new Request(addr))).status,422)
 assert.equal((await g.stream(new Request(addr,{headers:{range:'bytes=1-,20-'}}))).status,416)
})
test('候选重名有歧义就拒绝，未授权条目不尝试跨来源解析',async()=>{
 const p=sources(async()=>Response.json({data:[au,{...au,id:'example2'}]}))
 assert.equal(await p.match(item,'au',new AbortController().signal),null)
 const {player,issued,played}=fixture({bc:'permission'})
 await player.play({...item})
 assert.deepEqual(issued,['bc']);assert.deepEqual(played,[])
 player.stop()
})
test('点击 6 秒或 11 秒错误片段时只让同一录音的备选进入 play',async t=>{
 for(const length of [6,11]){
   const {player,issued,played}=fixture({length})
   t.after(()=>player.stop())
   await player.play({...item})
   await wait(15)
   assert.deepEqual(issued,['bc','au'])
   assert.deepEqual(played,['au'])
 }
})
test('主路失败后拒绝错误歌手，停止在同一首',async()=>{
 const {player,issued,played}=fixture({bc:'unavailable',bad:{artist:'Other'}})
 await player.play({...item})
 assert.equal(player.state,'failed')
 assert.equal(player.lastRefusal,'mismatch')
 assert.deepEqual(issued,['bc','au'])
 assert.deepEqual(played,[])
 player.stop()
})
test('锁定不自动换源，单次指令可改用另一条线路',async t=>{
 const {player,issued,played}=fixture({bc:'unavailable'})
 t.after(()=>player.stop())
 const row={...item}
 await player.play(row,'bc')
 assert.deepEqual(issued,['bc'])
 await player.play(row,'bc',true)
 assert.deepEqual(played,['au'])
 await player.play(row,'bc')
 assert.deepEqual(issued,['bc','au','bc'])
})
test('取消加载、快速换歌和暂停不会被迟到响应覆盖',async t=>{
 const {player,played}=fixture({slow:true})
 t.after(()=>player.stop())
 const pending=player.play({...item})
 await player.toggle()
 await player.play({...item},'au')
 await player.toggle()
 await pending
 assert.equal(player.state,'paused')
 assert.deepEqual(played,['au'])
})
test('换源预检失败时不停止原有媒体',async()=>{
 const g=new Gateway({})
 const rec=g.issue(item)
 g.sources.detail=async()=>({duration:186,source:'https://host.bcbits.com/media'})
 const started=await g.open(rec.handle)
 g.sources.match=async()=>null
 await assert.rejects(g.backup(rec.handle),/mismatch/)
 assert(g.media.has(started.url))
})
