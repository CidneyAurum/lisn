import { useEffect, useRef, useState } from 'react'
import { Check, Download, FolderOpen, ListEnd, ListPlus, Music2, Play, Plus, X, Disc3 } from 'lucide-react'
import { useStore } from '../stores/store'
import { LikeButton } from './LikeButton'
import { Sleeve } from '../desk/Sleeve'
import { clock } from '../desk/useSession'
import type { Song } from '../types'

export function AddToPlaylistDialog({song,onClose}:{song:Song;onClose:()=>void}){
  const playlists=useStore(s=>s.playlists).filter(p=>p.id!=='lisn-favorites')
  const ref=useRef<HTMLDialogElement>(null)
  const [name,rename]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,report]=useState('')
  useEffect(()=>{ref.current?.showModal()},[])
  const add=async(id?:string)=>{
    if(busy)return
    setBusy(true)
    try{
      if(id){
        const response=await window.glass.plAddSong(id,song)
        if(!response.ok){report(response.detail);return}
      }else await window.glass.plSaveFromSearch(name.trim(),'', [song])
      await useStore.getState().refreshPlaylists()
      useStore.getState().showToast('已保存到歌单')
      onClose()
    }catch{report('保存失败，请检查歌单名称或重试')}finally{setBusy(false)}
  }
  return <dialog ref={ref} className="playlist-editor" aria-label="加入歌单" onCancel={onClose}>
    <div className="editor-heading"><h3>加入歌单</h3><button className="icon-btn" onClick={onClose} title="关闭"><X/></button></div>
    <p className="truncate">{song.name} · {song.artist}</p>
    <div className="list-picker">{playlists.map(p=>{
      const present=p.songs.some(s=>s.key===song.key)
      return <button key={p.id} disabled={present||busy} onClick={()=>void add(p.id)}>
        <Music2 size={16}/><span className="truncate">{p.name}</span>{present?<Check size={14}/>:p.songs.length}
      </button>
    })}</div>
    <form className="inline-form" onSubmit={e=>{e.preventDefault();if(name.trim())void add()}}>
      <input placeholder="新歌单名称" maxLength={100} value={name} onChange={e=>rename(e.target.value)}/>
      <button className="mini-btn primary" disabled={busy||!name.trim()}><Plus size={16}/>新建并加入</button>
    </form>{error&&<p role="alert">{error}</p>}
  </dialog>
}

const services:Record<string,string>={nav:'Navidrome',audius:'Audius',wy:'网易云',kw:'酷我',kg:'酷狗',tx:'QQ 音乐'}
export function SongTable({songs,remove,compact=false,queue}:{songs:Song[];remove?:(s:Song)=>void;compact?:boolean;queue?:Song[]}){
  const current=useStore(s=>s.current?.key)
  const playing=useStore(s=>s.playing)
  const [adding,add]=useState<Song|null>(null)
  const [count,expand]=useState(80)
  useEffect(()=>{expand(80)},[songs[0]?.key])
  async function download(s:Song){
    const state=useStore.getState()
    try{
      if(s.key.startsWith('local:'))await window.glass.openPath(s.key.slice(6))
      else {await window.glass.enqueue(s,state.quality);state.showToast('已加入下载队列')}
    }catch{state.showToast('操作未完成，请检查权限与目录')}
  }
  return <section className={'tracks'+(compact?' compact':'')} aria-label="歌曲列表">
    <div className="song-head"><span>#</span><span>曲目</span><span>专辑</span><span>时长</span><span>操作</span></div>
    {songs.slice(0,count).map((song,n)=>{
      const active=current===song.key, local=song.key.startsWith('local:')
      const info=local?song.key.split('.').pop()?.toUpperCase():Array.from(new Set(song.origins.map(o=>services[o.platform]).filter(Boolean))).join(' / ')
      const play=()=>void useStore.getState().play(song,queue??songs)
      return <div key={song.key+n} className={'song-row'+(active?' current':'')} onDoubleClick={play}>
        <span className="song-index">{active&&playing?<Disc3 className="spin" size={15}/>:String(n+1).padStart(2,'0')}</span>
        <button className="song-identity" onDoubleClick={e=>e.stopPropagation()} onClick={play} title={song.name+' · '+song.artist}>
          <Sleeve song={song} small/><span><strong>{song.name}</strong><small>{song.artist}{info?'  ·  '+info:''}</small></span>
        </button>
        <span className="truncate" title={song.album}>{song.album||'—'}</span>
        <span className="track-time">{song.durationMs?clock(song.durationMs/1000):'—'}</span>
        <div className="song-actions" onDoubleClick={e=>e.stopPropagation()}>
          <button title="播放" onClick={play}><Play/></button>
          <LikeButton song={song}/>
          <button title="下一首播放" onClick={()=>useStore.getState().nextInQueue(song)}><ListEnd/></button>
          <button title="加入歌单" onClick={()=>add(song)}><ListPlus/></button>
          {!song.origins.some(o=>o.platform==='nav'||o.platform==='audius')&&<button title={local?'在文件夹中显示':'下载已获授权的歌曲'} onClick={()=>void download(song)}>{local?<FolderOpen/>:<Download/>}</button>}
          {remove&&<button title="从歌单移除" onClick={()=>remove(song)}><X/></button>}
        </div>
      </div>
    })}
    {songs.length>count&&<button className="mini-btn more" onClick={()=>expand(n=>n+80)}>显示更多 · 剩余 {songs.length-count} 首</button>}
    {adding&&<AddToPlaylistDialog song={adding} onClose={()=>add(null)}/>}
  </section>
}
export function SearchSkeleton(){return <div className="empty" role="status">正在搜索…</div>}
