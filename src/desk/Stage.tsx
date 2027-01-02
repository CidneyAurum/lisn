import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, AudioLines, Captions, ChevronLeft, ChevronRight, Cloud, FileMusic, FolderPlus, Music2, Play, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import { getAudio, useStore } from '../stores/store'
import { LikeButton } from '../components/LikeButton'
import { LimbusPerformance } from '../components/LimbusPerformance'
import { LyricLanguage } from '../components/LyricLanguage'
import { PlaybackFeedback } from '../components/PlaybackFeedback'
import { currentIndex, parseSynced } from '../utils/lrc'
import { chooseMusic, useClock } from './useSession'
import { Sleeve } from './Sleeve'
import type { Show } from './usePerformance'

function Offset({show}:{show:Show}){
  return <div className="offset">
    <button title="歌词延后 0.2 秒" onClick={()=>show.adjust(show.offset-200)}><ChevronLeft/></button>
    <button className="offset-label" title="还原歌词时间" onClick={()=>show.adjust(0)}>{show.offset>0?'+':''}{(show.offset/1000).toFixed(1)}s</button>
    <button title="歌词提前 0.2 秒" onClick={()=>show.adjust(show.offset+200)}><ChevronRight/></button>
  </div>
}
function Attach({show}:{show:Show}){
  const input=useRef<HTMLInputElement>(null)
  const load=async(file:File)=>{
    const state=useStore.getState()
    try{
      if(file.size>2_000_000 || !file.name.toLowerCase().endsWith('.lrc'))throw Error()
      const bytes=await file.arrayBuffer()
      let lrc=''
      try{lrc=new TextDecoder('utf8',{fatal:true}).decode(bytes)}catch{lrc=new TextDecoder('gb18030').decode(bytes)}
      const lines=parseSynced(lrc)
      if(!lines.some(l=>!!l.text))throw Error()
      if (state.current?.key!==useStore.getState().current?.key)return
      show.attach(lines)
      state.showToast('已为本曲临时载入 LRC')
    }catch{state.showToast('请选用含时间标签、大小不超过 2 MB 的 LRC 文件')}
  }
  return <><input hidden type="file" accept=".lrc" ref={input} onChange={e=>{const f=e.target.files?.[0];if(f)void load(f);e.target.value=''}}/>
    <button title={show.attached?'恢复默认歌词':'为本曲载入 LRC'} onClick={()=>show.attached?show.clear():input.current?.click()}>{show.attached?<RotateCcw size={15}/>:<FileMusic size={15}/>}{show.attached?'恢复':'载入 LRC'}</button></>
}
function Lyrics({show}:{show:Show}){
  const [performanceMode,setMode]=useState(()=>localStorage.getItem('lisn:motion')!=='off')
  const {position}=useClock()
  const [demoTime,setTime]=useState(0)
  useEffect(()=>{
    if(!show.preview){setTime(0);return}
    const timer=setInterval(()=>setTime(show.sec()),120)
    return ()=>clearInterval(timer)
  },[show.preview])
  const active=currentIndex(show.lines,show.preview?demoTime:position+show.offset/1000)
  const list=useRef<HTMLDivElement>(null)
  const current=useStore(s=>s.current)
  useEffect(()=>{
    const row=list.current?.querySelector<HTMLElement>('.lrc-line.on')
    if(!row||!list.current)return
    list.current.scrollTo({top:row.offsetTop-list.current.clientHeight*.42,behavior:'smooth'})
  },[active,performanceMode,show.lines])
  const seek=(ms:number)=>{
    if(!show.preview && getAudio().src && Number.isFinite(getAudio().duration))getAudio().currentTime=Math.max(0,(ms-show.offset)/1000)
  }
  const toggleMode=()=>{localStorage.setItem('lisn:motion',performanceMode?'off':'on');setMode(!performanceMode)}
  return <div className="lyrics-zone">
    <div className="lyric-toolbar">
      <button className={'motion-btn'+(performanceMode?' is-on':'')} onClick={toggleMode} aria-pressed={performanceMode} title="Limbus 演出与逐行歌词切换">
        <AudioLines size={16}/>{performanceMode?'演出':'逐行'}</button>
      <LyricLanguage hasTranslation={show.hasTranslation}/>
    </div>
    {show.loading?<div className="empty"><Disc/>正在匹配歌词</div>:!show.lines.length?
      <div className="lyric-blank"><AudioLines size={38} strokeWidth={1.2}/><h3>暂无同步歌词</h3>
        <p>载入 LRC，或在音频旁放置同名歌词文件。</p>
        {current&&<Attach show={show}/>}
        <button onClick={()=>void show.demo()}>预览桌面演出 <ArrowUpRight size={14}/></button></div>
      :performanceMode?<div className="fp-limbus">
          <LimbusPerformance lines={show.lines} getPositionSec={show.sec} onSeek={seek} color={show.cfg.color} stroke={show.cfg.stroke} shake={show.cfg.shake}/>
          {active<0&&<div className="prelude">前奏 · · ·</div>}
        </div>:<div className="lines" ref={list}>{show.lines.map((l,i)=><button key={l.timeMs+'-'+i} onClick={()=>seek(l.timeMs)}
          className={'lrc-line'+(i===active?' on':'')}><span>{l.text||'···'}</span>
          {l.translation&&<span className="lrc-translation">{l.translation}</span>}</button>)}</div>}
    <div className="lyric-bottom">{!!current&&!!show.lines.length&&<Attach show={show}/>}<Offset show={show}/>
      <button title="演出设置" onClick={()=>useStore.getState().setView('lyrics')}><SlidersHorizontal size={15}/></button></div>
  </div>
}
const Disc=()=> <Music2 size={22}/>
export function Stage({show}:{show:Show}){
  const song=useStore(s=>s.current)
  const playing=useStore(s=>s.playing)
  const sources=useStore(s=>s.sources)
  const hasSearch=sources?.providers.some(p=>p.caps.supportsSearch)
  return <div className={'stage'+(song?'':' intro-stage')}>
    <div className="stage-left">
      <div className={'record-stack'+(playing?' spinning':'')}>
        <div className="disc"><i/></div>
        <Sleeve song={song}/>
      </div>
      {song&&<div className="stage-caption"><div><h1 title={song.name}>{song.name}</h1><p>{song.artist}{song.album?' · '+song.album:''}</p></div><LikeButton song={song}/></div>}
      {song&&<div className="stage-quality"><PlaybackFeedback full/></div>}
    </div>
    {song||show.preview?<Lyrics show={show}/>:<div className="welcome">
      <span className="eyebrow"><i/> LISN &nbsp; / &nbsp; 01</span>
      <h1>从一首歌开始</h1>
      <p>打开本地音乐，或连接网易云歌单。<br/>让歌词跟着音乐，在桌面上演。</p>
      <div className="welcome-actions">
        <button className="mini-btn primary open-file" onClick={()=>void chooseMusic('files')}><FileMusic size={18}/>打开音频</button>
        <button className="mini-btn" onClick={()=>void chooseMusic('folder')}><FolderPlus size={18}/>添加文件夹</button>
      </div>
      <button className="text-link" onClick={()=>useStore.getState().setView(hasSearch?'search':'netease')}><Cloud size={16}/>{hasSearch?'在曲库中搜索':'连接我的网易云'}<ArrowUpRight size={15}/></button>
      <button className="text-link preview" onClick={()=>void show.demo()}><Captions size={17}/>预览桌面歌词</button>
    </div>}
  </div>
}
export function ShowSettings({show}:{show:Show}){
  const {cfg,change}=show
  const [size,setSize]=useState(cfg.fontSize)
  useEffect(()=>setSize(cfg.fontSize),[cfg.fontSize])
  const sample=useMemo(()=>[{timeMs:0,text:'Cherry blossoms by the lake',translation:'湖边的樱花开了'}],[])
  const mode=useStore(s=>s.settings?.lyricLanguage)
  const sampleLines=useMemo(()=>mode==='both'?sample:[{timeMs:0,text:mode==='zh'?'湖边的樱花开了':sample[0].text}],[sample,mode])
  return <div className="page scene">
    <header className="page-head"><div><span className="eyebrow">LYRICS</span><h1>桌面演出</h1></div>
      <button className={'mini-btn toggle-overlay'+(show.visible?' primary':'')} onClick={()=>void show.toggle()}><Captions size={16}/>{show.visible?'桌面歌词已开启':'开启桌面歌词'}</button></header>
    <div className="scene-grid">
      <div className="stage-preview"><div className="preview-note">LIMBUS &nbsp; / &nbsp; 逐字演出</div>
        <div className="preview-canvas" style={{color:cfg.color}}>
          <LimbusPerformance lines={sampleLines} getPositionSec={()=>2+performance.now()/1000} color={cfg.color} stroke={cfg.stroke} zoom={size/43} shake={cfg.shake}/>
        </div>
        <button className="mini-btn preview" onClick={()=>void show.demo()}>{show.preview?<X size={15}/>:<Play size={15}/>}{show.preview?'停止预览':'在桌面预览 8 秒'}</button>
      </div>
      <div className="look">
        <div><label>歌词语言</label><LyricLanguage/></div>
        <div><label>显示位置</label><div className="segments">{(['top','center','bottom'] as const).map((p,i)=>
          <button key={p} aria-pressed={p===cfg.position} onClick={()=>void change({position:p})}>{['上方','中间','下方'][i]}</button>)}</div></div>
        <div><label>字号 <b>{size}</b></label>
          <input aria-label="桌面歌词字号" style={{'--fill':(size-20)/.6+'%'} as React.CSSProperties} type="range" min="20" max="80" value={size}
            onChange={e=>setSize(+e.target.value)} onPointerUp={e=>void change({fontSize:+e.currentTarget.value})}
            onKeyUp={e=>void change({fontSize:+e.currentTarget.value})}/></div>
        <div><label>配色</label><div className="swatches">{[
          ['#fffae8','#d6922f','琥珀'],['#fff6f5','#b82c26','朱砂'],['#e0fffa','#267274','水绿'],['#ffffff','#141519','黑白']
        ].map(([color,stroke,name])=><button key={name} title={name} aria-pressed={stroke===cfg.stroke} style={{background:color,borderColor:stroke}} onClick={()=>void change({color,stroke})}/>)}</div></div>
        <div><label>震动</label><div className="segments shake-level">{[0,.55,1,1.55].map((v,i)=><button key={v} aria-pressed={(cfg.shake??1)===v} onClick={()=>void change({shake:v})}>{['关闭','轻微','标准','强烈'][i]}</button>)}</div></div>
        <div><label>辉光</label><button role="switch" aria-label="辉光" aria-checked={cfg.glow} className="switch" onClick={()=>void change({glow:!cfg.glow})}/></div>
        <div><label>时间微调</label><Offset show={show}/></div>
      </div>
    </div>
    <p className="hint">桌面歌词不拦截鼠标。暂停时保留当前句，调整时间只影响歌词。没有译文时显示原文。</p>
  </div>
}
