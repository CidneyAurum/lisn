import { useState } from 'react'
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
    {badge ? <SourceBadge platform={target.site}/> : opening ? '正在打开…' : compact ? '官网播放' : name + (target.id ? ' · 打开本曲' : ' · 登录')}
    <ExternalLink size={badge ? 10 : 13}/>
  </button>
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
