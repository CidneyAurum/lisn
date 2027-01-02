import {useMemo,useState} from 'react'
import {ArrowRight, ArrowUpRight, AudioLines, Cloud, Disc3, FolderInput, FolderOpen, FolderPlus, Heart, Headphones, History, LibraryBig, ListMusic, Pause, Play, Plus, Server} from 'lucide-react'
import {useStore,type View} from '../stores/store'
import {SongTable} from '../components/SongTable'
import {Artwork} from '../components/Artwork'
import {chooseMusic,localSong} from './useSession'
import type {Show} from './usePerformance'
import type {Song,UserPlaylist} from '../types'
import {PageHeading} from './Library'

export function CollectionCard({playlist,index=0}:{playlist:UserPlaylist;index?:number}){
  const title=playlist.name
  const pictures=playlist.songs.filter(row=>row.picUrl||row.key.startsWith('local:')).slice(0,4)
  const fallback=<span className="art-initial">{Array.from(title)[0]||'聆'}</span>
  const open=()=>useStore.getState().openList(playlist.id)
  const play=()=>{if(playlist.songs.length)void useStore.getState().play(playlist.songs[0],playlist.songs);else open()}
  return <div className={'collection-card tone-'+index%5}>
    <button className="card-cover" onClick={open} title={'打开 '+title}>
      {playlist.cover?<Artwork src={playlist.cover} fallback={fallback}/>:
        pictures.length>=4?<span className="mosaic">{pictures.map((s,i)=><Artwork key={i} song={s} fallback={fallback}/>)}</span>:
        pictures.length?<Artwork song={pictures[0]} fallback={fallback}/>:fallback}
    </button>
    <button className="quick-play" title={'播放 '+title} onClick={play}><Play size={16} fill="currentColor"/></button>
    <button className="cover-link" onClick={open}><strong className="truncate">{title}</strong><small>{playlist.songs.length} 首</small></button>
  </div>
}
export function Shortcuts(){
  const s=useStore(),fav=s.playlists.find(p=>p.id==='lisn-favorites')
  const cards:[View,typeof Heart,string,number][]=[
    ['favorites',Heart,'我的收藏',fav?.songs.length??0],['recent',History,'最近播放',s.recent.length],
    ['library',Disc3,'本地曲库',s.library?.files.length??0],['shelf',ListMusic,'我的歌单',s.playlists.filter(p=>p.id!=='lisn-favorites').length]]
  return <div className="quick-links">{cards.map(([id,Icon,label,count])=>
    <button key={id} data-view={id} onClick={()=>s.setView(id)}><i><Icon size={20}/></i><span>{label}<small>{count}{id==='shelf'?' 个歌单':' 首歌曲'}</small></span></button>)}</div>
}
export function Home({show}:{show:Show}){
  const s=useStore()
  const last=s.current??s.recent[0]
  const entries=s.playlists.filter(p=>p.id!=='lisn-favorites')
  const locals=useMemo(()=>(s.library?.files??[]).map(localSong),[s.library])
  const favourites=s.playlists.find(p=>p.id==='lisn-favorites')?.songs??[]
  const picks=s.recent.length?s.recent:locals.length?locals:favourites
  const label=s.recent.length?'最近听过':locals.length?'本地音乐':'我的收藏'
  function resume(){
    if(s.current)void s.togglePlay()
    else if(last)void s.play(last,s.recent)
    else void chooseMusic('files')
  }
  function search(){s.setView('search');requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.top-search input')?.focus())}
  const create=()=>useStore.setState({playlistAction:{kind:'create'}})
  return <section className="home page">
    <div className="hero">
      <div className="hero-intro">
        <span className="hero-caption"><span className="signal"><i/><i/><i/><i/><i/></span>{last?'接着听':'聆 · 音乐馆'}</span>
        <h1 title={last?.name}>{last?.name||'听见此刻'}</h1>
        <p>{last?[last.artist,last.album].filter(Boolean).join(' · '):'从你的曲库、歌单或一首新歌开始。'}</p>
        <div className="hero-actions">
          <button className={'mini-btn primary'+(last?'':' open-file')} onClick={resume}>
            {last?s.playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>:<FolderOpen/>}
            {last?s.playing?'暂停':s.loading?'停止加载':'继续播放':'打开音乐'}
          </button>
          {last?<button className="hero-alt" title="进入沉浸播放" onClick={()=>s.setFullPlayer(true)}><Headphones/>沉浸播放</button>:
            <button className="hero-alt" title="网易云音乐" onClick={()=>s.setView('netease')}><Cloud/>连接网易云</button>}
        </div>
      </div>
    </div>
    <Shortcuts/>
    {(entries.length>0||picks.length>0)&&<div className="library-links">
      <button onClick={()=>s.setView('sources')}><AudioLines size={16}/>播放来源</button>
      {s.settings?.audius!==false&&<button onClick={()=>{useStore.setState({scope:'audius',searched:false,keyword:'',results:[]});search()}}>Audius</button>}
      <button onClick={()=>s.setView('server')}>私人曲库</button>
      <button onClick={()=>s.setView('netease')}>网易云歌单</button>
    </div>}
    {!!picks.length&&<><div className="section-head"><h2>{label}</h2>
      <button className="plain" onClick={()=>s.setView(s.recent.length?'recent':locals.length?'library':'favorites')}>查看全部 <ArrowRight/></button></div>
      <SongTable songs={picks.slice(0,5)} compact queue={picks}/>
    </>}
    {entries.length>0&&<>
      <div className="section-head"><h2>常用歌单</h2><button className="plain" onClick={()=>s.setView('shelf')}>查看全部 <ArrowRight/></button></div>
      <div className="collection-grid">{entries.slice(0,5).map((pl,i)=><CollectionCard key={pl.id} playlist={pl} index={i}/>)}
        <button className="new-card" onClick={create}><Plus/>创建歌单</button></div>
    </>}
    {!entries.length&&!picks.length&&<>
      <div className="section-head"><h2>选择音乐来源</h2><button className="plain" onClick={()=>s.setView('sources')}>管理音源 <ArrowRight/></button></div>
      <div className="origin-tiles">
        <button className="tile-audio" onClick={()=>{useStore.setState({scope:'audius',searched:false,keyword:'',results:[]});search()}}>
          <div className="tile-shape"><AudioLines/></div><strong>Audius</strong><small>搜索独立音乐</small><ArrowUpRight/></button>
        <button className="tile-local" onClick={()=>void chooseMusic('folder')}><div className="tile-shape"><FolderPlus/></div>
          <strong>本地音乐</strong><small>添加音乐文件夹</small><ArrowUpRight/></button>
        <button className="tile-nav" onClick={()=>s.setView('server')}><div className="tile-shape"><Server/></div>
          <strong>Navidrome</strong><small>访问私人曲库</small><ArrowUpRight/></button>
      </div>
    </>}
  </section>
}

export function Shelf(){
  const s=useStore()
  const lists=s.playlists.filter(p=>p.id!=='lisn-favorites')
  const [query,change]=useState('')
  const [tab,select]=useState<'lists'|'albums'>('lists')
  const albums=useMemo(()=>{
    const groups=new Map<string,Song[]>()
    for(const f of s.library?.files??[]){
      const key=f.album || '未归入专辑'
      if(!groups.has(key))groups.set(key,[])
      groups.get(key)!.push(localSong(f))
    }
    return Array.from(groups.entries())
  },[s.library])
  const [record,pick]=useState('')
  const selected=albums.find(([a])=>a===record)?.[1]
  const match=(v:string)=>v.toLowerCase().includes(query.trim().toLowerCase())
  return <section className="page shelf">
    <PageHeading kicker="LIBRARY" title="我的音乐">
      <button className="mini-btn" title="导入歌单" onClick={()=>useStore.setState({playlistAction:{kind:'import'}})}><FolderInput/>导入</button>
      <button className="mini-btn primary" title="新建歌单" onClick={()=>useStore.setState({playlistAction:{kind:'create'}})}><Plus/>新建歌单</button>
    </PageHeading>
    <Shortcuts/>
    <div className="section-head"><div className="tabs">
      <button aria-pressed={tab==='lists'} onClick={()=>{select('lists');pick('')}}>歌单</button>
      <button aria-pressed={tab==='albums'} onClick={()=>{select('albums');pick('')}}>本地专辑</button>
      <button onClick={()=>s.setView('server')}>私人曲库 <ArrowUpRight size={13}/></button>
    </div><label className="filter-search"><input value={query} onChange={e=>change(e.target.value)} placeholder="按名称筛选"/></label></div>
    {tab==='lists'?<div className="collection-grid playlist-nav">
      {lists.filter(p=>match(p.name)).map((p,i)=><CollectionCard key={p.id} playlist={p} index={i}/>)}
      <button className="new-card" onClick={()=>useStore.setState({playlistAction:{kind:'create'}})}><Plus/>创建歌单</button>
    </div>:selected?<><div className="section-head"><h2>{record}</h2><button className="mini-btn" onClick={()=>pick('')}>返回专辑</button>
      <button className="mini-btn primary" onClick={()=>void s.play(selected[0],selected)}>播放专辑</button></div><SongTable songs={selected}/></>:
      albums.length?<div className="collection-grid">{albums.filter(([title])=>match(title)).map(([title,items],i)=>
        <div className={'collection-card tone-'+(i%5)} key={title}><button className="card-cover" title={title} onClick={()=>pick(title)}><Artwork song={items[0]} fallback={<span className="art-initial"><LibraryBig size={33}/></span>}/></button>
          <button className="cover-link" onClick={()=>pick(title)}><strong className="truncate">{title}</strong><small>{items.length} 首</small></button></div>)}</div>:
        <div className="empty"><LibraryBig/><h2>从本地音乐整理专辑</h2><button className="mini-btn" onClick={()=>void chooseMusic('folder')}>选择文件夹</button></div>}
  </section>
}
