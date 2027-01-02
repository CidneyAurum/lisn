'use strict'
// Hidden integration checks. External media is restricted to two public, non-musical test signals.
const {app,session}=require('electron')
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('node:assert/strict')
const {setTimeout:wait}=require('node:timers/promises')
const mode=process.env.LISN_CASE||'device'
const home=process.env.LISN_TEST_PROFILE||fs.mkdtempSync(path.join(os.tmpdir(),'lisn-check-'))
fs.mkdirSync(home,{recursive:true})
app.setPath('userData',home);app.setPath('sessionData',home)
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const {start}=require(process.env.LISN_APP_ARCHIVE||'../dist/app/main.cjs')
const log=process.env.LS_QA_LOG||path.join(home,mode)
const events=[]
const emit=x=>{events.push(x);console.log(JSON.stringify(x))}
const a=mode==='sv'?{id:'115558',title:'shure sm57 環境音test',artist:'棉被猴',duration:180,query:'shure sm57 環境音test'}:
  mode==='fm'?{id:'239930',title:'Birds and Frog (Field Recording).mp3',artist:'Geoff Keston',duration:111,query:'Birds and Frog'}:
  mode==='bc'?{title:'Wave - Type Sine - 1khz - 0db - Left and Right',artist:'T-Comb',id:'1646208152',query:'1kHz sine wave 0dB'}:
  {title:'Pink Noise Stereo',artist:'Pink Noise',id:'eGp6G',query:'Pink Noise Stereo'}
let stage='boot',win,web,ctx
function tone(seconds,title,hz){
 const sr=24000,n=Math.round(sr*seconds),buf=Buffer.alloc(44+n*2)
 buf.write('RIFF');buf.writeUInt32LE(buf.length-8,4);buf.write('WAVEfmt ',8)
 buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);buf.writeUInt32LE(sr,24)
 buf.writeUInt32LE(sr*2,28);buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34)
 buf.write('data',36);buf.writeUInt32LE(n*2,40)
 for(let i=0;i<n;i++)buf.writeInt16LE(Math.round(950*Math.sin(2*Math.PI*hz*i/sr)),44+i*2)
 const file=path.join(home,'LISN - '+title)
 fs.writeFileSync(file+'.wav',buf,{flag:'wx'})
 return file
}
const run=expr=>web.executeJavaScript(expr,true)
const click=s=>run('document.querySelector('+JSON.stringify(s)+').click();true')
const use=(id,value,type='input')=>run('(()=>{const el=document.getElementById('+JSON.stringify(id)+');el.value='+JSON.stringify(value)+';el.dispatchEvent(new Event("'+type+'"));return true})()')
async function until(fn,limit=12000){
 const t=Date.now()
 while(Date.now()-t<limit){
   if(typeof fn==='string'?await run(fn):await fn())return
   await wait(85)
 }
 throw Error('timeout')
}
async function capture(name,w=win){
 w.webContents.invalidate()
 await w.capturePage()
 await wait(280)
 w.webContents.invalidate()
 await wait(170)
 const pic=await w.capturePage()
 assert(!pic.isEmpty())
 fs.writeFileSync(log+'-'+name+'.png',pic.toPNG())
}
async function layout(){
 const box=await run('(()=>{const b=q=>document.querySelector(q).getBoundingClientRect();return [document.documentElement.scrollWidth<=innerWidth, b("aside").bottom<=b("footer").top+1,b("footer").bottom<=innerHeight,b("main").top>=b("header").bottom-1]})()')
 assert(box.every(Boolean))
}
async function motion(){
 const stageWindow=ctx.overlay.window
 assert(stageWindow&&!stageWindow.isVisible())
 const read=()=>stageWindow.webContents.executeJavaScript('(()=>{const c=document.querySelector("canvas"); const d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;let n=0,x=0,y=0,key=0;for(let i=3;i<d.length;i+=4)if(d[i]>128){const k=(i-3)/4;n++;x+=k%c.width;y+=Math.floor(k/c.width);key=(Math.imul(key,31)+k)|0}return {count:n,key,cx:x/n,cy:y/n}})()')
 await until(async()=>await read().then(o=>o.count>1000).catch(()=>false))
 await wait(1350)
 for(const lang of ['both','zh','original']){
   await use('language',lang)
   await wait(370)
   const samples=[]
   for(let i=0;i<8;i++){
     samples.push(await read())
     await wait(65)
   }
   const distinct=new Set(samples.map(s=>s.key)).size
   emit({phase:'motion',lang,distinct,min:Math.min(...samples.map(x=>x.count))})
   assert(distinct>=5&&samples.every(x=>x.count>700))
   if(lang==='both'||lang==='zh'){
     await capture(lang+'-1',stageWindow)
     await capture(lang+'-2',stageWindow)
   }
 }
 await use('language','both')
 await click('#toggle')
 await until("player.state==='paused'")
 await wait(440)
 const frame1=await read()
 await wait(550)
 assert.equal((await read()).key,frame1.key)
 emit({phase:'freeze',matched:true})
 await use('seek',12.6)
 await wait(420)
 const frame2=await read()
 assert.notEqual(frame1.key,frame2.key)
 assert(frame2.count>500)
 emit({phase:'seek',changed:true})
 await click('#toggle')
 await until("player.state==='playing'&&player.position>13")
 await capture('studio')
 await click('#overlay')
 await until(()=>ctx.overlay.window===null)
}
async function integration(){
 await app.whenReady()
 const config={
  hidden:true,root:home,events:emit,
  allowTest:t=>t.platform==='file'?['device','resume'].includes(mode):['bc','au','fm','sv'].includes(mode)&&t.platform===mode&&t.id===a.id&&t.title===a.title&&t.artist===a.artist&&(!t.duration||t.duration===(a.duration||60)),
  testing:async scope=>{
    ctx=scope
    if(mode==='device'){
      const file=tone(24,'Playback check',300)
      fs.writeFileSync(file+'.lrc','[00:00.00]Desktop lyrics\n[00:10.00]Seek and resume\n[00:21.00]End of test')
      fs.writeFileSync(file+'.zh.lrc','[00:00.00]桌面歌词演出\n[00:10.00]定位与恢复测试\n[00:21.00]测试即将结束')
      const b=tone(6,'Short signal',520),c=tone(11,'Second signal',780)
      await scope.vault.add([file+'.wav',b+'.wav',c+'.wav'],false)
    }
  }}
 win=await start(config)
 web=win.webContents
 assert(!win.isVisible())
 await until('typeof ready!=="undefined"&&ready')
 await run('window.audit=[];const notifyPrev=LisnProof.Player.prototype.notify;LisnProof.Player.prototype.notify=function(type,data){if(type!=="time")audit.push({type,...data});return notifyPrev.call(this,type,data)};true')
 await layout()
 emit({phase:'start',mode})
 if(mode==='device'){
   await capture('home')
   stage='library'
   await click('#file')
   await until("document.querySelectorAll('.song').length===3")
   await capture('library')
   const i=await run('result.rows.findIndex(x=>x.duration===24)')
   assert(i>=0)
   const sel='.song:nth-child('+(i+1)+')'
   await click(sel+' .heart')
   await until("liked.size===1")
   await click(sel+' .trackTitle')
   stage='local play'
   await until("player.state==='playing'&&timed.length===3&&player.position>.2")
   await click('#cover');await click('#overlay')
   await until(()=>!!ctx.overlay.window)
   stage='motion'
   await motion()
   await click('#fold');await click('#file')
   await until("document.querySelectorAll('.song').length===3")
   await click('.song:nth-child('+(i===1?1:2)+') .queueAction')
   await click('#queue')
   await until('queue.length===2')
   await click('#toggle')
   await use('volume',17)
   await use('pick','au','change')
   await wait(600)
   await capture('queue')
   await click('#commands .primary');await use('sheetName','Playback demo')
   await run("document.querySelector('#sheetForm').requestSubmit();true")
   await until("page==='old'&&result?.groups?.length===1")
   await click('.group')
   await until('result?.rows?.length===2')
   emit({phase:'sheet',rows:2})
   emit({phase:'stored',position:await run('currentTime()'),queue:2})
 }else if(mode==='resume'){
   stage='resume'
   const data=await run('({liked:liked.size,count:queue.length,position:pendingPosition,volume:+$("volume").value,pin,state:player.state})')
   emit(data)
   assert(data.liked===1&&data.count===2&&data.position>12&&data.volume===17&&data.pin==='au'&&data.state==='idle')
   await click('#toggle');await until("player.state==='playing'&&player.position>13")
   await click('#queue');await click('#next');await until("player.state==='playing'&&current.title!=='Playback check'")
   await click('#prev');await until("player.state==='playing'&&current.title==='Playback check'")
   await use('seek',23);await until("player.state==='playing'&&current.title!=='Playback check'",8000)
   emit({phase:'resume+queue',ok:true})
   await click('#lyricPanel');await click('#preview');await until(()=>!!ctx.overlay.window)
   await until("document.querySelector('#settings').open");await wait(520);await capture('options')
   await click('#settings [data-close]');await until(()=>!ctx.overlay.window)
   await click('#theme')
   win.setContentSize(900,626);await wait(300);await layout()
   await capture('small')
 }else if(['bc','au','fm','sv'].includes(mode)){
   stage='search'
   await use('pick',mode,'change')
   await wait(210)
   await use('query',a.query)
   await run('document.getElementById("search").requestSubmit();true')
   await until("result?.rows?.length>0",22000)
   const i=await run("result.rows.findIndex(t=>t.id==="+JSON.stringify(a.id)+")")
   assert(i>=0)
   await click('.song:nth-child('+(i+1)+') .queueAction')
   await click('#queue')
   stage='stream'
   const t=Date.now()
   await click('.songMain .trackTitle')
   await until("player.state==='playing'||player.state==='failed'",29000)
   const delay=Date.now()-t
   assert.equal(await run('player.state'),'playing')
   await until('player.position>.6')
   emit({phase:'playing',delay,source:await run('player.origin')})
   if(mode==='au'||mode==='sv'){
     await click('#toggle');await wait(550);assert.equal(await run('player.state'),'paused')
     await click('#toggle')
   }
   await until('player.position>14',23000)
   await capture('play')
   stage='complete'
   const clock=setInterval(()=>{run('player.position').then(pos=>emit({phase:'progress',at:Math.round(pos)})).catch(()=>{})},30000)

   await until("['failed','ended'].includes(player.state)",(a.duration||60)*1000+20000)
   clearInterval(clock)
   const history=await run('audit')
   const final=history.at(-1)
   assert(final.complete&&final.coverage>(a.duration||60)*.95&&final.decoded>0)
   assert.equal(history.filter(x=>x.type==='playing').length,1)
   assert(!history.some(x=>x.type==='seek'))
   emit({phase:'done',final,pause:history.some(e=>e.type==='paused')})
 }else throw Error('mode')
 assert(!win.isVisible())
 win.close();app.exit(0)
}
app.on('window-all-closed',()=>{})
integration().catch(async error=>{
 const info=await run('({state:player.state,count:queue.length,timed:timed.length,audit:window.audit?.slice(-5),status:$("status")?.textContent.slice(0,60)})').catch(()=>null)
 emit({phase:'FAIL',stage,name:error.name,where:error.stack?.match(/window\.cjs:\d+/)?.[0],info})
 if(win&&!win.isDestroyed())await capture('fail').catch(()=>{})
 app.exit(1)
})
setTimeout(()=>app.exit(3),260000)
