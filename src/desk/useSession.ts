import { useEffect, useState } from 'react'
import { useStore, getAudio } from '../stores/store'
import { artworkUrls } from '../utils/artwork'
import type { LibraryFile, Song } from '../types'

export const localSong = (f:LibraryFile):Song => ({key:'local:'+f.filePath,name:f.name,artist:f.artist,album:f.album,durationMs:f.durationMs,origins:[]})
export const clock = (time:number) => {
  const sec=Math.floor(Number.isFinite(time)?Math.max(0,time):0)
  return Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')
}
export async function chooseMusic(kind:'folder'|'files') {
  const s=useStore.getState()
  try {
    const selected=await window.glass.chooseMusic(kind)
    if(!selected.length)return
    await s.refreshLibrary()
    const library=useStore.getState().library?.files ?? []
    if(kind==='folder') {
      s.setView('library')
      s.showToast('已添加文件夹，曲库共 '+library.length+' 首')
      return
    }
    const index=new Map(library.map(f=>[f.filePath,f]))
    const items=selected.map(p=>index.get(p)).filter((f):f is LibraryFile=>!!f).map(localSong)
    if(!items.length){s.showToast('未能读取音频，请检查文件位置');return}
    s.setView('library')
    await s.play(items[0],items)
  } catch {s.showToast('无法打开音频，请检查文件或目录权限')}
}

export function useClock() {
  const [time,setTime]=useState({position:0,duration:0})
  const url=useStore(s=>s.streamUrl)
  useEffect(()=>{
    const audio=getAudio()
    const sync=()=>setTime({position:url?audio.currentTime||0:0,duration:url&&Number.isFinite(audio.duration)?audio.duration:0})
    const events=['loadedmetadata','durationchange','timeupdate','seeked','emptied','pause']
    events.forEach(e=>audio.addEventListener(e,sync));sync()
    return ()=>events.forEach(e=>audio.removeEventListener(e,sync))
  },[url])
  return time
}

export function useSession(){
  const current = useStore(s=>s.current)
  const playing = useStore(s=>s.playing)
  const refreshSources = useStore(s => s.refreshSources)
  const refreshSettings = useStore(s => s.refreshSettings)
  const refreshDownloads = useStore(s => s.refreshDownloads)

  useEffect(() => {
    void refreshSources()
    void refreshSettings().then(()=>{getAudio().loop=useStore.getState().playMode==='one'})
    void useStore.getState().refreshLibrary().catch(()=>useStore.getState().showToast('无法访问曲库'))
    try {
      const volume=localStorage.getItem('lisn-volume')
      if (volume!=null && Number.isFinite(+volume))getAudio().volume=Math.max(0,Math.min(1,+volume))
    }catch{}
    void refreshDownloads()
    const offQueue = window.glass.onQueue(items => useStore.setState({ downloads: items }))
    const offTray = window.glass.onTrayControl(action => {
      const st = useStore.getState()
      if (action === 'toggle') void useStore.getState().togglePlay()
      else if (action === 'next') st.playNext()
      else if (action === 'prev') st.playPrev()
    })
    const offOfficial = window.glass.onOfficialAudio(() => {
      const st = useStore.getState()
      if (st.playing || st.loading) st.pause()
    })
    const offSources = window.glass.onSourcesChanged(snap => useStore.setState({
      sources: snap, pinnedSourceId: snap.mode === 'manual' ? snap.pinnedProviderId ?? null : null
    }))
    const offPl = window.glass.onPlaylistsChanged(list => useStore.setState({ playlists: list }))
    void useStore.getState().refreshPlaylists()
    const offCatalog=window.glass.collections?.onRevoke?.(id=>useStore.getState().releaseNetEase(id))
    const offAccount = window.glass.netease?.onChange?.(s=>{
      if (!s.connected) {
        const player=useStore.getState()
        const fromCloud=player.current?.origins.some(o=>o.providerId==='account:netease')
        player.releaseNetEase()
        if(fromCloud && (player.loading || player.playing))player.showToast('网易云连接已失效，请重新授权')
      }
    })
    return () => { offQueue(); offTray(); offSources(); offPl(); offOfficial(); offAccount?.();offCatalog?.() }
  }, [refreshSources, refreshSettings, refreshDownloads])

  // 系统媒体会话(SMTC):媒体键 + 系统媒体浮层
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const audio = getAudio()
    const ms = navigator.mediaSession
    ms.setActionHandler('play', () => { if (audio.paused && !useStore.getState().loading) void useStore.getState().togglePlay() })
    ms.setActionHandler('pause', () => useStore.getState().pause())
    ms.setActionHandler('previoustrack', () => useStore.getState().playPrev())
    ms.setActionHandler('nexttrack', () => useStore.getState().playNext())
    ms.setActionHandler('seekto', (d) => { if (d.seekTime != null) audio.currentTime = d.seekTime })
    return () => {
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto'] as const) {
        try { ms.setActionHandler(action, null) } catch { /* unsupported action */ }
      }
    }
  }, [])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const picture = artworkUrls(current)[0]
    navigator.mediaSession.metadata = current ? new MediaMetadata({
      title: current.name,
      artist: current.artist,
      album: current.album ?? '',
      artwork: picture ? [{ src: picture, sizes: '512x512' }] : []
    }) : null
  }, [current])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
  }, [playing])

  // 任务栏/Alt+Tab 显示当前曲
  useEffect(() => {
    document.title = current
      ? (playing ? '▶ ' : '') + current.name + ' - ' + current.artist + ' · 聆 LISN'
      : '聆 LISN — 你的音乐，由此展开'
  }, [current, playing])

  // 键盘控制:空格 播放/暂停,←/→ 快退/快进 5s(输入框聚焦时忽略)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if(e.key==='Escape'){useStore.setState({queueOpen:false,fullPlayer:false});return}
      if(e.ctrlKey && e.key.toLowerCase()==='k'){
        e.preventDefault()
        document.querySelector<HTMLInputElement>('.top-search input')?.select()
        return
      }
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable ||
        t.closest('dialog') || (e.code === 'Space' && t.tagName === 'BUTTON'))) return
      const audio = getAudio()
      if (e.code !== 'Space' && (!useStore.getState().streamUrl || useStore.getState().loading || useStore.getState().stage === 'failed')) return
      if (e.code === 'Space') {
        e.preventDefault()
        if(useStore.getState().current)void useStore.getState().togglePlay()
        else void chooseMusic('files')
      } else if (e.code === 'ArrowLeft') {
        audio.currentTime = Math.max(0, audio.currentTime - 5)
      } else if (e.code === 'ArrowRight') {
        audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

}
