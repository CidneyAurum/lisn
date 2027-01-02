'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const {pathToFileURL}=require('node:url')
const {documentGuard}=require('../dist/app/trusted.cjs')
const {parseFma,parseStreet,validateStreet,fmaStream,fmaEdge,plainManifest,sanitizedManifest,traditional,simplified}=require('../dist/app/public.cjs')
const {createTransport}=require('../dist/app/controller.js')
const {portable}=require('../dist/app/vault.cjs')
const {Gateway,apiNames}=require('../dist/app/gateway.cjs')
const core=require('../dist/app/core.cjs')

function sampleGuard(){
 const root=path.resolve('Example User','resources','app.asar')
 const alias=path.resolve('EXAMPL~1','resources','app.asar')
 const real=p=>p===alias?root:p
 const page=p=>pathToFileURL(path.join(p,'index.html')).href
 const frame={url:page(alias)}
 const view={mainFrame:frame,isDestroyed:()=>false}
 const e={senderFrame:frame,sender:view}
 return {view,frame,e,root,page,verify:documentGuard(view,path.join(root,'index.html'),real)}
}
test('主窗口可使用同一物理归档的长路径或 Windows 8.3 短路径',()=>{
 const {e,frame,page,root,verify}=sampleGuard()
 assert(verify(e));frame.url=page(root);assert(verify(e))
 const file=path.resolve(__dirname,'../dist/app/index.html')
 const main={url:pathToFileURL(file).href},live={mainFrame:main,isDestroyed:()=>false}
 assert(documentGuard(live,file)({senderFrame:main,sender:live}))
})
test('不同窗口、嵌套页面、附加参数和其他归档不能请求配置',()=>{
 const {view,e,frame,verify,root,page}=sampleGuard()
 assert(verify(e))
 assert(!verify({...e,sender:{...view}}))
 assert(!verify({...e,senderFrame:{...frame}}))
 for(const address of [page(root)+'?id=a',page(root)+'#section',page(path.resolve('other.asar')),
 'https://example.invalid/index.html','file://not-local/test/index.html',
 page(root).replace('index.html','overlay.html'),'','about:blank']){
   frame.url=address;assert.equal(verify(e),false)
 }
 view.isDestroyed=()=>true;frame.url=page(root);assert(!verify(e))
})
test('配置损坏时读取上一份，并将损坏文件原样保留',t=>{
 const base=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'v2-read-'))
 t.after(()=>fs.rmSync(base,{force:true,recursive:true}))
 fs.mkdirSync(path.join(base,'v2'))
 const file=path.join(base,'v2','listen.json')
 fs.writeFileSync(file,'{bad')
 fs.writeFileSync(file+'.previous',JSON.stringify({mode:'shuffle',volume:.18}))
 const vault=new (require('../dist/app/vault.cjs').Vault)(base)
 assert.equal(vault.invalidPrimary,true)
 assert.equal(vault.state.volume,.18)
 vault.flush()
 const damaged=fs.readdirSync(path.dirname(file)).find(x=>x.startsWith('listen.json.damaged-'))
 assert.equal(fs.readFileSync(path.join(path.dirname(file),damaged),'utf8'),'{bad')
 assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).mode,'shuffle')
})
const detail={id:'24',platform:'sv',duration:92,artist:'Demo',title:'Sample'}
const metadata={type:'song',id:24,public:true,enable:true,name:'Sample',length:92,draft:false,
 is_blocked:false,is_auditioning:false,user:{profile:{nickname:'Demo'}}}
test('街声列表只接收有播放按钮的条目，校验权限与曲目版本',()=>{
 const card='<li class="x work-item item_box"><button class="btn btn-play" data-id="24"></button><h4><a href="/demo/songs/24/">Sample</a></h4><h5><a href="/demo/">Demo</a></h5>'
 assert.equal(parseStreet(card).length,1)
 assert.equal(parseStreet(card.replace('btn-play','btn-play disabled')).length,0)
 assert.equal(parseStreet(card.replace('songs/24','songs/42')).length,0)
 assert.equal(validateStreet(detail,metadata),92)
 for(const w of [{public:false},{is_paid:true},{draft:true},{exclusive:1},{is_auditioning:true},{is_blocked:true},{name:'Sample live'},{length:11},{user:{profile:{nickname:'Cover'}}}]){
   assert.throws(()=>validateStreet(detail,{...metadata,...w}))
 }
})
const server='https://akhls.streetvoice.com/music/fixture/master.m3u8'
const data='#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:5.9,\na.ts?temp=demo\n#EXTINF:5.1,\nb.ts\n#EXT-X-ENDLIST'
test('分段播放地址只留在主进程。总时长异常、加密、外站或直播清单不进入播放器',()=>{
 const parsed=plainManifest(data,server,11)
 assert.equal(parsed.duration,11)
 assert.equal(parsed.parts.length,2)
 const safe=sanitizedManifest(parsed.parts)
 assert(!safe.includes('temp')&&!safe.includes('https:'))
 assert(safe.includes('1.ts'))
 assert.throws(()=>plainManifest(data,server,180))
 for(const bad of [data.replace('b.ts','https://other.invalid/music/b.ts'),data.replace('a.ts','file:///music/a.ts'),
   data.replace('b.ts','#EXT-X-KEY:METHOD=AES-128\nb.ts'),data.replace('#EXT-X-ENDLIST',''),data.replace('b.ts','b.html')]){
    assert.throws(()=>plainManifest(bad,server,11))
 }
})
const page='https://freemusicarchive.org/music/demo/album/song/'
const fm={id:'25',handle:'song',title:'Sample',artistName:'Demo',url:page,playbackUrl:'https://freemusicarchive.org/track/song/stream/'}
test('Free Music Archive 严格核对曲号、曲页与原站媒体，保留时长',()=>{
 const card=d=>"<div data-track-info='"+JSON.stringify(d)+"'><span>03:05</span></div>"
 const r=parseFma(card(fm))
 assert.equal(r[0].duration,185)
 assert.equal(r[0].platform,'fm')
 assert.equal(portable(r[0]).page,page)
 assert.equal(portable(r[0]).stream,undefined)
 for(const bad of [{playbackUrl:page},{url:'https://bad.invalid/music/demo/album/song/'},{handle:'other'}]){
  assert.equal(parseFma(card({...fm,...bad})).length,0)
 }
 assert(fmaStream(fm.playbackUrl));assert(!fmaStream(fm.playbackUrl.replace('/stream/','/download/')))
 assert(fmaEdge('https://files.freemusicarchive.org/storage-freemusicarchive-org/track.mp3'))
 assert(!fmaEdge('https://example.org/storage-freemusicarchive-org/track.mp3'))
})
test('搜索支持简繁，先到的结果可操作，后到的结果不更换已有句柄',async()=>{
 assert.equal(traditional('乐团'),'樂團')
 assert.equal(simplified('搖滾'),'摇滚')
 const gate=new Gateway({})
 const batches=[]
 gate.sources.sv=async()=>[{...detail,title:'樂團'}]
 gate.sources.bc=async()=>[]
 gate.sources.au=async()=>{throw Error('offline')}
 gate.sources.fm=async()=>{await new Promise(r=>setTimeout(r,12));return []}
 const r=await gate.search('乐团','auto',e=>batches.push(e))
 assert.deepEqual(r.failed,['au'])
 assert.equal(r.rows.length,1);assert.equal(r.rows[0].handle,batches[0].rows[0].handle)
})
test('自动模式逐个尝试四种来源，保留原条目，只有一个候选开始播放',async t=>{
 const attempts=[],plays=[]
 const mock={...core,probeAudio:async url=>({audio:{currentTime:0,duration:92,play:async()=>plays.push(url),pause:()=>{}},seconds:92,close:()=>{}})}
 const controller=createTransport(mock,async(k,opt)=>{
   if(k!=='open')return {}
   attempts.push(opt.site)
   return opt.site==='fm'?{url:'fixture:fm',track:{...detail,id:'26',platform:'fm'}}:{error:'unavailable'}
 },()=>{},false,apiNames)
 t.after(()=>controller.stop())
 const track={...detail,platform:'bc',scope:'public'}
 await controller.play(track)
 assert.deepEqual(attempts,['bc','au','sv','fm'])
 assert.deepEqual(plays,['fixture:fm'])
 assert.equal(track.platform,'bc')
})
test('切歌后不能复用旧分段地址',async()=>{
 const gate=new Gateway({})
 const old='lisn-stream://current/old'
 gate.media.set(old,{key:'sv',parts:plainManifest(data,server,11).parts})
 assert((await gate.fragment(old,'manifest')).includes('0.ts'))
 await assert.rejects(gate.fragment(old,12))
 gate.stop()
 await assert.rejects(gate.fragment(old,0),/stale/)
})
