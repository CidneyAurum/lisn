import { useEffect, useRef, useState } from 'react'
import { ExternalLink, ShieldCheck } from 'lucide-react'
import { officialNames, officialTrack, type OfficialTarget } from '../../shared/official'
import { useStore } from '../stores/store'
import { SourceBadge } from './SourceBadge'
import type { Song } from '../types'

export function OfficialButton({ target, compact, badge }: {
  target: OfficialTarget; compact?: boolean; badge?: boolean
}) {
  const [opening, setOpening] = useState(false)
  const name = officialNames[target.site]
  const label = target.id ? '在' + name + '官网打开本曲' : '打开' + name + '登录页'
  return <button type="button" className={badge ? 'official-badge' : 'mini-btn official-link'}
    title={label} aria-label={label} disabled={opening}
    onDoubleClick={event => event.stopPropagation()}
    onClick={async event => {
      event.stopPropagation()
      setOpening(true)
      try {
        await window.glass.openOfficial(target)
      } catch {
        useStore.getState().showToast(name + '官网暂时无法打开，请检查网络后重试')
      } finally { setOpening(false) }
    }}>
    {badge ? <SourceBadge platform={target.site}/> : opening ? '正在打开…' : compact ? '官网打开' : name + (target.id ? ' · 打开本曲' : ' · 登录')}
    <ExternalLink size={badge ? 10 : 13}/>
  </button>
}

/** 外部客户端只在点击后接管，提交请求不等于 LISN 播放成功。 */
export function CloudMusicButton({song,fromPicker=false,onSent}:{song:Song;fromPicker?:boolean;onSent?:()=>void}){
  const [ready,setReady]=useState(false)
  const [busy,setBusy]=useState(false)
  const alive=useRef(false)
  const direct=officialTrack(song,'wy')
  const lookup=useStore(s=>s.sources?.providers.some(p=>p.id==='mf:sub-wy' && p.caps.metadataOnly))
  useEffect(()=>{
    alive.current=true
    void window.glass.cloudMusicInstalled?.().then(v=>{if(alive.current)setReady(v)}).catch(()=>{})
    return ()=>{alive.current=false}
  },[])
  if(!ready || (!direct&&(!lookup || !song.album&&!song.durationMs || !song.origins.length ||
    song.origins.some(o=>!['tx','kw','kg'].includes(o.platform)))))return null
  const open=async()=>{
    setBusy(true)
    const state=useStore.getState
    try{
      const id=direct?.id??await window.glass.cloudMusicMatch(song)
      if(!alive.current || state().current?.key!==song.key || (!fromPicker&&state().stage!=='failed'))return
      if(!id){state().showToast('没有找到唯一匹配的网易云版本，未打开客户端');return}
      if(fromPicker && (state().playing||state().loading))state().pause()
      await window.glass.cloudMusicPlay(id)
      onSent?.()
      if(alive.current)state().showToast('已发送至网易云客户端，请在客户端查看授权和播放状态')
    }catch{if(alive.current)state().showToast('客户端未能打开，请检查网易云安装或在官网查看')}
    finally{if(alive.current)setBusy(false)}
  }
  return <button className="mini-btn cloud-client" disabled={busy} onClick={()=>void open()}
    title={direct?'交给网易云客户端播放，使用客户端的登录与播放权限':'用已启用的检索插件核对同版歌曲，匹配后交给网易云客户端播放'}>
    <ExternalLink size={13}/>{busy?'核对中…':'网易云客户端播放'}</button>
}

export function OfficialTrackLinks({ song }: { song?: Song | null }) {
  const targets = (['wy', 'tx'] as const).flatMap(site => officialTrack(song, site) ?? [])
  return !targets.length ? null : <div className="official-tracks">
    {targets.map(t => <OfficialButton key={t.site} target={t}/>)}
  </div>
}

export function OfficialAccounts() {
  const current = useStore(s => s.current)
  return <div className="official-accounts">
    <div className="official-intro"><ShieldCheck size={20}/>
      <div><strong>官方账号</strong><p>在「我的网易云」扫码，或确认连接内置官网会话。QQ 仅在官网播放。</p></div>
    </div>
    <button className="mini-btn primary" onClick={()=>useStore.getState().setView('netease')}>我的网易云</button>
    <div className="official-actions">
      <OfficialButton target={{site:'wy'}}/><OfficialButton target={{site:'tx'}}/>
    </div>
    {current && <OfficialTrackLinks song={current}/>}
  </div>
}
