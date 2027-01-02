import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,FolderSync,HardDrive,KeyRound,LoaderCircle,LogOut,Play,RefreshCw,Search,ShieldCheck} from 'lucide-react'
import {catalogIssues,type NavList,type NavStatus} from '../../shared/collections'
import {useStore} from '../stores/store'
import type {Song} from '../types'
import {SongTable} from '../components/SongTable'
import {PageHeading} from '../desk/Library'

function issue(err:unknown){return Object.values(catalogIssues).find(v=>String(err).includes(v))??catalogIssues.unavailable}
export function ServerView(){
  const api=window.glass.collections
  const [status,setStatus]=useState<NavStatus>()
  const [note,setNote]=useState(''),[pending,busy]=useState(false)
  const [user,setUser]=useState(false)
  const [lists,showLists]=useState<NavList[]>([]),[songs,showSongs]=useState<Song[]>([])
  const [query,setQuery]=useState(''),[selected,pick]=useState<NavList>()
  const [page,setPage]=useState(1),[more,setMore]=useState(false)
  const epoch=useRef(0)
  const s=useStore.getState()
  async function open(list?:NavList,filter='',at=1){
    const id=++epoch.current
    setNote('');busy(true);pick(list);showSongs([]);setMore(false);setPage(at);setQuery(filter)
    try{
      if(list) {
        const items=await api.playlist(list.id)
        if(id===epoch.current)showSongs(items)
      }else{
        if(at===1&&!filter)void api.playlists().then(v=>{if(id===epoch.current)showLists(v)}).catch(()=>{})
        const data=await api.browse(filter,at)
        if(id===epoch.current){showSongs(data.songs);setMore(data.hasMore)}
      }
    }catch(e){if(id===epoch.current)setNote(issue(e))}
    finally{if(id===epoch.current)busy(false)}
  }
  async function load(check=false){
    const id=++epoch.current
    busy(true);setNote('')
    try{
      const info=await api.state()
      if(id!==epoch.current)return
      setStatus(info)
      if(!info.connected)return
      const next=check||!info.checked?await api.check():info
      if(id!==epoch.current)return
      setStatus(next);await open()
    }catch(e){if(id===epoch.current)setNote(issue(e))}
    finally{if(id===epoch.current)busy(false)}
  }
  useEffect(()=>{void load();return ()=>{epoch.current++}},[])
  const connect=async(form:HTMLFormElement)=>{
    const data=new FormData(form), field=(k:string)=>String(data.get(k)||'')
    const id=++epoch.current
    const secret=form.querySelector<HTMLInputElement>('[name=secret]')!
    secret.value=''
    busy(true);setNote('')
    try{
      const next=await api.connect({base:field('address').trim(),username:field('username').trim(),mode:user?'password':'apiKey',
        secret:field('secret'),remember:data.has('remember'),match:data.has('match'),matchAccount:data.has('matchAccount')})
      if(id!==epoch.current)return
      setStatus(next);await open()
    }catch(e){if(epoch.current===id)setNote(issue(e))}
    finally{if(epoch.current===id)busy(false)}
  }
  return <section className="page server">
    <PageHeading kicker="NAVIDROME" title="私人曲库">
      {status?.connected&&<>
        <button className="icon-btn" title="重新验证服务器" disabled={pending} onClick={()=>void load(true)}><RefreshCw/></button>
        <button className="mini-btn" onClick={async()=>{
          epoch.current++;await api.disconnect();setStatus({connected:false});showSongs([]);showLists([])
          busy(false);setNote('');pick(undefined);s.showToast('已断开，凭据已移除')
        }}><LogOut/>断开</button></>}
    </PageHeading>
    {note&&<div className="issue" role="alert">{note}</div>}
    {!status?.connected?<div className="login-panel">
      <div><HardDrive size={34}/><h2>接入自己的音乐服务器</h2><p>用 Navidrome 的播放器密钥或账号连接，搜索音乐、浏览歌单并直接串流。</p>
        <p><ShieldCheck size={16}/> 凭据只交给所选服务器。勾选保存后优先使用系统加密，不可用时仅本次生效。</p></div>
      <form className="credentials" autoComplete="off" onSubmit={e=>{e.preventDefault();void connect(e.currentTarget)}}>
        <label>服务器地址<input required name="address" type="url" autoComplete="off" placeholder="https://music.example.com"/></label>
        <div className="segments"><button type="button" aria-pressed={!user} onClick={()=>setUser(false)}>播放器密钥</button>
          <button type="button" aria-pressed={user} onClick={()=>setUser(true)}>用户名和密码</button></div>
        {user&&<label>用户名<input required name="username" autoComplete="off"/></label>}
        <label>{user?'密码':'API 密钥'}<input key={String(user)} type="password" autoComplete="off" name="secret" required/></label>
        <label className="checkbox"><input type="checkbox" name="match"/>允许将公开曲目名称和歌手发往此服务器进行同曲匹配</label>
        <label className="checkbox"><input type="checkbox" name="matchAccount"/>网易云暂时不可用时，允许将本曲歌名和歌手发到此服务器查找同版录音</label>
        <label className="checkbox"><input type="checkbox" name="remember"/>在此设备记住连接</label>
        <button className="mini-btn primary" disabled={pending}>{pending?<LoaderCircle className="spin"/>:<KeyRound/>}验证并连接</button>
      </form>
    </div>:<>
      <p className="hint">{status.host} · {status.saved?'已加密保存':'仅本次连接'} · 公开曲目匹配{status.match?'已开启':'已关闭'} · 网易云匹配{status.matchAccount?'已开启':'已关闭'}</p>
      <form className="cloud-search" onSubmit={e=>{e.preventDefault();void open(undefined,String(new FormData(e.currentTarget).get('q')||'').trim())}}>
        <Search size={17}/><input name="q" placeholder="仅搜索私人曲库" maxLength={160}/>
        <button className="mini-btn primary" type="submit" disabled={pending}>搜索</button>
      </form>
      {!selected && !query && !!lists.length&&<div className="scope-choices">{lists.map(v=><button key={v.id} onClick={()=>void open(v)}>{v.name} · {v.count}</button>)}</div>}
      <div className="section-head">
        {(selected||query)&&<button className="icon-btn" onClick={()=>void open()} title="返回曲库"><ArrowLeft/></button>}
        <h2>{selected?.name || query || '曲目'}</h2><div className="spacer"/>
        {!!songs.length&&<button className="mini-btn primary" onClick={()=>void s.play(songs[0],songs)}><Play/>播放{selected?'歌单':'本页'}</button>}
      </div>
      {pending?<div className="empty"><FolderSync className="spin"/>正在读取曲库</div>:songs.length?<SongTable songs={songs}/>:<p className="hint">没有可显示的曲目</p>}
      {(page>1||more)&&<div className="cloud-pages"><button disabled={pending||page<=1} onClick={()=>void open(undefined,query,page-1)}>上一页</button>
        <span>第 {page} 页</span><button disabled={pending||!more} onClick={()=>void open(undefined,query,page+1)}>下一页</button></div>}
    </>}
  </section>
}
