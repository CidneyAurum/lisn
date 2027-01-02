import {Artwork} from '../components/Artwork'
import { useEffect, useMemo, useState } from 'react'
import { Cloud, Download, FolderOpen, FolderPlus, HardDrive, ListPlus, Loader2, Music, Pencil, Play, Plus, Radio, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { useStore, type View } from '../stores/store'
import type { Song } from '../types'
import { SongTable } from '../components/SongTable'
import { chooseMusic, localSong } from './useSession'

export function PageHeading({kicker,title,children}:{kicker:string;title:string;children?:React.ReactNode}){
  return <header className="page-head"><div><span className="eyebrow">{kicker}</span><h1>{title}</h1></div>
    <div className="page-actions">{children}</div></header>
}

const messages={
  library:['没有本地音频','选择文件或文件夹，音乐会保留在原来的位置。'],
  recent:['还没有播放记录','实际开始播放的歌曲会出现在这里。'],
  favorites:['还没有收藏','点击曲目旁的爱心，稍后可在这里找到。'],
  playlist:['歌单还是空的','在曲目旁点「加入歌单」来添加。']
}
function downloadJson(name:string,raw:string){
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([raw],{type:'application/json'}))
  a.href=url;a.download=name.replace(/[\\/:*?"<>|]/g,'_')+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),3000)
}

export function Library({view}:{view:View}){
  const library=useStore(s=>s.library)
  const recent=useStore(s=>s.recent)
  const playlists=useStore(s=>s.playlists)
  const section=useStore(s=>s.playlist)
  const [query,change]=useState('')
  const [showDirs,toggle]=useState(false)
  const [reading,mark]=useState(false)
  const s=useStore.getState()
  const custom=section?.kind==='custom'?playlists.find(p=>p.id===section.id):undefined
  const local=view==='library', pl=view==='playlist'?custom:undefined
  const fav=playlists.find(p=>p.id==='lisn-favorites')
  const modes=local?['LIBRARY','本地曲库']:view==='recent'?['HISTORY','最近播放']:view==='favorites'?['FAVORITES','我的收藏']:['PLAYLIST',pl?.name||'歌单']
  const files=useMemo(()=>library?.files.map(localSong)??[],[library])
  const items=local?files:view==='recent'?recent:view==='favorites'?fav?.songs??[]:pl?.songs??[]
  const empty=messages[view as keyof typeof messages]??messages.library
  const visible=useMemo(()=>{
    const key=query.trim().toLowerCase()
    return key?items.filter(x=>[x.name,x.artist,x.album].join(' ').toLowerCase().includes(key)):items
  },[query,items])
  async function refresh(){
    mark(true)
    try{await s.refreshLibrary()}catch{s.showToast('无法读取部分目录')}finally{mark(false)}
  }
  useEffect(()=>{if(local)void refresh()},[local])
  const remove=async(ref:string)=>{
    try {await window.glass.forgetMusic(ref);await refresh();s.showToast('已从曲库移除，源文件保留')}catch{s.showToast('曲库未能更新')}
  }
  return <section className="page">
    <PageHeading kicker={modes[0]} title={modes[1]}>
      {local&&<>
        <button className="icon-btn" title="刷新曲库" onClick={()=>void refresh()}><RefreshCw className={reading?'spin':''}/></button>
        <button className="mini-btn" onClick={()=>toggle(!showDirs)}><HardDrive size={16}/>管理位置</button>
        <button className="mini-btn" onClick={()=>void chooseMusic('folder')}><FolderPlus size={16}/>添加文件夹</button>
        <button className="mini-btn primary open-file" onClick={()=>void chooseMusic('files')}><Plus size={16}/>打开音频</button>
      </>}
      {view==='recent'&&recent.length>0&&<button className="mini-btn" onClick={s.clearRecent}>清空记录</button>}
      {pl&&<>
        <button className="mini-btn" onClick={()=>useStore.setState({playlistAction:{kind:'rename',playlist:pl}})}><Pencil size={14}/>改名</button>
        <button className="mini-btn" onClick={async()=>{const raw=await window.glass.plExport(pl.id);if(raw)downloadJson(pl.name,raw)}}><Download size={14}/>导出</button>
        <button className="icon-btn danger" title="删除歌单" onClick={()=>useStore.setState({playlistAction:{kind:'delete',playlist:pl}})}><Trash2/></button>
      </>}
    </PageHeading>
    {pl&&<div className="playlist-info">
      <Artwork src={pl.cover} song={pl.songs.find(v=>v.picUrl)} fallback={<Music size={32}/>}/>
      <div><b>{pl.songs.length} 首歌曲</b><p>{pl.songs.slice(0,3).map(v=>v.artist).join(' · ')||'还没有歌曲'}</p></div>
      <button className="plain" onClick={()=>s.setView('shelf')}>所有歌单</button>
    </div>}
    {local&&showDirs&&library&&<div className="prefs-block refs">
      <p className="hint">下载目录 · {library.dir}</p>
      {[...library.folders??[],...library.singles??[]].map(p=><div key={p} className="ref"><span title={p} className="truncate">{p}</span>
        <button onClick={()=>void remove(p)} title="从曲库中移除，保留文件"><X size={16}/></button></div>)}
      <p className="hint">添加的文件夹包含子目录。移除位置只会清除记录。</p>
    </div>}
    {local && (library?.unavailable||library?.limited)?<p className="hint">有 {library.unavailable} 个位置暂时无法访问。{library.limited?'请缩小所选目录。':''}</p>:null}
    {items.length>0?<div className="collection-commands">
      <button className="mini-btn primary" disabled={!visible.length} onClick={()=>void s.play(visible[0],visible)}><Play size={14} fill="currentColor"/>播放全部</button>
      <small>{visible.length} 首</small><div className="spacer"/>
      <label className="filter-search"><Search size={15}/><input placeholder="筛选当前列表" value={query} onChange={e=>change(e.target.value)}/></label>
    </div>:null}
    {visible.length?<SongTable songs={visible} remove={pl?async row=>{
      await window.glass.plRemoveSong(pl.id,row.key); await s.refreshPlaylists()
    }:undefined}/>:<div className="empty"><Music size={29}/><h2>{query?'没有匹配的曲目':empty[0]}</h2><p>{query?'试试歌手名或专辑名':empty[1]}</p>
      {!local&&!query&&<button className="mini-btn" onClick={()=>s.setView('search')}>搜索曲目</button>}</div>}
  </section>
}

export function SearchPage(){
  const {results,keyword,searched,searching,hasMore,loadingMore,searchError,searchHistory,sources,scope}=useStore()
  const [platform,choose]=useState('')
  useEffect(()=>choose(''),[keyword,scope])
  const ready=sources?.providers?.some(p=>p.caps.supportsSearch||p.id==='lx:pack-xinglan')
  const songs=useMemo(()=>platform?results.filter(s=>s.origins.some(o=>o.platform===platform)):results,[results,platform])
  const s=useStore.getState()
  return <section className="page">
    <PageHeading kicker="SEARCH" title={searched?'“'+keyword+'”':({audius:'Audius 独立音乐',local:'本地搜索',navidrome:'私人曲库',netease:'网易云搜索',all:'搜索音乐'})[scope]}>
      <button className="mini-btn" onClick={()=>s.setView('sources')}><Radio size={16}/>管理音源</button>
    </PageHeading>
    <div className="tabs search-tabs">
      {(['all','local','netease','audius','navidrome'] as const).map((v,i)=><button key={v} aria-pressed={scope===v} onClick={()=>{
        if(searched&&keyword)void s.doSearch(keyword,v)
        else{useStore.setState({scope:v});document.querySelector<HTMLInputElement>('.top-search input')?.focus()}
      }}>{['综合','本地','网易云','Audius','私人曲库'][i]}</button>)}
    </div>
    {scope==='audius'&&<p className="hint">Audius · 仅显示开放完整串流的公开曲目，地区及权限由平台决定。</p>}
    {scope==='netease'&&<p className="hint"><button className="plain" onClick={()=>s.setView('netease')}>打开网易云账号与歌单 <Radio size={13}/></button></p>}
    {scope==='navidrome'&&<p className="hint"><button className="plain" onClick={()=>s.setView('server')}>管理私人曲库</button></p>}
    {!ready&&scope==='all'&&<div className="callout"><Cloud size={25}/><div><b>连接你的音乐</b><p>可直接登录网易云，或自行启用第三方检索和播放脚本。</p></div>
      <button className="mini-btn primary" onClick={()=>s.setView('netease')}>我的网易云</button><button className="mini-btn" onClick={()=>s.setView('sources')}>选择音源</button></div>}
    {!searched&&<div className="query-history"><h3>搜索历史</h3>
      {searchHistory.length?<> {searchHistory.map(q=><button key={q} className="mini-btn" onClick={()=>void s.doSearch(q)}>{q}</button>)}
        <button className="icon-btn" title="清空搜索历史" onClick={s.clearSearchHistory}><Trash2/></button></>:<p className="hint">在顶部输入歌名、歌手或专辑，按 Enter 搜索。</p>}</div>}
    {searching?<div className="empty"><Loader2 className="spin"/>正在检索</div>:searched&&results.length?<><div className="collection-commands">
      <button className="mini-btn primary" disabled={!songs.length} onClick={()=>void s.play(songs[0],songs)}><Play size={15}/>播放全部</button>
      <button className="mini-btn" disabled={!songs.length} onClick={()=>useStore.setState({playlistAction:{kind:'save',songs,keyword}})}><ListPlus size={16}/>存为歌单</button>
      <div className="spacer"/><div className="segments">{[['','全部'],['wy','网易云'],['tx','QQ 音乐'],['kw','酷我'],['kg','酷狗'],['audius','Audius']].filter(([id])=>!id||results.some(r=>r.origins.some(o=>o.platform===id))).map(([id,n])=>
        <button key={id} aria-pressed={platform===id} onClick={()=>choose(id)}>{n}</button>)}</div></div>
      <SongTable songs={songs}/>
      {hasMore&&<button disabled={loadingMore} onClick={()=>void s.loadMore()} className="mini-btn more">{loadingMore?'加载中…':'加载下一页'}</button>}</>:
      searched&&<div className="empty"><Search size={25}/><h2>{searchError||'没有找到匹配的结果'}</h2>
        <button className="mini-btn" onClick={()=>void s.doSearch()}>重新搜索</button></div>}
  </section>
}

export function Downloads(){
  const items=useStore(s=>s.downloads)
  const labels={waiting:'排队中',resolving:'检查权限',downloading:'下载中',completed:'已保存',cancelled:'已取消',failed:'未完成'}
  const api=window.glass
  return <section className="page">
    <PageHeading kicker="DOWNLOADS" title="下载管理">
      <button className="mini-btn" onClick={()=>void api.clearDl()}>清理已结束记录</button>
    </PageHeading>
    {items.length===0&&<div className="empty"><Download size={28}/><h2>还没有下载任务</h2><p>已保存的歌曲可以在本地曲库中播放。</p></div>}
    {items.map(d=><div className="transfer" key={d.id}><div><b>{d.name}</b><p>{d.artist} · {d.quality.toUpperCase()} · {labels[d.status]}</p>
      {d.status==='downloading'&&<progress max={1} value={d.progress}/>}
      {d.error&&<p role="alert">{d.error}</p>}</div>
      {d.status==='completed'?<button className="mini-btn" onClick={()=>void api.openPath(d.filePath!)}><FolderOpen size={15}/>显示文件</button>:
       d.status==='failed'||d.status==='cancelled'?<button className="mini-btn" onClick={()=>void api.retryDl(d.id)}>重试</button>:
       <button className="mini-btn" onClick={()=>void api.cancelDl(d.id)}>取消</button>}</div>)}
  </section>
}
