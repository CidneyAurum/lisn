import { useEffect, useRef, useState } from 'react'
import { AlertCircle, AudioLines, ChevronRight, Cloud, Disc3, Folder, Headphones, Loader2, Play, Radio, ShieldCheck, X } from 'lucide-react'
import type { VersionChoice } from '../../shared/playback'
import type { Song } from '../types'
import { useStore } from '../stores/store'
import { CloudMusicButton } from './OfficialAccounts'
import { XINGLAN } from '../../shared/playback'
import { NETEASE_ID } from '../../shared/netease'

const names:Record<string,string>={kw:'酷我',tx:'QQ 音乐',kg:'酷狗',wy:'网易云',audius:'Audius',nav:'Navidrome',disk:'本地'}
const subtitle=(v:VersionChoice)=>v.recentProblem?'近期出现异常':v.kind==='library'?'独立曲库':v.matched?'同版匹配':'原条目'
export function TrackSources({song}:{song:Song}){
  const [open,show]=useState(false)
  if(song.key.startsWith('local:'))return null
  return <>
    <button className="track-sources" title="仅为当前曲目选源，保留全局偏好" onClick={()=>show(true)}>
      <Radio size={14}/>本曲来源
    </button>
    {open&&<Picker song={song} close={()=>show(false)}/>}
  </>
}

function Picker({song,close}:{song:Song;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  const [offers,set]=useState<VersionChoice[]>()
  const [allowed,consent]=useState(false)
  const [standard,setStandard]=useState(true)
  const preferred=useStore(s=>s.quality)
  const [failed,error]=useState(false)
  const pin=useStore(s=>s.pinnedSourceId)
  const current=useStore(s=>s.resolveInfo)
  const account=song.origins.some(o=>o.providerId===NETEASE_ID)
  useEffect(()=>{
    const d=ref.current!
    let active=true
    d.showModal()
    window.glass.trackChoices(song).then(rows=>{if(active)set(rows)}).catch(()=>{if(active)error(true)})
    return ()=>{active=false;d.close()}
  },[song.key])
  const choose=(v:VersionChoice)=>{
    const state=useStore.getState()
    if(state.current?.key!==song.key || (v.kind==='musicfree'&&!allowed))return
    close()
    state.playVersion({providerId:v.providerId,platform:v.platform,standard:v.kind==='musicfree'&&standard})
  }
  const group=(v:VersionChoice)=>{
    const Icon=v.kind==='account'?Cloud:v.kind==='library'?Folder:v.kind==='musicfree'?ShieldCheck:Disc3
    const active=v.providerId===current?.providerId && v.platform===current.platform
    const label=v.providerId===XINGLAN?names[v.platform]:v.kind==='musicfree'?names[v.platform]+' 插件':v.name
    return <button key={v.providerId+v.platform} className="source-choice" data-provider={v.providerId}
        data-platform={v.platform} disabled={v.kind==='musicfree'&&!allowed} onClick={()=>choose(v)}>
      <Icon size={18}/><span>{label}</span>
      <small className={v.recentProblem?'problem':''}>{active?'当前使用':subtitle(v)}</small>
      {active?<AudioLines size={17}/>:<Play size={14}/>}
    </button>
  }
  const regular=offers?.filter(v=>v.kind!=='musicfree'&&v.providerId!==XINGLAN)
  const star=offers?.filter(v=>v.providerId===XINGLAN)
  const mf=offers?.filter(v=>v.kind==='musicfree')
  return <dialog ref={ref} className="track-picker" aria-label="本曲来源" onCancel={close}
    onClick={event=>{if(event.target===ref.current)close()}}>
    <section>
      <header><h3>本曲来源</h3><button type="button" className="icon-btn" onClick={close} title="关闭"><X/></button></header>
      <div className="track-picked"><Headphones size={23}/><div><strong>{song.name}</strong><small>{song.artist}</small></div></div>
      <p>只换这一首，保留队列和{pin?'已锁定的来源':'自动选择'}。匹配到的版本仍需通过播放检查。</p>
      {account&&<p className="source-privacy"><ShieldCheck size={15}/>账号曲目不会交给社区脚本。</p>}
      {failed?<p role="alert"><AlertCircle size={16}/>暂时无法核对来源，请重试。</p>:!offers?<p role="status"><Loader2 className="spin" size={15}/>正在核对版本…</p>:null}
      {!!regular?.length&&<div className="choice-group">{regular.map(group)}</div>}
      {!!star?.length&&<><h4>星澜 · 同一个扩展的不同平台</h4><div className="choice-group">{star.map(group)}</div></>}
      {!!mf?.length&&<details className="mf-attempt">
        <summary><ChevronRight size={15}/>MusicFree · 单曲授权检查</summary>
        <p>仅用于有权访问的公开曲目。插件会向第三方服务发送这首歌的公开资料，不共享登录凭据。只接受对应平台的完整媒体，检测失败不加入默认来源。</p>
        {preferred!=='128k'&&<label>本曲音质<select aria-label="插件单曲音质" value={standard?'standard':'preferred'} onChange={e=>setStandard(e.target.value==='standard')}>
          <option value="standard">标准音质</option><option value="preferred">跟随首选 · {preferred.toUpperCase()}</option>
        </select></label>}
        <label><input type="checkbox" checked={allowed} onChange={e=>consent(e.target.checked)}/>我有权使用该来源，允许仅为本曲请求</label>
        <div className="choice-group">{mf.map(group)}</div>
      </details>}
      {offers&&!offers.length&&<p>没有匹配的站内来源。请检查账号或本地曲库。</p>}
      <footer><CloudMusicButton song={song} fromPicker onSent={close}/>
        <button className="mini-btn" onClick={()=>{close();useStore.setState({queueOpen:false,fullPlayer:false});useStore.getState().setView(account?'netease':'sources')}}>{account?'查看我的账号':'管理音源'}</button>
      </footer>
    </section>
  </dialog>
}
