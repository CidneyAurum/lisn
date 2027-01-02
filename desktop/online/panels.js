'use strict'
const stage=makeStage($('stage'))
let lyricSettings={},timed=[],lyricSerial=0,requested=false,preview=0,timer=0,activeLine=-2
let lyricNote='选曲后可载入时间轴歌词。'
const demo=[
 {timeMs:0,text:'Sound check',translation:'逐字显示测试'},
 {timeMs:3900,text:'Desktop lyrics',translation:'中文和原文同步震动'}
]
function setTheme(value){
 theme=value
 $('theme').title='配色 · '+({dark:'深色',light:'浅色',system:'跟随系统'})[theme]
 document.documentElement.dataset.theme=value==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):value
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if(theme==='system')setTheme(theme)})
$('theme').onclick=()=>{
 setTheme(theme==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'light':'dark'):theme==='dark'?'light':'system')
 status($('theme').title);save()
}
function updateClock(full=false){
 const data={seconds:preview?(performance.now()-preview)/1000:currentTime(),playing:!!preview||player.state==='playing'}
 if(full){
   data.lines=preview?demo:timed
   data.title=preview?'桌面歌词预览':current?.title||''
   data.artist=preview?'':current?.artist||''
   data.options=lyricSettings
 }
 stage.set(data)
 if(lyricSettings.enabled||preview)ui.frame(data)
 if(!$('studio').hidden){
   const index=Timeline.currentIndex(timed,data.seconds+lyricSettings.offset/1000-.3)
   if(index!==activeLine||full){
     const list=$('lines')
     list.replaceChildren()
     const visible=Timeline.displayLyrics(timed,lyricSettings.language)
     for(let i=Math.max(0,index-1);i<Math.min(visible.length,Math.max(index,0)+3);i++){
       const line=visible[i]
       if(!line.text)continue
       const b=button(line.text,()=>{player.seek(Math.max(0,(line.timeMs-lyricSettings.offset)/1000));updateClock()},null,'lineJump')
       if(line.translation)b.append(node('span','',line.translation))
       if(i===index)b.classList.add('active')
       list.append(b)
     }
     activeLine=index
   }
 }
}
function updateDisplay(){
 $('overlay').setAttribute('aria-pressed',String(lyricSettings.enabled))
 $('stageSwitch').textContent=lyricSettings.enabled?'关闭桌面歌词':'开启桌面歌词'
 $('language').value=lyricSettings.language
 $('lyricLanguage').value=lyricSettings.language
 $('lyricStatus').textContent=lyricNote
 $('sizeLabel').textContent=lyricSettings.size+' px'
 $('offsetLabel').textContent=lyricSettings.offset+' ms'
 updateClock(true)
}
function setOverlay(){
 updateDisplay()
 void call('stage',{...lyricSettings,enabled:!!preview||lyricSettings.enabled}).then(r=>{
   if(r.error)status('桌面歌词未能启动，请重试',true)
 })
}
function stopPreview(){
 if(!preview)return
 preview=0
 clearInterval(timer)
 $('preview').textContent='预览 8 秒'
 setOverlay()
}
$('preview').onclick=()=>{
 if(preview)return stopPreview()
 preview=performance.now();$('preview').textContent='停止预览';setOverlay()
 timer=setInterval(()=>{if(performance.now()-preview>8000)stopPreview();else updateClock()},170)
}
async function fetchLyrics(pick=false,online=false){
 if(!current)return
 const seq=++lyricSerial,row=current
 if(online)requested=true
 if(pick||online)$('lyricStatus').textContent='正在核对歌词…'
 const answer=await call('lyrics',{handle:row.handle,pick,online})
 if(seq!==lyricSerial||row!==current)return
 if(answer.cancelled){updateDisplay();return}
 if(answer.lines?.length){
   timed=answer.lines
   lyricNote=({wy:'网易云歌词',lrclib:'LRCLIB',local:'本地歌词',user:'手动载入'})[answer.source]||'歌词已载入'
   if(lyricSettings.language!=='original'&&!timed.some(l=>l.translation))lyricNote+=' · 无译文时显示原文'
 }else{
   lyricNote=answer.error?hints[answer.error]||'歌词暂不可用':online?'没有匹配的同步歌词，可载入 LRC。':
     row.platform==='file'?'未发现同名歌词，可载入 LRC。':'可载入 LRC，或点击「匹配歌词」。'
 }
 updateDisplay()
}
function bindLyrics(row){
 stopPreview()
 lyricSerial++;requested=false;activeLine=-2
 timed=[];lyricNote=row?'正在读取歌词…':'请先选择歌曲。'
 $('jacket').replaceChildren(tile(row))
 say($('stageTitle'),row?.title||'尚未选择歌曲')
 say($('stageArtist'),row?.artist||'聆 LISN')
 $('onlineLyrics').hidden=!row||row.platform==='file'
 $('attach').disabled=!row;updateDisplay()
 if(row)void fetchLyrics(false,false)
}
function studio(){
 if($('settings').open)$('settings').close()
 $('studio').hidden=false
 updateDisplay()
}
$('cover').onclick=$('showStage').onclick=studio
$('fold').onclick=()=>$('studio').hidden=true
$('attach').onclick=()=>fetchLyrics(true)
$('onlineLyrics').onclick=()=>fetchLyrics(false,true)
$('styleButton').onclick=$('lyricPanel').onclick=()=>$('settings').showModal()
$('settings').addEventListener('close',stopPreview)
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>b.closest('dialog').close()
$('overlay').onclick=$('stageSwitch').onclick=()=>{
 stopPreview()
 lyricSettings.enabled=!lyricSettings.enabled;setOverlay();save()
 if(lyricSettings.enabled&&!current)status('已开启桌面歌词，选择歌曲或在歌词演出中点击预览。')
}
const options={language:'language',lyricLanguage:'language',place:'position',look:'look',power:'strength',size:'size',
 offset:'offset',color:'color',accent:'accent',automatic:'auto'}
for(const [name,key]of Object.entries(options)){
 const input=$(name)
 input.oninput=()=>{
   lyricSettings[key]=input.type==='checkbox'?input.checked:['size','offset','strength'].includes(key)?+input.value:input.value
   setOverlay();save()
   if(name==='automatic'&&input.checked&&current&&!timed.length)void fetchLyrics(false,true)
 }
}
let login=null,qrTimer=null
async function qr(){
 const dialog=$('qr')
 if(!dialog.open)dialog.showModal()
 const session=login={id:null}
 clearTimeout(qrTimer)
 $('code').hidden=true;$('qrRetry').hidden=true;$('qrText').textContent='正在获取二维码…'
 const api=await call('cloud',{action:'begin'})
 if(login!==session){if(api.id)void call('cloud',{action:'cancel',id:api.id});return}
 const fail=msg=>{$('qrText').textContent=msg;$('qrRetry').hidden=false;$('code').hidden=true}
 if(!api.id||!api.image)return fail(hints[api.error]||'无法取得二维码')
 session.id=api.id
 $('code').src=api.image;$('code').hidden=false
 $('qrText').textContent='在网易云音乐 App 中扫码并确认。'
 const poll=async()=>{
   if(!dialog.open||login!==session)return
   if(Date.now()>=api.expiresAt)return fail('二维码已过期')
   const answer=await call('cloud',{action:'poll',id:api.id})
   if(login!==session)return
   if(answer.connected){dialog.close();status(answer.persistent?'已连接网易云':'已连接，仅本次有效');return cloudHome()}
   if(answer.status==='expired'||answer.error)return fail(hints[answer.error]||'二维码已过期')
   if(answer.status==='confirm')$('qrText').textContent='已扫码，请在手机上确认。'
   qrTimer=setTimeout(poll,2250)
 }
 qrTimer=setTimeout(poll,2200)
}
$('qrRetry').onclick=qr
$('qr').addEventListener('close',()=>{
 const id=login?.id
 clearTimeout(qrTimer);login=null;$('code').removeAttribute('src')
 if(id)void call('cloud',{action:'cancel',id})
})
function cloudAction(action,data={}){return call('cloud',{action,...data})}
async function logout(){
 if(!await ask('退出网易云？','将结束网易云会话，并从新版的队列和本机收藏中移除账号曲目。原网易云歌单不变。','退出'))return
 if(current?.platform==='wy')clearCurrent()
 queue=queue.filter(t=>t.platform!=='wy')
 liked=new Set([...liked].filter(t=>!t.startsWith('wy:')))
 await cloudAction('logout');save();mark();cloudHome()
}
async function cloudHome(n=1){
 return loadPage('cloud','我的网易云',async()=>{
   const state=await cloudAction('state')
   if(!state.connected||!state.verified)return {empty:state.error?hints[state.error]||'暂时无法验证登录':'扫码后可读取账号歌单、搜索和播放获授权曲目。',
     commands:[button(state.error&&state.error!=='login'?'重新验证':'扫码登录',()=>state.error&&state.error!=='login'?cloudHome():qr(),null,'primary')]}
   const data=await cloudAction('lists',{page:n})
   const groups=(data.lists||[]).map(entry=>({...entry,click:()=>cloudTracks(entry),subtitle:(entry.subscribed?'收藏':'创建')+' · '+entry.count+' 首'}))
   return {groups,empty:hints[data.error]||'还没有歌单',n,more:data.more,paginate:cloudHome,
    commands:[button('我喜欢的音乐',()=>cloudTracks({ref:'liked',title:'我喜欢的音乐'}),null,'primary'),
     button('每日推荐',()=>cloudTracks({ref:'daily',title:'每日推荐'})),button('音乐云盘',()=>cloudTracks({ref:'cloud',title:'音乐云盘'})),button('退出账号',logout)]}
 })
}
async function cloudTracks(entry,query='',n=1,isSearch=false){
 const request=p=>cloudAction(isSearch?'search':'collection',{page:p,query,ref:entry?.handle||entry?.ref})
 return loadPage('cloud',isSearch?query:entry.title,async()=>{
   const data=await request(n)
   const all=async()=>{
     const batch=++batchOp,original=fetchId
     let tracks=[],p=1,r
     do{
       status('读取歌单 · 第 '+p+' 页')
       r=p===n?data:await request(p)
       if(batch!==batchOp||original!==fetchId)return
       if(r.error||!r.rows)return status(hints[r.error]||'读取不完整，原队列不变',true)
       tracks.push(...r.rows);p++
     }while(r.more&&tracks.length<500&&p<=15)
     playList(tracks)
   }
   return {...data,n,back:()=>cloudHome(),empty:hints[data.error]||'暂无匹配歌曲',
     all:!isSearch,paginate:p=>cloudTracks(entry,query,p,isSearch),
     commands:data.rows?.length&&!isSearch?[button(data.total>500?'播放前 500 首':'播放全部',all,null,'primary')]:[]}
 })
}
$('cloud').onclick=()=>cloudHome()
async function start(){
 const data=await call('resume')
 if(!data?.lyric){
   $('focus').textContent='重试连接'
   $('focus').onclick=()=>location.reload()
   status('启动连接未完成，未写入配置。请点击重试连接。',true)
   return
 }
 queue=data.queue||[];liked=new Set(data.liked)
 mode=modes[data.mode]?data.mode:'list'
 lyricSettings=data.lyric
 for(const [name,key]of Object.entries(options)){
   const input=$(name)
   if(input.type==='checkbox')input.checked=lyricSettings[key]
   else input.value=lyricSettings[key]
 }
 $('volume').value=data.volume*100;player.setVolume(data.volume)
 pick(data.selected||'auto');setTheme(data.theme||'system')
 pendingPosition=data.current&&data.position<data.current.duration-1?data.position:0
 setRow(data.current||null,pendingPosition)
 bindLyrics(current)
 setOverlay();render()
 if(current){
   $('greeting').textContent='继续上次播放'
   $('greetings').textContent=current.title+' · '+current.artist
   $('focus').replaceChildren(icon('play'),document.createTextNode('从 '+stamp(pendingPosition)+' 继续'))
   $('focus').onclick=()=>$('toggle').click()
   status('已恢复队列，点击播放继续')
 }
 if(data.recovered)status('已从可用状态恢复，原文件会单独保留。')
 const boot=await call('ready')
 if(!boot?.ok){status('窗口连接已中断，请重新启动应用。',true);return}
 ready=true
}
void start()
