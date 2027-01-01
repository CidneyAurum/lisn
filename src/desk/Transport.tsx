import { useEffect,useRef,useState } from 'react'
import { AudioLines, Captions, Disc3, ListMusic, LoaderCircle, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX, X } from 'lucide-react'
import { getAudio,useStore } from '../stores/store'
import { Sleeve } from './Sleeve'
import { chooseMusic,clock,useClock } from './useSession'
import { LikeButton } from '../components/LikeButton'
import { PlaybackFeedback } from '../components/PlaybackFeedback'
import type { Show } from './usePerformance'

function Timeline(){
  const {duration,position}=useClock()
  const [seek,to]=useState<number>()
  const locked=useStore(s=>s.loading||!s.streamUrl||s.stage==='failed')
  const key=useStore(s=>s.current?.key)
  useEffect(()=>to(undefined),[key])
  const at=seek??position
  function apply(sec:number){if(!locked&&duration)getAudio().currentTime=Math.max(0,Math.min(duration,sec));to(undefined)}
  return <div className="timeline"><span>{clock(at)}</span><input type="range" aria-label="播放进度" min={0} max={duration||1} step={.05} disabled={locked||!duration}
    style={{'--fill':(duration?100*at/duration:0)+'%'} as React.CSSProperties} value={Math.min(duration,at)}
    onChange={e=>to(+e.target.value)} onPointerUp={e=>apply(+e.currentTarget.value)} onPointerCancel={()=>to(undefined)}
    onKeyUp={e=>apply(+e.currentTarget.value)}/><span>{duration?clock(duration):'0:00'}</span></div>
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

export function Transport({show}:{show:Show}){
  const {current,playing,loading,playMode,queue,queueOpen,view,fullPlayer,stage}=useStore()
  const s=useStore.getState()
  const Mode=playMode==='shuffle'?Shuffle:playMode==='one'?Repeat1:Repeat
  const go=()=>s.setView('stage')
  const title=loading?'暂停加载':playing?'暂停':current?'播放':'打开音频'
  return <>
    {stage==='failed'&&view!=='stage'&&!fullPlayer&&<div className="transport-error"><PlaybackFeedback/></div>}
    <footer className="transport">
      <div className="now">
        <button className="to-stage" title="正在播放" onClick={go}>
          {current?<Sleeve song={current} small/>:<span className="empty-cover"><Disc3 size={23}/></span>}
          <span><b>{current?.name||'未在播放'}</b><small>{current?.artist||'聆 LISN'}</small></span>
        </button>
        {current&&<LikeButton song={current}/>}
      </div>
      <div className="transport-center">
        <div className="control-bar">
          <button className="icon-btn mode" title={{loop:'列表循环',one:'单曲循环',shuffle:'随机播放'}[playMode]} onClick={s.cyclePlayMode}><Mode/></button>
          <button className="icon-btn prev" disabled={!queue.length} title="上一首" onClick={s.playPrev}><SkipBack fill="currentColor"/></button>
          <button className="play-master" title={title} aria-label={title} onClick={()=>current?void s.togglePlay():void chooseMusic('files')}>
            {loading?<><LoaderCircle className="spin"/><Pause className="mini-pause" fill="currentColor"/></>:playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}
          </button>
          <button className="icon-btn next" disabled={!queue.length} title="下一首" onClick={s.playNext}><SkipForward fill="currentColor"/></button>
          <button className={'icon-btn queue-btn'+(queueOpen?' active':'')} title="播放队列" aria-pressed={queueOpen} onClick={()=>useStore.setState({queueOpen:!queueOpen})}>
            <ListMusic/>{queue.length>0&&<sup>{queue.length}</sup>}</button>
        </div>
        <Timeline/>
      </div>
      <div className="transport-right"><Volume/>
        <button className={'desktop-button'+(show.visible?' enabled':'')} title={show.visible?'关闭桌面歌词':'开启桌面歌词'}
          aria-pressed={show.visible} onClick={()=>void show.toggle()}><Captions size={17}/>桌面歌词</button>
      </div>
    </footer>
    {queueOpen&&<Queue/>}
  </>
}
function Queue(){
  const {queue,current,playing}=useStore()
  const panel=useRef<HTMLDivElement>(null)
  useEffect(()=>{panel.current?.querySelector('.active')?.scrollIntoView({block:'nearest'})},[current?.key])
  const close=()=>useStore.setState({queueOpen:false})
  return <div className="queue-layer" onClick={close}><aside className="queue-panel" role="dialog" aria-label="播放队列" onClick={e=>e.stopPropagation()}>
    <header><b>播放队列</b><small>{queue.length} 首</small><div className="spacer"/>
      {queue.length>1&&current&&<button onClick={()=>useStore.setState({queue:[current],queueIdx:0})}>只留当前曲</button>}
      <button className="icon-btn" title="收起队列" onClick={close}><X/></button></header>
    <div className="queue-body" ref={panel}>
      {!queue.length&&<div className="empty"><ListMusic/>暂无歌曲</div>}
      {queue.map((song,i)=><div key={song.key+i} className={current?.key===song.key?'active':''}>
        <button className="queue-item" onClick={()=>void useStore.getState().play(song,queue)}>
          {current?.key===song.key&&playing?<AudioLines size={16}/>:<small>{i+1}</small>}
          <div><b>{song.name}</b><small>{song.artist}</small></div>
        </button>
        {current?.key!==song.key&&<button className="icon-btn" title="移出队列" onClick={()=>useStore.getState().dropFromQueue(song.key)}><X/></button>}
      </div>)}
    </div>
  </aside></div>
}
