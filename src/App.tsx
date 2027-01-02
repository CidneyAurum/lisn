import {useEffect,useRef,useState} from 'react'
import { ArrowLeft, ArrowRight, ChevronDown, Download, Minus, Radio, Search, Settings2, Square, X } from 'lucide-react'
import {useStore,type View} from './stores/store'
import {useSession} from './desk/useSession'
import {usePerformance} from './desk/usePerformance'
import {Stage,ShowSettings} from './desk/Stage'
import {Library,SearchPage,Downloads} from './desk/Library'
import {Home,Shelf} from './desk/Home'
import {Preferences} from './desk/Preferences'
import {Deck,FocusBar} from './desk/Transport'
import {NetEaseView} from './views/NetEaseView'
import {ServerView} from './views/ServerView'
import {PlaylistEditor} from './components/PlaylistEditor'
import type {CatalogScope} from '../shared/collections'
import icon from '../build/icon.png'

const sections:[View,string][]=[['home','音乐馆'],['shelf','我的音乐'],['netease','网易云'],['lyrics','歌词演出']]
const scopes:[CatalogScope,string][]=[['all','综合'],['local','本地'],['netease','网易云'],['audius','Audius'],['navidrome','私人曲库']]

function SearchBox(){
  const s=useStore()
  const [value,setValue]=useState(s.keyword)
  const [scope,setScope]=useState<CatalogScope>(s.scope)
  const [open,setOpen]=useState(false)
  const root=useRef<HTMLFormElement>(null)
  useEffect(()=>{if(s.view==='search'){setValue(s.keyword);setScope(s.scope)}},[s.view,s.keyword,s.scope])
  useEffect(()=>{
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false)}
    document.addEventListener('pointerdown',outside)
    return ()=>document.removeEventListener('pointerdown',outside)
  },[])
  function submit(q:string){
    setOpen(false)
    s.setView('search')
    if(q.trim())void s.doSearch(q.trim(),scope)
    else useStore.setState({scope,keyword:'',results:[],searched:false,searchError:null})
  }
  return <form ref={root} className="top-search" role="search" onSubmit={e=>{e.preventDefault();submit(value)}}
    onKeyDown={e=>{if(e.key==='Escape'){setOpen(false);root.current?.querySelector('input')?.blur()}}}>
    <button type="submit" title="搜索"><Search size={17}/></button>
    <input type="search" aria-label="搜索歌曲、歌手或专辑" placeholder="搜索歌曲、歌手或专辑" value={value}
      onChange={e=>setValue(e.target.value)} onFocus={()=>setOpen(true)} maxLength={150}/>
    <label className="scope">{scopes.find(x=>x[0]===scope)?.[1]}<ChevronDown size={13}/>
      <select aria-label="搜索范围" value={scope} onChange={e=>{setScope(e.target.value as CatalogScope);setOpen(true);root.current?.querySelector('input')?.focus()}}>
        {scopes.map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    {open&&<div className="search-pop">
      <div><b>搜索范围</b><kbd>Ctrl K</kbd></div>
      <div className="scope-choices">{scopes.map(([key,title])=><button type="button" key={key} aria-pressed={key===scope}
        onClick={()=>{setScope(key);root.current?.querySelector('input')?.focus()}}>{title}</button>)}</div>
      {s.searchHistory.length>0&&<><div><b>最近搜索</b><button type="button" onClick={s.clearSearchHistory}>清空</button></div>
        {s.searchHistory.slice(0,6).map(q=><button key={q} type="button" className="history-query" onClick={()=>submit(q)}><Search size={14}/>{q}</button>)}</>}
      {!s.searchHistory.length&&<p>输入关键词后按 Enter。综合搜索只查询已启用的公共目录。</p>}
    </div>}
  </form>
}
function Header(){
  const {view,navIndex,navTrail,go,setView,fullPlayer,setFullPlayer,downloads}=useStore()
  const section=['playlists','playlist','favorites','recent','library','downloads','server'].includes(view)?'shelf':view
  return <header className={'titlebar'+(fullPlayer?' focus-title':'')}>
    <button className="brand" onClick={()=>setView('home')} title="聆 LISN · 音乐馆">
      <img src={icon} alt=""/><span>聆</span><b>LISN</b>
    </button>
    {fullPlayer?<button className="collapse" title="收起沉浸播放" onClick={()=>setFullPlayer(false)}><ChevronDown size={20}/>返回浏览</button>:<>
      <div className="history-nav"><button className="icon-btn" title="后退" disabled={navIndex<=0} onClick={()=>go(-1)}><ArrowLeft/></button>
        <button className="icon-btn" title="前进" disabled={navIndex===navTrail.length-1} onClick={()=>go(1)}><ArrowRight/></button></div>
      <nav>{sections.map(([item,text])=><button key={item} aria-current={item===section?'page':undefined} data-view={item} onClick={()=>setView(item)}>{text}</button>)}</nav>
      <SearchBox/>
    </>}
    <div className="spacer"/>
    <div className="tools">
      {!fullPlayer&&<button className="icon-btn" title="下载管理" data-view="downloads" onClick={()=>setView('downloads')}><Download/>{downloads.some(x=>x.status==='downloading')&&<i/>}</button>}
      <button className="icon-btn" aria-pressed={view==='sources'&&!fullPlayer} title="音源与账号" data-view="sources" onClick={()=>setView('sources')}><Radio/><span>音源</span></button>
      <button className="icon-btn" aria-pressed={view==='settings'&&!fullPlayer} title="设置" data-view="settings" onClick={()=>setView('settings')}><Settings2/></button>
    </div>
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
  const id=playlist?.kind==='custom'?playlist.id:''
  return <div className={'lisn'+(playing?' running':'')+(fullPlayer?' in-focus':'')}>
    <Header/>
    <div className="browser-frame" hidden={fullPlayer}>
      {(cloudOpened||view==='netease')&&<main className="workspace" hidden={view!=='netease'}><NetEaseView visible={!fullPlayer&&view==='netease'}/></main>}
      {view!=='netease'&&<main className="workspace" key={view+id}>
        {view==='home'||view==='discover'?<Home show={show}/>:view==='shelf'?<Shelf/>:
          view==='lyrics'?<ShowSettings show={show}/>:view==='search'?<SearchPage/>:
          view==='server'?<ServerView/>:view==='downloads'?<Downloads/>:
          view==='settings'||view==='sources'?<Preferences sourcesOnly={view==='sources'}/>:
          <Library view={view}/>}
      </main>}
      <Deck show={show}/>
    </div>
    {fullPlayer&&<div className="focus-frame"><Stage show={show}/><FocusBar show={show}/></div>}
    <PlaylistEditor/>
    {toast&&<div className="notice" role="status" key={toast.id}>{toast.msg}</div>}
  </div>
}
