import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Cloud,FolderHeart,Heart,Library,LoaderCircle,LogOut,Play,QrCode,RefreshCw,Search,ShieldCheck,UserRound,WifiOff,X} from 'lucide-react'
import {neteaseMessages,type CloudList,type NetEaseQR,type NetEaseState} from '../../shared/netease'
import {useStore} from '../stores/store'
import {OfficialButton} from '../components/OfficialAccounts'
import {Artwork} from '../components/Artwork'
import {SongTable} from '../components/SongTable'
import type {Song} from '../types'

const messageOf=(e:unknown)=>Object.values(neteaseMessages).find(m=>String(e).includes(m))??neteaseMessages.offline
type Selection={id?:string;title:string;cover?:string}
type Phase='idle'|'checking'|'offline'|'connecting'|'ready'
const empty:NetEaseState={connected:false}
const merge=<T,>(left:T[],right:T[],key:(v:T)=>string)=>Array.from(new Map([...left,...right].map(s=>[key(s),s])).values())

export function NetEaseView({visible=true}:{visible?:boolean}={}){
  const api=window.glass.netease
  const [account,setAccount]=useState<NetEaseState>(empty)
  const [phase,mark]=useState<Phase>('checking')
  const [qr,setQr]=useState<NetEaseQR>()
  const [remaining,seconds]=useState(0)
  const [note,explain]=useState('')
  const [query,setQuery]=useState('')
  const [lists,list]=useState<CloudList[]>([])
  const [songs,tracks]=useState<Song[]>([])
  const [selected,select]=useState<Selection>()
  const [page,setPage]=useState(1)
  const [more,setMore]=useState(false)
  const [total,setTotal]=useState<number>()
  const [missing,unavailable]=useState(0)
  const [busy,setBusy]=useState(false)
  const [progress,showProgress]=useState<number>()
  const [filter,filterLists]=useState<'all'|'owned'|'saved'>('all')
  const [needle,setNeedle]=useState('')
  const epoch=useRef(0)
  const leaving=useRef(false)
  const session=useRef(0)
  const verifiedAt=useRef(0)
  const toast=useStore(s=>s.showToast)
  const request=(item:Selection,n:number,force=false)=>item.id?api.collection(item.id,n,force):api.search(item.title,n)
  const reset=()=>{
    ++epoch.current
    setQuery('');list([]);tracks([]);select(undefined);setPage(1);setMore(false);setBusy(false)
    setTotal(undefined);showProgress(undefined);unavailable(0);setNeedle('');filterLists('all')
  }
  async function load(item?:Selection,n=1,reload=false){
    const stamp=++epoch.current
    select(item);explain('');setBusy(true);showProgress(undefined)
    if(n===1){tracks([]);setMore(false);setTotal(undefined);unavailable(0);setNeedle('');if(!item)list([])}
    try {
      if(!item){
        const result=await api.playlists(n)
        if(epoch.current!==stamp)return
        list(old=>n===1?result.lists:merge(old,result.lists,p=>p.id))
        setMore(result.more && result.lists.length>0)
      }else{
        const r=await request(item,n,reload)
        if(epoch.current!==stamp)return
        tracks(old=>n===1?r.songs:merge(old,r.songs,s=>s.key));setTotal(r.total);setMore(r.more)
        unavailable(prev=>(n===1?0:prev)+(r.unavailable||0))
      }
      setPage(n)
    }catch(e){if(stamp===epoch.current)explain(messageOf(e))}
    finally{if(stamp===epoch.current)setBusy(false)}
  }
  async function verify(refresh=false){
    const ticket=++session.current
    ++epoch.current;setBusy(false);showProgress(undefined)
    mark('checking');explain('')
    try{
      const next=await api.verify()
      if(ticket!==session.current || leaving.current)return
      setAccount(next)
      if(!next.connected){mark('idle');reset();return}
      verifiedAt.current=Date.now()
      mark('ready')
      if(refresh || (!lists.length&&!selected))await load(selected,1,refresh)
    }catch(e){
      if(session.current!==ticket||leaving.current)return
      const state=await api.state().catch(()=>empty)
      if(session.current!==ticket||leaving.current)return
      setAccount(state);mark(state.connected?'offline':'idle');explain(messageOf(e))
    }
  }
  useEffect(()=>{
    leaving.current=false
    let current=true
    const off=api.onChange(next=>{
      if(!current)return
      ++session.current;reset();setQr(undefined);setAccount(next)
      if(next.connected){
        verifiedAt.current=Date.now();mark('ready');explain('');void load()
      }else{
        mark('idle');explain(neteaseMessages.expiredLogin);void useStore.getState().refreshSettings()
      }
    })
    void verify()
    return ()=>{current=false;leaving.current=true;session.current++;epoch.current++;off()}
  },[api])
  useEffect(()=>{
    if(visible && account.connected && phase==='ready' && Date.now()-verifiedAt.current>60000) void verify()
    if(!visible&&progress!==undefined){epoch.current++;showProgress(undefined);setBusy(false)}
    if(!visible&&qr){setQr(undefined);explain('');mark('idle')}
  },[visible,qr])
  useEffect(()=>{
    if(!qr)return
    let valid=true,timer:ReturnType<typeof setTimeout>
    const update=()=>seconds(Math.max(0,Math.ceil((qr.expiresAt-Date.now())/1000)))
    update()
    const clock=setInterval(update,1000)
    async function poll(){
      if(!valid||!qr)return
      try{
        const code=Date.now()<qr.expiresAt?await api.poll(qr.id):'expired'
        if(!valid)return
        if(code==='expired'){setQr(undefined);explain(neteaseMessages.expired);return}
        if(code==='connected')return
        explain(code==='confirm'?'扫码成功，请在手机确认':'请用网易云音乐 App 扫码')
        timer=setTimeout(poll,2100)
      }catch(e){if(valid){setQr(undefined);explain(messageOf(e))}}
    }
    timer=setTimeout(poll,1700)
    return ()=>{valid=false;clearTimeout(timer);clearInterval(clock);void api.cancel(qr.id).catch(()=>{})}
  },[qr,api])

  async function connect(method:'web'|'qr'){
    const ticket=++session.current
    setQr(undefined);mark('connecting');explain('')
    try{
      if(method==='web')await api.useWebsite()
      else{
        const result=await api.begin()
        if(ticket!==session.current||leaving.current){void api.cancel(result.id);return}
        setQr(result);explain('请用网易云音乐 App 扫码')
      }
    }catch(e){if(ticket===session.current)explain(method==='web'&&messageOf(e)===neteaseMessages.login?
      '未确认官网登录状态，请先登录内置官网，或使用扫码连接。':messageOf(e))}
    finally{if(ticket===session.current)mark('idle')}
  }
  async function playAll(){
    if(!selected || busy)return
    const ticket=++epoch.current
    const intent=useStore.getState().current
    setBusy(true);explain('')
    let rows=songs, n=page, next=more, skipped=missing
    showProgress(rows.length)
    try {
      while(next){
        if(n>=500)throw Error()
        const r=await request(selected,++n)
        if(ticket!==epoch.current)return
        const combined=merge(rows,r.songs,s=>s.key)
        if(combined.length===rows.length&&!r.unavailable&&r.more)throw Error()
        rows=combined;next=r.more;skipped+=r.unavailable||0
        tracks(rows);setPage(n);setMore(next);unavailable(skipped);showProgress(rows.length)
      }
      if(ticket!==epoch.current || !rows.length || useStore.getState().current?.key!==intent?.key)return
      if(skipped)toast('有 '+skipped+' 条不可用，保留其余曲目的原顺序')
      void useStore.getState().play(rows[0],rows)
    }catch(e){if(ticket===epoch.current)explain(messageOf(e))}
    finally{if(ticket===epoch.current){showProgress(undefined);setBusy(false)}}
  }
  const disconnect=async()=>{
    ++session.current;reset()
    try{await api.logout();explain('');toast('已断开网易云连接')}catch{explain('请稍后重试断开连接')}
  }

  if(phase==='checking')return <div role="status" className="empty"><LoaderCircle className="spin"/>正在向网易云核验账号…</div>
  if(!account.connected)return <section className="cloud-view page">
    <div className="page-head"><div><span className="eyebrow">NETEASE MUSIC</span><h1>我的网易云</h1></div></div>
    <div className="cloud-welcome">
      <div className="cloud-intro"><span className="cloud-symbol"><Cloud/></span>
        <h2>在聆里听你的歌单</h2>
        <p>连接后可以打开喜欢的音乐、创建和收藏的歌单、音乐云盘。在线播放和下载分别检查账号权限。</p>
        <div className="cloud-commands"><button disabled={phase==='connecting'} className="mini-btn primary ncm-scan" onClick={()=>void connect('qr')}>
          <QrCode/>{qr?'刷新二维码':'扫码连接'}</button>
          <button className="mini-btn ncm-web" disabled={phase==='connecting'} onClick={()=>void connect('web')}>连接已登录的官网</button></div>
        <p className="cloud-detail">已经登录内置官网？点击上方连接按钮验证。也可以直接扫码，不用粘贴 Cookie。</p>
        <OfficialButton target={{site:'wy'}}/>
      </div>
      <div className="cloud-code" aria-live="polite">
        {phase==='connecting'?<LoaderCircle className="spin"/>:qr?<img src={qr.image} draggable={false} alt="网易云音乐登录二维码"/>:<QrCode size={74} strokeWidth={1.25}/>}
        <b>{phase==='connecting'?'正在连接…':note||'扫码后在手机确认'}</b>
        {qr&&<><small>剩余 {remaining} 秒 · 切换页面会取消本次扫码</small><button className="mini-btn" onClick={()=>{setQr(undefined);explain('')}}>取消扫码</button></>}
      </div>
    </div>
    <p className="hint"><ShieldCheck size={15}/> 使用 NeteaseCloudMusicApi-Restored。凭据由本机管理，不传递给社区脚本。</p>
  </section>

  const visibleLists=lists.filter(v=>filter==='all'||(filter==='saved'?v.subscribed:!v.subscribed))
  const shown=needle?songs.filter(s=>(s.name+' '+s.artist+' '+s.album).toLowerCase().includes(needle.trim().toLowerCase())):songs
  return <section className="cloud-view page">
    <header className="cloud-account">
      <Artwork src={account.avatar} fallback={<UserRound/>}/>
      <div><h2>{account.nickname}</h2><p>{phase==='offline'?'会话待验证':account.method==='qr'?'扫码授权':'官网会话'} · {account.persistent?'系统加密保存':'仅本次运行'}</p></div>
      <div className="spacer"/><button className="icon-btn" title="重新验证登录并刷新" onClick={()=>void verify(true)}><RefreshCw/></button>
      <button className="mini-btn ncm-disconnect" onClick={()=>void disconnect()}><LogOut/>断开</button>
    </header>
    {phase==='offline'?<div className="empty"><WifiOff/>{note}<button className="mini-btn" onClick={()=>void verify(true)}>重新验证</button></div>:<>
      <form className="cloud-search" onSubmit={e=>{e.preventDefault();if(query.trim())void load({title:query.trim()})}}>
        <Search size={16}/><input aria-label="在网易云搜索" maxLength={140} placeholder="只在网易云曲库中搜索" value={query} onChange={e=>setQuery(e.target.value)}/>
        <button className="mini-btn primary" disabled={!query.trim()}>搜索</button>
      </form>
      <div className="cloud-links">
        <button aria-pressed={!selected} onClick={()=>void load()}><Library/>我的歌单</button>
        <button aria-pressed={selected?.id==='liked'} onClick={()=>void load({id:'liked',title:'喜欢的音乐'})}><Heart/>喜欢的音乐</button>
        <button aria-pressed={selected?.id==='cloud'} onClick={()=>void load({id:'cloud',title:'音乐云盘'})}><Cloud/>音乐云盘</button>
      </div>
      {note&&<div className="issue">{note}<button onClick={()=>void load(selected,1,true)}>重试</button></div>}
      {selected?<><div className="cloud-detail-head">
        <button className="icon-btn" title="返回歌单" onClick={()=>void load()}><ArrowLeft/></button>
        {selected.cover&&<Artwork src={selected.cover}/>}
        <div><h2>{selected.id?selected.title:'“'+selected.title+'”'}</h2><small>已载入 {songs.length}{total!==undefined?' / '+total:''} 首{missing?' · '+missing+' 条不可用':''}</small></div>
        <div className="spacer"/>
        {progress!==undefined?<button className="mini-btn" onClick={()=>{epoch.current++;showProgress(undefined);setBusy(false)}}><X/>停止载入 · {progress}</button>:
          <button className="mini-btn primary play-all" disabled={busy||!songs.length} onClick={()=>void playAll()}><Play fill="currentColor"/>播放全部</button>}
      </div>
      {!!songs.length&&<div className="collection-commands"><button className="mini-btn" onClick={()=>useStore.setState({playlistAction:{kind:'save',songs:shown,keyword:selected.title}})} disabled={!shown.length}><FolderHeart/>保存已显示曲目</button>
        <div className="spacer"/><label className="filter-search"><Search size={15}/><input placeholder="筛选已载入曲目" value={needle} onChange={e=>setNeedle(e.target.value)}/></label></div>}
      {shown.length?<SongTable songs={shown}/>:!busy&&!note&&<div className="empty">暂无匹配的曲目</div>}</>:
      <><div className="section-head"><h2>我的歌单</h2><div className="tabs">{(['all','owned','saved'] as const).map((k,i)=>
        <button key={k} onClick={()=>filterLists(k)} aria-pressed={filter===k}>{['全部','我创建的','我收藏的'][i]}</button>)}</div></div>
      <div className="cloud-lists collection-grid">{visibleLists.map((v,i)=><button key={v.id} className={'playlist-tile tone-'+i%5} onClick={()=>void load({id:v.id,title:v.name,cover:v.cover})}>
        <span className="tile-cover"><Artwork src={v.cover} fallback={<span className="art-initial">{Array.from(v.name)[0]}</span>}/></span>
        <strong className="truncate">{v.name}</strong><small>{v.size} 首 {v.subscribed?' · 已收藏':''}</small></button>)}</div>
      {!visibleLists.length&&!busy&&!note&&<div className="empty">暂无歌单</div>}</>}
      {busy&&progress===undefined&&<div className="empty"><LoaderCircle className="spin"/>正在读取…</div>}
      {more&&!busy&&<button className="mini-btn more" onClick={()=>void load(selected,page+1)}>继续载入 <ArrowRight/></button>}
    </>}
  </section>
}
