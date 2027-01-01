import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Cloud, LoaderCircle, LogOut, Play, QrCode, RefreshCw, Search } from 'lucide-react'
import type { CloudList, NetEaseQR, NetEaseState } from '../../shared/netease'
import { neteaseMessages } from '../../shared/netease'
import { useStore } from '../stores/store'
import { OfficialButton } from '../components/OfficialAccounts'
import { Artwork } from '../components/Artwork'
import { SongTable } from '../components/SongTable'
import type { Song } from '../types'

function messageOf(error: unknown) {
  return Object.values(neteaseMessages).find(v => String(error).includes(v)) ?? neteaseMessages.offline
}
const empty: NetEaseState = { connected:false }

export function NetEaseView({visible=true}:{visible?:boolean}={}) {
  const [account, setAccount] = useState<NetEaseState>(empty)
  const [qr, setQr] = useState<NetEaseQR>()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [keyword, setKeyword] = useState('')
  const [lists, setLists] = useState<CloudList[]>([])
  const [songs, setSongs] = useState<Song[]>([])
  const [detail, setDetail] = useState<{id?:string;title:string}>()
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  const epoch = useRef(0)
  const alive = useRef(false)
  const api = window.glass.netease

  const read = async (target?:typeof detail, at=1) => {
    const id=++epoch.current
    setBusy(true); setNote(''); setDetail(target); setPage(at); setMore(false); setSongs([]); setLists([])
    try {
      if (target) {
        const data=target.id ? await api.songs(target.id, at) : await api.search(target.title, at)
        if(id!==epoch.current)return
        setSongs(data.songs);setMore(data.more)
      } else {
        const data=await api.playlists(at)
        if(id!==epoch.current)return
        setLists(data.lists);setMore(data.more)
      }
    } catch(e) { if(id===epoch.current)setNote(messageOf(e)) }
    finally { if(id===epoch.current)setBusy(false) }
  }

  useEffect(()=>{
    alive.current=true
    let current=true,changed=false
    const update = (state: NetEaseState) => {
      if(!current)return
      ++epoch.current
      setAccount(state);setNote('');setQr(undefined);setBusy(false)
      setKeyword('');setLists([]);setSongs([]);setDetail(undefined)
      if (state.connected) void read()
      else void useStore.getState().refreshSettings()
    }
    const unsubscribe=api.onChange(s=>{changed=true;update(s)})
    void api.state().then(s=>{if(!changed)update(s)}).catch(()=>setNote(neteaseMessages.offline))
    return ()=>{ current=false;alive.current=false;epoch.current++;unsubscribe() }
  },[api])

  useEffect(()=>{
    if (!qr) return
    let active=true, timer:ReturnType<typeof setTimeout>
    const poll=async()=>{
      if(!active)return
      if(Date.now()>=qr.expiresAt){ setQr(undefined);setNote(neteaseMessages.expired);return }
      try {
        const result=await api.poll(qr.id)
        if (!active || result==='connected')return
        if(result==='expired'){setQr(undefined);setNote(neteaseMessages.expired);return}
        setNote(result==='confirm'?'请在手机上确认登录':'请用网易云音乐 App 扫码')
      } catch(e) { if(active)setNote(messageOf(e)) }
      if(active)timer=setTimeout(poll,2600)
    }
    timer=setTimeout(poll,2200)
    return ()=>{active=false;clearTimeout(timer);void api.cancel(qr.id).catch(()=>{})}
  },[qr,api])

  useEffect(()=>{
    if(!visible && qr) { setQr(undefined);setNote('') }
  },[visible,qr])
  async function connect(type:'qr'|'web') {
    const id=++epoch.current
    setBusy(true); setNote('');setQr(undefined)
    try {
      if(type==='web')await api.useWebsite()
      else {
        const code=await api.begin()
        if(!alive.current || epoch.current!==id) {void api.cancel(code.id);return}
        setQr(code);setNote('请用网易云音乐 App 扫码')
      }
    } catch(e) {
      if(alive.current && id===epoch.current) setNote(type==='web'?
        '未确认官网登录状态，请先登录官网窗口，或改用扫码连接。':messageOf(e))
    } finally {if(alive.current && id===epoch.current)setBusy(false)}
  }

  const show=useStore(s=>s.showToast)
  const openSources=useStore(s=>s.setView)
  if (!account.connected) return <section className="cloud-view">
    <h1>我的网易云</h1>
    <div className="cloud-welcome">
      <div className="cloud-intro">
        <span className="cloud-symbol"><Cloud size={30}/></span>
        <h2>把你的歌单带到聆</h2>
        <p>连接后可浏览歌单、搜索、播放，并在账号有下载权限时保存歌曲。登录只用于网易云，不向第三方音源传递凭据。</p>
        <div className="cloud-commands">
          <button className="mini-btn primary ncm-scan" disabled={busy} onClick={()=>void connect('qr')}><QrCode size={16}/>{qr?'刷新二维码':'扫码连接'}</button>
          <button className="mini-btn ncm-web" disabled={busy} onClick={()=>void connect('web')}>连接已登录的官网</button>
        </div>
        <p className="cloud-detail">使用官网会话时，聆会通过内置官网窗口向网易云核验账号。未在该窗口登录时，请先打开官网或直接扫码。</p>
        <OfficialButton target={{site:'wy'}}/>
      </div>
      <div className="cloud-code" aria-live="polite">
        {busy ? <LoaderCircle size={28} className="spin"/> : qr
          ? <img src={qr.image} alt="网易云账号授权二维码" draggable={false} />
          : <Cloud size={68} strokeWidth={1.25}/>}
        <strong>{busy?'正在连接网易云…':note||'仅在你的设备上完成登录'}</strong>
        {qr && <button className="mini-btn" onClick={()=>{setQr(undefined);setNote('')}}>取消扫码</button>}
      </div>
    </div>
    <p className="cloud-help">接口来自 NeteaseCloudMusicApi-Restored。实际曲库、音质和下载权限以平台返回为准。请勿分享二维码、密码或登录信息。</p>
  </section>

  return <section className="cloud-view">
    <div className="cloud-account">
      <div><h1>{account.nickname}</h1>
        <p>网易云已连接 · {account.method==='qr'?'扫码授权':'官网会话'}{account.persistent?'':' · 仅本次运行有效'}</p>
      </div>
      <div className="spacer"/>
      <button className="mini-btn" onClick={()=>openSources('sources')}>音源中心</button>
      <button className="mini-btn ncm-disconnect" onClick={async()=>{
        try {await api.logout();show('已断开网易云连接')} catch {show('断开失败，请重试')}
      }}><LogOut size={15}/>断开连接</button>
    </div>
    <form className="cloud-search" onSubmit={e=>{e.preventDefault();const q=keyword.trim();if(q)void read({title:q})}}>
      <Search size={17}/><input aria-label="在网易云搜索" value={keyword} maxLength={120} placeholder="搜索网易云歌曲、歌手" onChange={e=>setKeyword(e.target.value)}/>
      <button className="mini-btn primary" type="submit" disabled={!keyword.trim()}>搜索</button>
    </form>
    <div className="cloud-account">
      {detail && <button className="icon-btn" aria-label="返回我的歌单" onClick={()=>void read()}><ArrowLeft size={17}/></button>}
      <h2>{detail?.title||'我的歌单'}</h2>
      <button className="icon-btn" title="刷新" disabled={busy} onClick={()=>void read(detail,page)}><RefreshCw size={16}/></button>
      <div className="spacer"/>
      {songs.length>0 && <button className="mini-btn primary" onClick={()=>void useStore.getState().play(songs[0],songs)}><Play size={14}/>播放本页</button>}
    </div>
    {busy?<div className="empty-state"><LoaderCircle size={22} className="spin"/></div>:note ?
      <div className="empty-state" role="alert">{note}<button className="mini-btn" onClick={()=>void read(detail,page)}>重试</button></div>
      : detail ? songs.length?<SongTable songs={songs}/>:<div className="empty-state">本页没有匹配的歌曲</div>
      : lists.length?<div className="cloud-lists">{lists.map(item=><button key={item.id} className="playlist-tile" onClick={()=>void read(item.id?{id:item.id,title:item.name}:undefined)}>
          <span className="tile-cover"><Artwork src={item.cover}/></span>
          <span><strong>{item.name}</strong><small>{item.size} 首</small></span>
        </button>)}</div>:<div className="empty-state">本页暂无歌单</div>}
    {(more || page>1) && <div className="cloud-pages">
      <button className="mini-btn" disabled={busy||page<=1} onClick={()=>void read(detail,page-1)}><ChevronLeft size={15}/>上一页</button>
      <span>第 {page} 页</span>
      <button className="mini-btn" disabled={busy||!more} onClick={()=>void read(detail,page+1)}>下一页<ChevronRight size={15}/></button>
    </div>}
  </section>
}
