'use strict'
const $=id=>document.getElementById(id)
const ui=window.library
const labels={file:'本地',old:'旧版',wy:'网易云',bc:'Bandcamp',au:'Audius',sv:'街声',fm:'Free Music Archive',auto:'自动'}
const hints={
 login:'请打开我的网易云重新扫码',offline:'未能连接到服务',noDownload:'当前账号没有下载许可',
 exists:'文件已存在，请选择新文件名',preview:'只有试听权限',busy:'服务暂时繁忙',
 rejected:'网易云暂未接受请求（-460）',
 length:'音频时长与曲目标注不符',missing:'缺少原曲时长，无法可靠换源',output:'当前设备无法播放音频',
 permission:'未获得完整串流许可',stale:'条目已过期，请重新搜索',timeout:'音源响应超时',
 mismatch:'没有找到唯一的同版录音',decode:'媒体不可解码或响应异常',unavailable:'未取得可用的播放响应',
 repeat:'排除重复的错误地址',cancelled:'已取消',stalled:'进度停止，无法继续'
}
const call=async(k,opt)=>{try{return await ui.call(k,opt)}catch{return {error:'unavailable'}}}
const stamp=s=>Number.isFinite(s)&&s>0?Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0'):'0:00'
const identify=t=>t.platform+':'+t.id
const node=(tag,cls,words)=>{const d=document.createElement(tag);if(cls)d.className=cls;if(words!==undefined)d.textContent=words;return d}
function icon(name){
 const graphic=document.createElementNS('http://www.w3.org/2000/svg','svg')
 const use=document.createElementNS(graphic.namespaceURI,'use')
 use.setAttribute('href','#i-'+name);graphic.append(use);return graphic
}
const say=(el,s)=>{el.textContent=s;el.title=s}
function status(s,bad=false){
 say($('status'),s)
 $('status').classList.toggle('bad',bad)
}
function log(message){
 const list=$('trace').querySelector('ol')
 const li=node('li');li.append(node('time','',new Date().toTimeString().slice(0,8)),document.createTextNode(message))
 list.prepend(li)
 while(list.childElementCount>36)list.lastChild.remove()
}
function tile(row){
 const box=node('span','art')
 box.append(icon('note'))
 if(row?.hasCover){
   const art=document.createElement('img')
   art.loading='lazy';art.alt='';art.src='lisn-art://item/'+row.handle
   art.onerror=()=>art.remove()
   box.append(art)
 }
 return box
}
function setAction(symbol,txt){
 const b=$('toggle')
 b.replaceChildren(icon(symbol));b.setAttribute('aria-label',txt);b.title=txt;b.disabled=false
}
const player=createTransport(LisnProof,call,report,true,['bc','au','sv','fm'])
const nav=['browse','queue','cloud','liked','recent','file','old']
let current=null,queue=[],pin='auto',page='browse',liked=new Set(),mode='list',theme='light'
let ready=false,pendingPosition=0,selection=0,lastTick=0,fetchId=0
let result=null,batchOp=0,filter='all'
const playlistKey=t=>!!t&&!['old','group'].includes(t.platform)
const currentTime=()=>pendingPosition||player.position||0
const modes={list:'顺序播放',repeat:'列表循环',one:'单曲循环',shuffle:'随机播放'}
function ask(title,message,button){
 const box=$('confirm')
 if(box.open)return Promise.resolve(false)
 $('ask').textContent=title;$('detail').textContent=message;$('accept').textContent=button
 return new Promise(resolve=>{
   box.returnValue='';box.onclose=()=>resolve(box.returnValue==='yes')
   $('cancel').onclick=()=>box.close('');$('accept').onclick=()=>box.close('yes')
   box.showModal()
 })
}
function save(){
 if(!ready)return
 void call('save',{queue:queue.map(s=>s.handle),current:current?.handle,volume:+$('volume').value/100,
   position:current&&player.state!=='ended'?currentTime():0,mode,theme,lyric:lyricSettings})
}
function mark(){
 for(const el of $('rows').children){
   const active=current&&el.dataset.track===identify(current)
   el.classList.toggle('active',!!active)
   el.classList.toggle('live',!!active&&player.state==='playing')
   const use=el.querySelector('.art svg:last-child use')
   if(use)use.setAttribute('href',active&&player.state==='playing'?'#i-pause':'#i-play')
   if(active&&current.duration)el.querySelector('.length').textContent=stamp(Math.round(current.duration))
   const heart=el.querySelector('.heart')
   if(heart)heart.classList.toggle('selected',liked.has(el.dataset.track))
 }
 $('like').disabled=!current
 $('like').classList.toggle('selected',!!current&&liked.has(identify(current)))
 $('like').title=$('like').classList.contains('selected')?'取消收藏':'收藏当前歌曲'
 $('count').textContent=queue.length
 $('prev').disabled=$('next').disabled=queue.length<2
 $('mode').title=modes[mode]
 $('mode').textContent={list:'顺序',repeat:'循环',one:'单曲',shuffle:'随机'}[mode]
}
async function heart(t){
 if(!t)return
 const res=await call('like',{handle:t.handle})
 if(!res.liked)return status('收藏保存失败',true)
 liked=new Set(res.liked)
 mark()
 if(page==='liked')void showShelf('liked')
}
function setRow(row,at=0){
 current=row
 $('cover').replaceChildren(tile(row))
 say($('title'),row?.title||'尚未选择歌曲');say($('artist'),row?.artist||'聆 LISN')
 $('origin').textContent=row?labels[row.platform]:''
 $('seek').disabled=true;$('seek').max=row?.duration||1;$('seek').value=at
 $('duration').textContent=stamp(Math.round(row?.duration||0))
 $('position').textContent=stamp(at)
 $('alternative').disabled=!row||row.platform==='file'
 $('alternative').title=row?.platform==='wy'?'仅本曲查找公开来源':'仅本曲换源'
 $('recovery').hidden=true
 setAction('play','播放');$('toggle').disabled=!row
 mark()
}
function add(t){
 const existing=queue.find(q=>identify(q)===identify(t))
 if(existing){
   if(!existing.duration&&t.duration)existing.duration=t.duration
   return existing
 }
 if(queue.length>=500){status('播放队列已达 500 首，请先移除几首',true);return}
 queue.push(t);mark();save()
 return t
}
function choose(t,once=false,resumeAt=0,route=pin){
 if(!playlistKey(t))return
 const at=once?player.position:resumeAt
 const row=add(t)
 if(!row)return
 selection++
 pendingPosition=0
 setRow(row,at)
 log('选择《'+row.title+'》 · '+row.artist)
 void player.play(row,route,once,at)
 bindLyrics(row)
 save()
}
function skip(delta,natural=false){
 const i=queue.findIndex(q=>current&&identify(q)===identify(current))
 if(!queue.length)return
 if(natural&&i<0)return
 if(natural&&mode==='one')return choose(current)
 if(mode==='shuffle'&&queue.length>1)return choose(queue[(Math.max(0,i)+1+Math.floor(Math.random()*(queue.length-1)))%queue.length])
 if(natural&&mode==='list'&&i===queue.length-1)return
 choose(queue[i<0?0:(i+delta+queue.length)%queue.length])
}
function report(e){
 const label=labels[e.key]||''
 const now=performance.now()
 if(e.type==='time'){
   $('seek').value=e.position;$('position').textContent=stamp(e.position)
   if(now-lastTick>4000){lastTick=now;save()}
   updateClock();return
 }
 switch(e.type){
   case 'lookup':
     $('seek').disabled=true;setAction('close','取消加载');$('alternative').disabled=true
     status(label+(e.target?' · 正在核对同版录音':e.key==='file'?' · 正在读取文件':' · 正在核对串流许可与时长'))
     log($('status').textContent);break
   case 'matched':
     if(e.newArt){
       current.hasCover=true
       $('cover').replaceChildren(tile(current));$('jacket').replaceChildren(tile(current))
       for(const el of $('rows').children){
         if(el.dataset.track!==identify(current))continue
         const img=tile(current)
         img.append(icon('play'));el.querySelector('.thumb')?.replaceChildren(img)
       }
     }
     if(e.seconds){$('duration').textContent=stamp(Math.round(e.seconds));$('seek').max=e.seconds}
     status(label+' · 加载中');break
   case 'playing':
     $('seek').max=e.seconds;$('seek').disabled=false
     $('duration').textContent=stamp(Math.round(e.seconds))
     $('origin').textContent=label;setAction('pause','暂停')
     $('alternative').disabled=e.key==='file';$('recovery').hidden=true
     status(label+(e.missing?' · 断点恢复，缺失 '+e.missing+' 毫秒':' · 正在播放'))
     log(label+' 开始解码 · '+e.seconds.toFixed(2)+' 秒')
     const justStarted=current
     setTimeout(()=>{
       if(current===justStarted&&player.state==='playing'&&player.position>.5){
         void call('recent',{handle:justStarted.handle}).then(()=>{if(page==='browse'&&!result)void homeRecents()})
       }
     },1100)
     if(lyricSettings.auto&&!timed.length&&!requested)void fetchLyrics(false,true)
     break
   case 'resumed':setAction('pause','暂停');status(label+' · 继续播放');break
   case 'paused':setAction('play','继续播放');status(label+' · 已暂停');break
   case 'cancelled':
     setAction('play','重新播放');$('origin').textContent='已取消';$('alternative').disabled=current?.platform==='file'
     status('已取消，不再继续换源');break
   case 'refused':log(label+' · '+(hints[e.reason]||'未通过'));break
   case 'failed':
     setAction('play','重试');$('origin').textContent='未播放';$('seek').disabled=true
     $('alternative').disabled=current?.platform==='file';$('recovery').hidden=current?.platform!=='wy'
     status(label+' · '+(hints[e.reason]||'不可用')+'，保留当前歌曲',true);break
   case 'ended':{
     $('alternative').disabled=current?.platform==='file'
     setAction('play','重新播放');$('seek').disabled=true
     const msg=label+(e.complete?' · 已完整播至结尾':' · 已到结尾')
     status(msg);log(msg)
     const token=selection
     setTimeout(()=>{if(token===selection&&player.state==='ended')skip(1,true)},350)
     break
   }
 }
 if(page==='browse'&&!result)refreshGreeting()
 mark();updateClock();save()
}
function clearCurrent(){
 selection++;pendingPosition=0;player.stop();setRow(null)
 bindLyrics(null);status('待播放');save()
}
function button(text,fn,symbol,cls=''){
 const b=node('button',cls)
 if(symbol)b.append(icon(symbol));else b.textContent=text
 b.title=text;b.setAttribute('aria-label',text);b.onclick=fn
 return b
}
async function check(row,b,length){
 b.disabled=true;b.title='正在核对'
 const answer=await call('check',{handle:row.handle})
 if(!answer.error){
   if(answer.hasCover&&!row.hasCover){
     row.hasCover=true
     const img=tile(row);img.append(icon('play'));b.closest('.song')?.querySelector('.thumb')?.replaceChildren(img)
   }
   row.duration=answer.duration
   length.textContent=answer.duration?stamp(Math.round(answer.duration)):'—'
   b.replaceChildren(icon('check'))
   b.title='已核对，尚未播放'
   status(labels[row.platform]+' · '+row.title+' · 核对通过，未启动播放')
 }else status(labels[row.platform]+' · '+(hints[answer.error]||'未确认串流许可'),true)
 b.disabled=false
}
async function matchPublic(t){
 if(!t||!await ask('只查找这首歌？','用《'+t.title+'》和歌手名查询所选公开曲库。不会发送账号、整张歌单或文件路径。','查找'))return
 $('query').value=t.title+' '+t.artist
 $('reset').hidden=false
 await find(true)
}
function makeRow(t){
 const el=node('div','song');el.dataset.track=identify(t);el.setAttribute('role','listitem')
 const main=node('div','songMain'),pic=tile(t)
 const invoke=()=>{
   if(t.platform==='old')return matchPublic(t)
   if(current&&identify(current)===identify(t)&&['paused','playing'].includes(player.state))void player.toggle()
   else choose(t)
 }
 pic.append(icon(t.platform==='old'?'search':'play'))
 const thumb=button(t.title,invoke,null,'thumb');thumb.replaceChildren(pic)
 const details=node('span','details')
 const title=button(t.title,invoke,null,'trackTitle')
 const person=node('span','person')
 const artist=node(t.platform==='bc'?'button':'span','by',t.artist+(t.platform==='bc'?' ›':''))
 if(t.platform==='bc'){
   artist.title='查看 '+t.artist+' 的单曲'
   artist.onclick=()=>viewArtist(t)
 }
 person.append(artist)
 if(t.album)person.append(node('span','album',t.album))
 person.title=t.artist+' · '+t.album
 details.append(title,person);main.append(thumb,details)
 const source=node('div','source');source.title=labels[t.platform];source.append(node('span',t.platform,t.platform==='fm'?'FMA':labels[t.platform]))
 const duration=node('time','length',t.duration?stamp(Math.round(t.duration)):'—')
 const ops=node('div','ops')
 if(t.platform==='old'){
   ops.append(button('查找同曲',invoke,'search'))
 }else{
   ops.append(button('收藏',()=>heart(t),'heart','heart'))
   const test=button('核对版本与许可',()=>check(t,test,duration),'help','check')
   ops.append(test)
   if(t.platform==='wy'){
     ops.append(button('按账号下载权限保存',async()=>{
       const r=await call('download',{handle:t.handle})
       if(!r.cancelled)status(r.ok?'文件已保存':(hints[r.error]||'下载未完成'),!r.ok)
     },'down'))
   }
   const has=queue.some(q=>identify(q)===identify(t))
   const erase=page==='queue'
   const more=button(erase?'移出队列':has?'已在队列':'加入队列',()=>{
     if(erase){
       queue=queue.filter(q=>identify(q)!==identify(t))
       render();save()
     }else if(add(t)){more.replaceChildren(icon('check'));more.title='已在队列';status('已加入队列 · '+t.title)}
   },erase?'close':has?'check':'add','queueAction')
   ops.append(more)
 }
 el.append(main,source,duration,ops)
 return el
}
function render(){
 const home=page==='browse'&&!result
 $('empty').hidden=!home;$('listing').hidden=home
 for(const name of nav)$(name).setAttribute('aria-pressed',String(page===name))
 $('query').placeholder=page==='cloud'?'在网易云音乐中搜索':'搜索歌曲或音乐人'
 $('pick').disabled=page==='cloud'
 $('pick').title=page==='cloud'?'账号歌单使用网易云原授权':'公开曲库首选来源'
 mark()
 if(home){refreshGreeting();void homeRecents();return}
 const folder=page==='queue'?{title:'播放队列',rows:queue,commands:queue.length?[
   button('存为歌单',()=>{$('sheetName').value='';$('saveDialog').showModal();$('sheetName').focus()},null,'primary')
 ]:[]}:result||{}
 const all=folder.rows||[],groups=folder.groups
 const matches=$('matches')
 matches.hidden=!folder.publicSearch||pin!=='auto'||!all.length
 if(!matches.hidden){
   const totals=all.reduce((m,t)=>{m[t.platform]=(m[t.platform]||0)+1;return m},{all:all.length})
   if(!totals[filter])filter='all'
   const chips=Object.entries(totals).map(([key,num])=>{
     const b=button((key==='all'?'全部':labels[key])+' '+num,()=>{filter=key;render()})
     b.setAttribute('aria-pressed',String(filter===key))
     return b
   })
   matches.replaceChildren(...chips)
 }
 const items=!matches.hidden&&filter!=='all'?all.filter(r=>r.platform===filter):all
 $('clear').hidden=page!=='queue'||queue.length===0
 $('return').hidden=!folder.back||page==='queue'
 $('return').onclick=folder.back||null
 say($('summary'),folder.title||'歌曲')
 say($('info'),folder.loading&&!folder.note?'正在读取…':folder.note||(groups?groups.length+' 张歌单':items.length?(folder.total||items.length)+' 首':''))
 const commands=$('commands')
 commands.replaceChildren(...(folder.commands||[]))
 if(!folder.loading&&items.length>1&&playlistKey(items[0])&&page!=='queue'&&!folder.all){
   commands.prepend(button('播放本页',()=>playList(items),null,'primary'))
 }
 commands.hidden=!commands.childElementCount
 $('pages').hidden=!folder.paginate||(!folder.more&&!(folder.n>1))
 $('earlier').disabled=folder.n<=1
 $('later').disabled=!folder.more
 $('pageNo').textContent='第 '+(folder.n||1)+' 页'
 $('earlier').onclick=()=>folder.paginate(folder.n-1)
 $('later').onclick=()=>folder.paginate(folder.n+1)
 document.querySelector('.columns').hidden=!!groups||items.length===0
 const list=$('rows');list.classList.toggle('groups',!!groups)
 list.replaceChildren(...(groups?groups.map(groupButton):items.map(makeRow)));list.scrollTop=0
 $('nothing').hidden=!!(items.length||groups?.length)
 $('nothing').textContent=folder.loading?'正在加载…':folder.empty||'还没有歌曲'
 mark()
}
function playList(list){
 if(!list.length)return
 queue=list.filter(playlistKey).slice(0,500)
 if(!queue.length)return
 choose(queue[0]);render()
}
function groupButton(t){
 const b=button(t.title,t.click,null,'group')
 const detail=node('span','')
 detail.append(node('b','',t.title),node('small','',t.subtitle||t.count+' 首'))
 b.replaceChildren(icon(t.icon||'disk'),detail)
 return b
}
async function homeRecents(){
 const answer=await call('shelf',{name:'recent'})
 if(page!=='browse'||result)return
 const recents=$('recents')
 recents.replaceChildren()
 for(const t of (answer.rows||[]).slice(0,3)){
   const b=button(t.title,()=>choose(t),null,'rec')
   const info=node('span','')
   info.append(node('b','',t.title),node('small','',t.artist))
   b.replaceChildren(tile(t),info);recents.append(b)
 }
 if(!recents.childElementCount)recents.append(button('打开音频',()=>openFile(false),'folder'),node('span','', '从本地音乐开始，或搜索公开曲库。'))
}
async function loadPage(view,title,fn){
 stopPreview();$('studio').hidden=true
 const id=++fetchId
 page=view
 result={title,loading:true}
 render()
 const data=await fn().catch(()=>({empty:'出现异常，请重试'}))
 if(id!==fetchId)return
 result={title,...data}
 render()
}
function refreshGreeting(){
 if(current){
   $('greeting').textContent='继续听歌'
   $('greetings').textContent=current.title+' · '+current.artist
   $('focus').replaceChildren(icon(player.state==='playing'?'pause':'play'),document.createTextNode(
     player.state==='playing'?'暂停':pendingPosition?'从 '+stamp(pendingPosition)+' 继续':'继续播放'))
   $('focus').onclick=()=>$('toggle').click()
 }else{
   $('greeting').textContent='今天，想听些什么？'
   $('greetings').textContent='找一首新歌，或打开你的音乐库。'
   $('focus').replaceChildren(icon('search'),document.createTextNode('查找音乐'))
   $('focus').onclick=()=>$('query').focus()
 }
}
function goHome(){
 ++fetchId;page='browse';result=null;$('studio').hidden=true
 $('query').value='';$('reset').hidden=true;render()
}
function showQueue(){++fetchId;page='queue';$('studio').hidden=true;render()}
async function viewArtist(t){
 if(!['bc','auto'].includes(pin)){status('请先选择 Bandcamp 或自动选择音源');return}
 const old=result,name=page
 await loadPage('browse',t.artist+' · 单曲',async()=>{
   const r=await call('artist',{handle:t.handle})
   return {...r,empty:r.error?'无法核对音乐人资料':'没有独立单曲',
    back:()=>{page=name;result=old;render()}}
 })
}
ui.onBatch(batch=>{
 if(!ready||batch.id!==fetchId||page!=='browse'||!result?.loading)return
 const previous=$('rows').scrollTop
 result={...result,publicSearch:true,rows:batch.rows,note:'已匹配 '+batch.rows.length+' 首 · 仍在检索 '+batch.pending+' 个来源'}
 render()
 $('rows').scrollTop=previous
})
async function find(force=false){
 const q=$('query').value.trim()
 if(!q)return $('query').focus()
 filter='all'
 if(!force&&page==='cloud')return cloudTracks(null,q,1,true)
 await loadPage('browse',q,async()=>{
   const r=await call('lookup',{query:q,id:fetchId})
   return {...r,publicSearch:true,empty:r.error||r.failed?.length?'未完成曲库检索，请稍后重试':'未找到相关曲目，试试原文曲名和歌手。',
     note:r.failed?.length?r.failed.map(k=>labels[k]).join('、')+' 暂时未响应':''}
 })
}
async function openFile(folder){
 const r=await call('add',{folder})
 if(r.cancelled)return
 if(r.error)return status('无法加入文件，请重试',true)
 await showShelf('file')
 if(!folder&&r.rows?.length)playList(r.rows)
}
async function showShelf(name,n=1){
 const title={file:'本地音乐',liked:'我的收藏',recent:'最近播放',old:'我的歌单'}[name]
 await loadPage(name,title,async()=>{
   if(name==='old'){
     const r=await call('groups')
     return {groups:(r.items||[]).map(g=>({...g,subtitle:(g.previous?'旧版 · 只读':'本机歌单')+' · '+g.count+' 首',
       click:()=>loadPage('old',g.title,async()=>{
         const data=await call(g.previous?'old':'sheet',{ref:g.ref,key:g.key})
         return {...data,back:()=>showShelf('old'),note:g.previous?'只读 · 点击一首歌查找公开版本':'',
           empty:'没有可用条目，请检查本地文件位置。',
           commands:g.previous?[]:[button('删除歌单',async()=>{
             if(!await ask('删除这张歌单？','只删除歌单，原音频文件保持不变。','删除'))return
             await call('deleteSheet',{key:g.key})
             void showShelf('old')
           })]}
       })
     })),empty:'从播放队列中选择「存为歌单」即可创建。'}
   }
   const r=await call('shelf',{name,page:n})
   return {...r,n,paginate:i=>showShelf(name,i),
    commands:name==='file'?[button('打开音频',()=>openFile(false)),button('加入文件夹',()=>openFile(true)),button('刷新',()=>showShelf('file'))]:[],
    empty:r.error?'读取失败，请稍后重试':name==='file'?'请选择音频或音乐文件夹。':name==='recent'?'播放后会在这里保留最近听过的曲目。':'点击歌曲旁的心形图标收藏。'}
 })
}
function pick(key){
 pin=key;$('pick').value=key
}
$('sheetForm').onsubmit=async e=>{
 e.preventDefault()
 const name=$('sheetName').value.trim()
 if(!name)return
 const r=await call('saveSheet',{title:name,handles:queue.map(t=>t.handle)})
 $('saveDialog').close()
 if(r.key){status('已保存歌单 · '+name);void showShelf('old')}
 else status('无法保存，最多保留 100 张歌单，每张 500 首。',true)
}
$('pick').onchange=async()=>{
 pick($('pick').value)
 const r=await call('preference',{pin})
 if(r.error)status('选择未能保存',true)
 if(page==='browse'&&(result?.publicSearch||result?.loading))void find(true)
}
$('query').oninput=()=>$('reset').hidden=!$('query').value
$('search').onsubmit=e=>{e.preventDefault();void find()}
$('queue').onclick=showQueue
$('browse').onclick=$('reset').onclick=$('home').onclick=goHome
$('focus').onclick=()=>$('query').focus()
for(const b of document.querySelectorAll('#suggestions button'))b.onclick=()=>{
 $('query').value=b.textContent;$('reset').hidden=false;void find(true)
}
for(const value of ['liked','old','recent','file'])$(value).onclick=()=>showShelf(value)
$('allRecent').onclick=()=>showShelf('recent')
$('volume').oninput=e=>{player.setVolume(+e.target.value/100);save()}
$('seek').oninput=e=>{player.seek(+e.target.value);updateClock();save()}
$('toggle').onclick=()=>{
 if(['idle','ended','failed'].includes(player.state))choose(current,false,pendingPosition)
 else void player.toggle()
}
$('prev').onclick=()=>skip(-1)
$('next').onclick=()=>skip(1)
$('mode').onclick=()=>{
 const values=Object.keys(modes);mode=values[(values.indexOf(mode)+1)%values.length]
 status(modes[mode]);mark();save()
}
$('like').onclick=()=>heart(current)
$('recovery').onclick=()=>matchPublic(current)
$('alternative').onclick=async()=>{
 const row=current,wasPlaying=player.state==='playing',token=selection
 if(!row||row.platform==='file')return
 if(row.platform==='wy')return matchPublic(row)
 if(player.state==='paused')return status('请继续播放后再切换来源')
 let route
 if(wasPlaying||row.duration>0){
   $('alternative').disabled=true
   status('正在查找同一录音，当前播放保持不变')
   const answer=await call('backup',{handle:row.handle,current:player.origin||player.lastAttempt||row.platform})
   route=answer.site
   if(token!==selection)return
   $('alternative').disabled=false
   if(wasPlaying&&player.state!=='playing')return
   if(!answer?.matched){
     status('未确认可用的同版录音，保留原来源')
     log('单次换源 · '+(hints[answer?.error]||'没有可用候选'))
     return
   }
 }
 choose(current,true,0,route||'auto')
}
$('clear').onclick=async()=>{
 if(await ask('清空队列？','停止当前播放并移除队列中的歌曲，收藏和原文件会保留。','清空')){
   queue=[];clearCurrent();render()
 }
}
$('logButton').onclick=()=>$('trace').showModal()
$('hide').onclick=()=>$('trace').close()
window.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]'))return
 if(e.ctrlKey&&e.key.toLowerCase()==='f'){e.preventDefault();$('query').select();return}
 if(e.key==='Escape')$('studio').hidden=true
 if(['INPUT','BUTTON','SELECT'].includes(e.target.tagName))return
 if(e.code==='Space'){e.preventDefault();$('toggle').click()}
})
