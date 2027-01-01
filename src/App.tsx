import { useEffect, useState } from 'react'
import { AudioLines, Captions, Cloud, Disc3, Download, FolderInput, Heart, History, ListMusic, Minus, Music2, Plus, Radio, Search, Settings2, Square, X } from 'lucide-react'
import { useStore, type View } from './stores/store'
import { useSession } from './desk/useSession'
import { usePerformance } from './desk/usePerformance'
import { Stage, ShowSettings } from './desk/Stage'
import { Library, SearchPage, Downloads } from './desk/Library'
import { Preferences } from './desk/Preferences'
import { Transport } from './desk/Transport'
import { Mark } from './desk/Sleeve'
import { NetEaseView } from './views/NetEaseView'
import { PlaylistEditor } from './components/PlaylistEditor'

const destinations:[View,string,typeof Disc3][]=[
  ['stage','正在播放',AudioLines],['library','本地曲库',Disc3],['netease','我的网易云',Cloud],
  ['favorites','我的收藏',Heart],['recent','最近播放',History],['downloads','下载管理',Download]
]
function Rail(){
  const {view,playlist,playlists,setView,fullPlayer}=useStore()
  function nav([v,name,Icon]:[View,string,typeof Disc3]){
    const active=(fullPlayer?'stage':view)===v
    return <button className={'nav-item'+(active?' selected':'')} key={v} aria-current={active?'page':undefined} data-view={v} onClick={()=>setView(v)}>
      <Icon/>{name}</button>
  }
  const custom=playlists.filter(p=>p.id!=='lisn-favorites')
  const create=()=>useStore.setState({playlistAction:{kind:'create'}})
  const importList=()=>useStore.setState({playlistAction:{kind:'import'}})
  return <aside className="rail">
    <div className="brand"><Mark/><span>聆</span><b>LISN</b></div>
    <nav>{destinations.map(nav)}</nav>
    <div className="rail-label">歌单<div className="spacer"/><button title="导入歌单" onClick={importList}><FolderInput size={15}/></button><button title="新建歌单" onClick={create}><Plus size={17}/></button></div>
    <div className="playlist-nav">
      {custom.length===0&&<button className="nav-item create" onClick={create}><ListMusic/>新建歌单</button>}
      {custom.map(p=><button key={p.id} className={'nav-item'+(view==='playlist'&&playlist?.kind==='custom'&&playlist.id===p.id?' selected':'')}
        title={p.name} onClick={()=>useStore.setState({view:'playlist',playlist:{kind:'custom',id:p.id},queueOpen:false,fullPlayer:false})}>
        <Music2/><span className="truncate">{p.name}</span><small>{p.songs.length}</small></button>)}
    </div>
    <nav className="rail-bottom">{nav(['lyrics','桌面演出',Captions])}{nav(['sources','音源与账号',Radio])}{nav(['settings','设置',Settings2])}</nav>
  </aside>
}
function Header(){
  const {setView,view,keyword}=useStore()
  const [text,set]=useState(keyword)
  useEffect(()=>{if(view==='search')set(keyword)},[keyword])
  return <header className="titlebar">
    <form className="top-search" onSubmit={e=>{e.preventDefault();setView('search');if(text.trim())void useStore.getState().doSearch(text)}}>
      <button title="在线搜索" type="submit"><Search size={17}/></button>
      <input type="search" placeholder="搜索歌曲、歌手或专辑" aria-label="搜索歌曲、歌手或专辑" value={text} maxLength={150} onChange={e=>set(e.target.value)}/>
      {!text&&<kbd>Ctrl K</kbd>}
    </form>
    <div className="spacer"/>
    <button className={'now-link'+(view==='stage'?' current':'')} title="打开播放台" onClick={()=>setView('stage')}>
      <span className="signal"><i/><i/><i/><i/></span>播放台
    </button>
    <div className="win-controls">
      <button title="最小化" onClick={()=>window.glass.minimize()}><Minus/></button>
      <button title="最大化或还原" onClick={()=>window.glass.maximize()}><Square/></button>
      <button title="关闭到托盘" onClick={()=>window.glass.close()}><X/></button>
    </div>
  </header>
}

export function App(){
  useSession()
  const show=usePerformance()
  const {view,fullPlayer,toast,playlist,playing}=useStore()
  const [cloudOpened,keepCloud]=useState(false)
  useEffect(()=>{if(view==='netease')keepCloud(true)},[view])
  const route=fullPlayer?'stage':view
  const selected=playlist?.kind==='custom'?playlist.id:''
  return <div className={'studio'+(playing?' running':'')}>
    <Rail/><Header/>
    {(cloudOpened||view==='netease')&&<main className="workspace" hidden={route!=='netease'}><NetEaseView visible={route==='netease'}/></main>}
    {route!=='netease'&&<main className="workspace" key={route+selected}>
      {route==='stage'?<Stage show={show}/>:route==='lyrics'?<ShowSettings show={show}/>:
       route==='search'?<SearchPage/>:route==='downloads'?<Downloads/>:
       route==='settings'||route==='sources'?<Preferences sourcesOnly={route==='sources'}/>:
       <Library view={route==='discover'?'library':route}/>}
    </main>}
    <Transport show={show}/>
    <PlaylistEditor/>
    {toast&&<div className="notice" role="status" key={toast.id}>{toast.msg}</div>}
  </div>
}
