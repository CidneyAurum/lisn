import { useEffect, useMemo, useState } from 'react'
import { displayLyrics, type LrcLine } from '../../shared/lrc'
import { getAudio, useStore } from '../stores/store'
import { useLimbusVisible } from '../hooks/useLimbusVisible'
import { useLyricsState } from '../hooks/useSongLyrics'
import type { Settings } from '../types'

export type Look=NonNullable<Settings['limbus']>
export const defaults:Look={shake:1,fontSize:43,color:'#fffae8',stroke:'#d6922f',position:'bottom',glow:true}
// Text only. Previewing the desktop layer never changes the audio or the queue.
const example:LrcLine[]=[
  {timeMs:0,text:'Wind by the lake',translation:'清风轻拂过湖面'},
  {timeMs:2600,text:'Window seat · No. 07',translation:'靠窗座位 · 七号'},
  {timeMs:5400,text:'Next stop, daylight',translation:'下一站，天明'}
]

export function usePerformance(){
  const song=useStore(s=>s.current)
  const playing=useStore(s=>s.playing)
  const settings=useStore(s=>s.settings)
  const live=useLyricsState(song)
  const visible=useLimbusVisible()
  const [preview,setPreview]=useState(0)
  const [autoHide,setAutoHide]=useState(false)
  const [offset,setOffset]=useState(()=>{
    try{return Math.min(5000,Math.max(-5000,Number(localStorage.getItem('lisn:offset'))||0))}catch{return 0}
  })
  const [attached,setAttached]=useState<{key:string; lines:LrcLine[]}>()
  const cfg=useMemo(()=>({...defaults,...settings?.limbus}),[settings?.limbus])
  const data=useMemo(()=>{
    const attachedHere=attached&&song?.key===attached.key
    const lines=preview?example:attachedHere?attached.lines:null
    return !lines ? live : {lines:displayLyrics(lines,settings?.lyricLanguage),hasTranslation:lines.some(l=>l.translation),loading:false}
  },[live,settings?.lyricLanguage,preview,attached,song?.key])
  const sec=()=>preview?Math.max(0,(performance.now()-preview)/1000):Math.max(0,getAudio().currentTime+offset/1000)

  const change=async(patch:Partial<Look>)=>{
    try{
      const next=await window.glass.patchSettings({limbus:{...cfg,...patch}})
      useStore.setState({settings:next})
    }catch{useStore.getState().showToast('演出设置未能保存')}
  }
  useEffect(()=>{
    if(settings)window.glass.overlaySetConfig(cfg)
  },[cfg,!!settings])
  useEffect(()=>{
    if(!visible)return
    const push=()=>{
      window.glass.overlayPushLyrics({lines:data.lines,loading:data.loading,
        title:preview?'演出预览':song?.name??'',artist:preview?'LISN':song?.artist??''})
      window.glass.overlayPushPos(sec(),!!preview||!getAudio().paused&&getAudio().readyState>=3)
    }
    const off=window.glass.onOverlayRepush(push)
    push()
    const audio=getAudio()
    let sent=-1, running=false
    const tick=(event?:Event)=>{
      const pos=sec()
      const advancing=!!preview || !audio.paused && audio.readyState>=3 && !audio.seeking &&
        event?.type!=='waiting' && event?.type!=='stalled'
      if(pos===sent && running===advancing)return
      sent=pos;running=advancing
      window.glass.overlayPushPos(pos,advancing)
    }
    const t=setInterval(tick,100)
    const events=['seeked','seeking','playing','pause','waiting','stalled','timeupdate','ended']
    events.forEach(e=>audio.addEventListener(e,tick))
    return ()=>{off();clearInterval(t);events.forEach(e=>audio.removeEventListener(e,tick))}
  },[visible,data.lines,data.loading,song?.key,song?.name,song?.artist,preview,offset])
  const stopPreview=()=>{
    setPreview(0)
    if(autoHide && visible)void window.glass.limbusToggle(true)
    setAutoHide(false)
  }
  useEffect(()=>{
    if(!preview)return
    const handle=setTimeout(stopPreview,8200)
    return ()=>clearTimeout(handle)
  },[preview,visible,autoHide])
  useEffect(()=>{if(preview)stopPreview()},[song?.key,playing])
  async function toggle(){
    if(preview){setPreview(0);setAutoHide(false)}
    try{await window.glass.limbusToggle()}
    catch{useStore.getState().showToast('桌面歌词窗口未能打开')}
  }
  async function demo(){
    if(preview){stopPreview();return}
    if(!visible) {
      try { if(!await window.glass.limbusToggle(true))return }
      catch { useStore.getState().showToast('桌面歌词窗口未能打开');return }
    }
    setAutoHide(!visible)
    setPreview(performance.now())
  }
  function adjust(n:number){
    const value=Math.max(-5000,Math.min(5000,n))
    try{localStorage.setItem('lisn:offset',String(value))}catch{}
    setOffset(value)
  }
  return {...data,cfg,change,visible,toggle,demo,preview,sec,offset,adjust,
    attach:(lines:LrcLine[])=>{if(song)setAttached({key:song.key,lines})},
    clear:()=>setAttached(undefined),attached:!!attached&&attached.key===song?.key}
}
export type Show = ReturnType<typeof usePerformance>
