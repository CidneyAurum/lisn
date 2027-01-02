import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {createRequire} from 'node:module'
import {setTimeout as wait} from 'node:timers/promises'
const {Player,exactRows,durationOk,playable,musicFreePort,lxPort,connectedPort}=createRequire(import.meta.url)('../dist/app/core.cjs')
const song={platform:'main',scope:'public',id:'42',title:'Signal',artist:'Experiment',album:'Bench',duration:131}
const item={...song,id:'900',platform:'backup'}
const route=(key,extra={})=>({key,backend:key,enabled:true,authorized:true,allows:url=>url==='fixture:'+key,
  resolve:async()=>({url:'fixture:'+key}),search:async()=>[item],...extra})
function kit(durations={}){
 const log=[],plays=[],closed=[]
 const probe=async url=>{
   if(url==='fixture:broken')throw Error('decode')
   return {audio:{currentTime:0,play:async()=>{plays.push(url)},pause:()=>{}},
     seconds:durations[url]??131,close:()=>closed.push(url)}
 }
 const player=new Player({probe,observe:event=>log.push(event)})
 return {player,log,plays,closed}
}
test('同版必须唯一，翻唱、现场、串音和错误时长不会进入上游模糊匹配',()=>{
 assert.equal(exactRows(song,[item]).length,1)
 for(const changed of [{id:null},{artist:'Other'},{title:'Signal (Live)'},{album:'Different'},{duration:95},{trial:true}])
  assert.equal(exactRows(song,[{...item,...changed}]).length,0)
 assert.equal(exactRows(song,[item,{...item,id:'901'}]).length,0)
 assert.equal(exactRows(song,[item,item]).length,1)
})
test('单个 6 秒与 11 秒正常录音不按时长误判，预期长曲不接受片段',()=>{
 for(const length of [6,11]){assert(durationOk(length,length+.1));assert(!durationOk(181,length))}
 for(const value of [0,NaN,-1,Infinity])assert(!durationOk(21,value))
})
test('不接受试听、权限不足和携带账号凭据的播放响应',()=>{
 for(const row of [{canPlay:false},{isPreview:true},{freeTrialInfo:{}},{drm:true},{code:403},{headers:{cookie:'test'}}])
  assert.equal(playable(row),false)
})
test('账号拒绝时停止，私人曲目不发给插件，也不试其它音质',async t=>{
 const {player,log,plays}=kit();t.after(()=>player.stop())
 let visits=0,queries=0
 const ok=await player.play({...song,scope:'account'},[
  route('main',{resolve:async()=>{visits++;return {code:-460}}}),
  route('backup',{search:async()=>{queries++;return [item]}})
 ])
 assert(!ok);assert.equal(visits,1);assert.equal(queries,0);assert.equal(plays.length,0)
 assert.equal(log.at(-1).reason,'busy')
})
test('主路的坏片段无播放事件，只启动匹配的独立备用录音并保留身份',async t=>{
 const {player,plays,closed}=kit({'fixture:main':11});t.after(()=>player.stop())
 let mirror=0
 const ok=await player.play(song,[route('main'),route('dup',{backend:'main',search:async()=>{mirror++;return[item]}}),route('backup')])
 assert(ok);assert.equal(mirror,0);assert.deepEqual(plays,['fixture:backup'])
 assert.deepEqual(closed,['fixture:main']);assert.equal(player.current,song)
})
test('手动锁定没有永久改动，单次换源只在本次生效',async t=>{
 const {player,plays}=kit({'fixture:main':6});t.after(()=>player.stop());player.pin='main'
 const list=[route('main'),route('backup')]
 assert(!await player.play(song,list))
 assert(await player.play(song,list,{once:true,exclude:['main']}))
 assert(!await player.play(song,list))
 assert.equal(player.pin,'main');assert.deepEqual(plays,['fixture:backup'])
})
test('禁用及缺少许可的来源不调用',async t=>{
 const {player}=kit();t.after(()=>player.stop());let touched=false
 for(const changed of [{enabled:false},{authorized:false}]){
   assert(!await player.play(song,[route('main',{...changed,resolve:async()=>{touched=true}})]))
 }
 assert.equal(touched,false)
})
test('临时失效时仅对公开条目使用同曲备选，权限拒绝不会自动改源',async t=>{
 const {player,plays}=kit();t.after(()=>player.stop())
 for(const code of [-460,403]){
  const ok=await player.play(song,[route('main',{resolve:async()=>({code})}),route('backup')])
  assert.equal(ok,code===-460)
 }
 assert.deepEqual(plays,['fixture:backup'])
})
test('取消后同一个曲号的新请求不会受到旧的在途解析干扰',async t=>{
 const {player,plays}=kit();t.after(()=>player.stop())
 const old=player.play(song,[route('main',{resolve:async()=>{await wait(60);return null}})])
 await wait(4);player.pause()
 assert(await player.play(song,[route('main')]))
 assert(!await old);await wait(85);assert.deepEqual(plays,['fixture:main'])
})
test('使用严格验证过的曲源输入，拒绝恶意内嵌地址',async t=>{
 const {player,plays}=kit();t.after(()=>player.stop())
 assert(!await player.play({...song,url:'fixture:main',source:{standard:{url:'fixture:main'}}},[route('main',{resolve:async()=>null})]))
 assert(!await player.play(song,[route('main',{resolve:async()=>({url:'file:///not-selected'})})]))
 assert.equal(plays.length,0)
})
test('同曲备选排除重复坏地址',async t=>{
 const {player,plays,log}=kit({'fixture:main':11});t.after(()=>player.stop())
 assert(!await player.play(song,[route('main'),route('backup',{resolve:async()=>({url:'fixture:main'}),allows:()=>true})]))
 assert.equal(plays.length,0);assert.equal(log.at(-1).reason,'repeat')
})
test('授权范围只在相应端口使用，不能伪造插件检索记录',async()=>{
 const sig=new AbortController().signal
 const opts={key:'bridge',backend:'self',authorized:true,allows:()=>true}
 let calls=0
 const m=musicFreePort(opts,{callPluginMethod:async()=>{calls++;return {}}},'hash')
 assert.equal((await m.resolve(song,'standard',sig)).canPlay,false)
 const x=lxPort(opts,async()=>{calls++;return {}})
 assert(!await x.resolve(song,'standard',sig))
 const c=connectedPort(opts,{resolve:async()=>{calls++;return {}}})
 assert(!await c.resolve(song,'standard',sig));assert.equal(calls,0)
})
test('缓存的短地址不能让第二首长曲重复探测，也不会封掉真正短曲',async t=>{
 const {player,closed,plays}=kit({'fixture:main':11});t.after(()=>player.stop())
 const list=[route('main')]
 assert(!await player.play(song,list))
 assert(!await player.play({...song,id:'2',duration:250},list))
 assert.equal(closed.length,1)
 assert(await player.play({...song,id:'3',duration:11},list))
 assert.deepEqual(plays,['fixture:main'])
})
test('缺时长时通过原平台曲号与同版信息补齐，未核实前不使用短片段',async t=>{
 const {player,log,plays}=kit({'fixture:main':11});t.after(()=>player.stop())
 const unknown={...song,duration:undefined}
 const main=match=>route('main',{search:async()=>[match]})
 for(const row of [{...song,id:'2'},{...song,artist:'Other'},{...song,platform:'foreign'}]){
   assert(!await player.play(unknown,[main(row)]))
   assert.equal(log.at(-1).reason,'missing')
 }
 assert(await player.play(unknown,[main(song),route('backup')]))
 assert(log.some(e=>e.type==='reference'&&e.expected===131))
 assert.deepEqual(plays,['fixture:backup'])
 assert.equal(unknown.duration,undefined)
})
test('媒体晚报时长变化或过早结束均触发换源，进度连续且不记为完整',async t=>{
 for(const reason of ['ended','durationchange']){
   const {player,log,plays}=kit();t.after(()=>player.stop())
   assert(await player.play(song,[route('main'),route('backup')]))
   const first=player.opened.audio
   first.currentTime=11;first.ontimeupdate()
   if(reason==='durationchange'){first.duration=11;first.ondurationchange()}else first.onended()
   await wait(20)
   assert.equal(player.state,'playing')
   assert.equal(player.opened.audio.currentTime,11)
   assert.deepEqual(plays,['fixture:main','fixture:backup'])
   assert(!log.some(e=>e.type==='ended'))
   player.opened.audio.currentTime=131
   player.opened.audio.onended()
   assert.equal(log.at(-1).complete,false)
 }
})
test('取消换源后迟到的结束事件不会启动下一项，锁定时也不偷换',async t=>{
 const {player,log,plays}=kit();t.after(()=>player.stop())
 player.pin='main'
 assert(await player.play(song,[route('main'),route('backup')]))
 const ended=player.opened.audio.onended;ended();ended()
 assert.equal(player.state,'failed')
 assert.equal(log.at(-1).reason,'length');assert.deepEqual(plays,['fixture:main'])
})
test('插件返回试听限制或账号业务状态时，不将地址交给解码器',async()=>{
 const signal=new AbortController().signal
 const options={key:'test',backend:'test',authorized:true,allows:()=>true}
 const lx=lxPort(options,async()=>({data:{url:'fixture:preview',trial:true}}))
 const record=lx.bind({songmid:1,source:'kw'})
 assert.equal((await lx.resolve(record,'standard',signal)).canPlay,false)
 const mf=musicFreePort(options,{callPluginMethod:async()=>({data:[{...item,drm:true}]})},'id')
 assert.deepEqual(await mf.search(song,signal),[])
 const c=connectedPort(options,{resolve:async()=>({code:-460})})
 assert.equal((await c.resolve(c.bind({key:1},'account'),'standard',signal)).code,-460)
})
