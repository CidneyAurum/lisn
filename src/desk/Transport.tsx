import {useEffect,useRef,useState} from 'react'
import {Virtuoso,type VirtuosoHandle} from 'react-virtuoso'
import {ArrowDown, ArrowUp, Expand, LocateFixed, Music2, Settings2} from 'lucide-react'
import {currentIndex} from '../utils/lrc'
import { AudioLines, Captions, Disc3, ListMusic, LoaderCircle, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX, X } from 'lucide-react'
import { getAudio,useStore } from '../stores/store'
import { Sleeve } from './Sleeve'
import { chooseMusic,clock,useClock } from './useSession'
import { LikeButton } from '../components/LikeButton'
import { TrackSources } from '../components/TrackSources'
import { PlaybackFeedback } from '../components/PlaybackFeedback'
import type { Show } from './usePerformance'

function Timeline(){
  const {duration,position}=useClock()
  const [seek,to]=useState<number>()
  const locked=useStore(s=>s.loading||!s.streamUrl||s.stage==='failed')
  const key=useStore(s=>s.current?.key)
  const catalogSeconds=useStore(s=>(s.current?.durationMs??0)/1000)
  const listed=!duration && Number.isFinite(catalogSeconds) && catalogSeconds>0
  useEffect(()=>to(undefined),[key])
  const at=seek??position
  function apply(sec:number){if(!locked&&duration)getAudio().currentTime=Math.max(0,Math.min(duration,sec));to(undefined)}
  return <div className="timeline"><span>{clock(at)}</span><input type="range" aria-label="播放进度" min={0} max={duration||1} step={.05} disabled={locked||!duration}
    style={{'--fill':(duration?100*at/duration:0)+'%'} as React.CSSProperties} value={Math.min(duration,at)}
    onChange={e=>to(+e.target.value)} onPointerUp={e=>apply(+e.currentTarget.value)} onPointerCancel={()=>to(undefined)}
    onKeyUp={e=>apply(+e.currentTarget.value)}/><span title={listed?'曲库标注时长，当前没有可播放的音频时长':undefined}>{duration?clock(duration):listed?'约'+clock(catalogSeconds):'–:––'}</span></div>
}

function Volume(){
  const audio=getAudio()
  const [volume,set]=useState(audio.volume)
  const previous=useRef(audio.volume||.7)
  useEffect(()=>{
    const sync=()=>{set(audio.volume);if(audio.volume>0)previous.current=audio.volume}
    audio.addEventListener('volumechange',sync);sync()
    return ()=>audio.removeEventListener('volumechange',sync)
  },[audio])
  function update(next:number){audio.volume=next;try{localStorage.setItem('lisn-volume',String(next))}catch{}}
  return <div className="volume"><button className="icon-btn" title={volume?'静音':'恢复声音'} onClick={()=>update(volume?0:previous.current)}>{volume===0?<VolumeX/>:volume<.55?<Volume1/>:<Volume2/>}</button>
    <input aria-label="音量" type="range" step={.01} min={0} max={1} value={volume} style={{'--fill':volume*100+'%'} as React.CSSProperties} onChange={e=>update(+e.target.value)}/></div>
}


function Controls(){
  const {playing,loading,playMode,current,queue,playPrev,playNext,cyclePlayMode,togglePlay}=useStore()
  const Mode=playMode==='shuffle'?Shuffle:playMode==='one'?Repeat1:Repeat
  const title=loading?'暂停加载':playing?'暂停':current?'播放':'打开音频'
  const s=useStore.getState()
  return <div className="control-bar">
    <button className="icon-btn mode" title={{loop:'列表循环',one:'单曲循环',shuffle:'随机播放'}[playMode]} onClick={cyclePlayMode}><Mode/></button>
    <button className="icon-btn prev" disabled={!queue.length} title="上一首" onClick={playPrev}><SkipBack fill="currentColor"/></button>
    <button className="play-master" title={title} aria-label={title} onClick={()=>current?void togglePlay():void chooseMusic('files')}>
      {loading?<><LoaderCircle className="spin"/><Pause className="mini-pause" fill="currentColor"/></>:playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}
    </button>
    <button className="icon-btn next" disabled={!queue.length} title="下一首" onClick={playNext}><SkipForward fill="currentColor"/></button>
    <button className="icon-btn source-shortcut" title="音质与播放设置" onClick={()=>s.setView('settings')}><Settings2/></button>
  </div>
}
function DesktopToggle({show}:{show:Show}){
  return <button className={'desktop-button'+(show.visible?' enabled':'')} aria-pressed={show.visible}
    title={show.visible?'关闭桌面歌词':'开启桌面歌词'} onClick={()=>void show.toggle()}><Captions size={17}/>桌面歌词</button>
}
function Queue({full=false}:{full?:boolean}){
  const {queue,queueIdx,playing,reorderQueue,dropFromQueue,play}=useStore()
  const ref=useRef<VirtuosoHandle>(null)
  const locate=()=>ref.current?.scrollToIndex({index:Math.max(0,queueIdx),align:'center',behavior:'auto'})
  const visible=useStore(s=>s.fullPlayer)
  useEffect(()=>{
    if(!queue.length)return
    // The list may have been measured at zero height underneath the immersive view.
    // Re-locate after the observer has measured the visible scroller.
    const frame=requestAnimationFrame(()=>locate())
    const settle=window.setTimeout(locate,115)
    return ()=>{cancelAnimationFrame(frame);clearTimeout(settle)}
  },[queueIdx,queue.length,visible,full])
  return <div className={'queue-content'+(full?' expanded':'')}>
    {!!queue.length&&<div className="queue-actions"><span>{queueIdx+1} / {queue.length}</span>
      <button title="定位当前曲" onClick={locate}><LocateFixed size={14}/>定位</button>
      {queue.length>1&&<button onClick={()=>useStore.setState({queue:[queue[queueIdx]],queueIdx:0})}>只留当前曲</button>}</div>}
    {queue.length>0?<Virtuoso key={String(visible)+'-'+queue.length} className="queue-body" ref={ref} data={queue} fixedItemHeight={51}
      initialTopMostItemIndex={{index:Math.max(queueIdx,0),align:'center'}}
      computeItemKey={(i,song)=>song.key+'-'+i} itemContent={(i,song)=><div className={'queue-entry'+(queueIdx===i?' selected':'')} data-track={i}>
      <button className="queue-item" title={song.name+' · '+song.artist} onClick={()=>void play(song,queue)}>
        {i===queueIdx&&playing?<AudioLines size={15}/>:<small>{i+1}</small>}
        <span><b>{song.name}</b><small>{song.artist}</small></span></button>
      <div className="queue-tools">
        <button disabled={!i} title="上移" onClick={()=>reorderQueue(i,i-1)}><ArrowUp/></button>
        <button disabled={i===queue.length-1} title="下移" onClick={()=>reorderQueue(i,i+1)}><ArrowDown/></button>
        {i!==queueIdx&&<button title="移出队列" onClick={()=>dropFromQueue(song.key)}><X/></button>}
      </div>
    </div>}/>:<div className="queue-zero"><ListMusic size={26}/><p>队列里还没有歌曲</p>
      <button onClick={()=>void chooseMusic('files')}>选择音乐</button></div>}
  </div>
}
function Snippet({show}:{show:Show}){
  const {position}=useClock()
  const idx=currentIndex(show.lines,position+show.offset/1000)
  const pane=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const active=pane.current?.querySelector<HTMLButtonElement>('.current')
    if(pane.current&&active)pane.current.scrollTo({top:active.offsetTop-pane.current.clientHeight*.38,behavior:'smooth'})
  },[idx,show.lines])
  if(!show.lines.length)return <div className="queue-zero"><Music2/><p>{show.loading?'正在匹配歌词':'还没有同步歌词'}</p>
    <button onClick={()=>useStore.getState().setFullPlayer(true)}>进入播放页载入 LRC</button></div>
  return <div ref={pane} className="snippet">{show.lines.map((l,i)=><button key={i} className={i===idx?'current':''} onClick={()=>{
    if(getAudio().src&&!show.preview)getAudio().currentTime=Math.max(0,(l.timeMs-show.offset)/1000)
  }}>{l.text||'···'}{l.translation&&<small>{l.translation}</small>}</button>)}</div>
}
export function Deck({show}:{show:Show}){
  const {current,queue,queueOpen,stage,setFullPlayer}=useStore()
  const [lyrics,setLyrics]=useState(false)
  return <aside className={'deck'+(queueOpen?' queue-expanded':'')} aria-label="播放台">
    <div className="deck-top"><span><AudioLines size={17}/>{queueOpen?'播放队列':'正在播放'}</span>
      <div className="spacer"/>{current&&<TrackSources key={current.key} song={current}/>}
      <button className="icon-btn" title={queueOpen?'收起队列':'沉浸播放'} onClick={()=>queueOpen?useStore.setState({queueOpen:false}):setFullPlayer(true)}>
        {queueOpen?<X/>:<Expand/>}
      </button>
    </div>
    {!queueOpen?<><button className="to-stage" onClick={()=>setFullPlayer(true)} title="进入沉浸播放"><Sleeve song={current}/><span className="enlarge"><Expand size={20}/></span></button>
      <div className="deck-info"><div><b title={current?.name}>{current?.name||'选择一首歌'}</b><small>{current?.artist||'播放后在这里查看队列与歌词'}</small></div>
        {current&&<LikeButton song={current}/>}</div>
      {current&&<div className="deck-source"><PlaybackFeedback/></div>}
    </>:<div className="compact-track"><Sleeve song={current} small/><strong>{current?.name||'队列为空'}</strong></div>}
    <Timeline/><Controls/>
    <div className="deck-toggles"><Volume/><DesktopToggle show={show}/></div>
    {queueOpen?<Queue full/>:<><div className="tabs deck-tabs">
      <button onClick={()=>setLyrics(false)} aria-pressed={!lyrics}>队列 <small>{queue.length}</small></button>
      <button onClick={()=>setLyrics(true)} aria-pressed={lyrics}>歌词</button><div className="spacer"/>
      <button title="展开播放队列" className="queue-btn" onClick={()=>useStore.setState({queueOpen:true})}><ListMusic size={17}/></button>
    </div>{lyrics?<Snippet show={show}/>:<Queue/>}</>}
    {stage==='failed'&&queueOpen&&<div className="queue-alert"><PlaybackFeedback/></div>}
  </aside>
}
export function FocusBar({show}:{show:Show}){
  const {current,queueOpen}=useStore()
  return <><footer className="focusbar">
    <div className="focus-meta"><Sleeve song={current} small/><span className="truncate">{current?.name||'聆 LISN'}</span>{current&&<LikeButton song={current}/>}</div>
    <div className="focus-controls"><Controls/><Timeline/></div>
    <div className="focus-tools"><Volume/><DesktopToggle show={show}/><button title="播放队列" className="icon-btn queue-btn" onClick={()=>useStore.setState({queueOpen:!queueOpen})}><ListMusic/></button></div>
  </footer>
  {queueOpen&&<div className="queue-layer" onClick={()=>useStore.setState({queueOpen:false})}><aside className="focus-queue" onClick={e=>e.stopPropagation()}>
    <div className="deck-top">队列<button className="icon-btn" title="关闭队列" onClick={()=>useStore.setState({queueOpen:false})}><X/></button></div><Queue full/></aside></div>}</>
}
