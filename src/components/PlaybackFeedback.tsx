import { officialTrack } from '../../shared/official'
import { OfficialButton, CloudMusicButton } from './OfficialAccounts'
import { AlertCircle, AudioLines, Loader2, RefreshCw, Radio, X } from 'lucide-react'
import { useStore } from '../stores/store'
import { failureLabel } from '../../shared/playback'

export function PlaybackFeedback({ full = false }: { full?: boolean }) {
  const current = useStore(s => s.current)
  const stage = useStore(s => s.stage)
  const failure = useStore(s => s.playbackError)
  const error = useStore(s => s.error)
  const resolveInfo = useStore(s => s.resolveInfo)
  const quality = useStore(s => s.quality)
  const sources = useStore(s => s.sources)
  const blocked = useStore(s => s.manualBlocked)
  const pinned = useStore(s=>s.pinnedSourceId)
  if (!current) return null
  const local = current.key.startsWith('local:')
  const revealSources = () => {
    useStore.setState({ fullPlayer: false, view: local ? 'library' : 'sources', queueOpen: false })
  }
  if (stage === 'failed' && failure) {
    const automatic = async () => {
      const changed = await useStore.getState().setPinnedSource(null)
      const state = useStore.getState()
      if (changed && state.stage === 'failed' && state.current?.key === current.key) state.retryPlayback()
    }
    return <div className={'playback-error' + (full ? ' inline' : '')} role="alert">
      <AlertCircle size={18} /><span>{failure==='locked' && current.origins.some(o=>o.providerId==='account:netease')
        ?'当前锁定来源不能直接播放账号曲目，可仅为本曲切回自动。'
        :failure === 'account' && error || failureLabel[failure]}</span>
      <div>
        {!local && <CloudMusicButton song={current} key={current.key}/>}
        {failure === 'account' && !/私人|Audius|此来源|录音版本|同版录音|-460|暂时限制/.test(error||'') && <button className="mini-btn primary" onClick={() => {
          useStore.setState({fullPlayer:false,view:'netease',queueOpen:false})
        }}>我的网易云</button>}
        {failure==='account' && /私人|原服务器/.test(error||'') && <button className="mini-btn" onClick={()=>useStore.getState().setView('server')}>管理私人曲库</button>}
        {pinned && (blocked || failure==='account' || failure==='notice') && <>
          <button className="mini-btn primary retry-once" title="跳过锁定来源，仅为这首歌尝试其它来源，下一首仍保留锁定"
            onClick={()=>useStore.getState().retryPlayback(true)}>仅本曲换源</button>
          <button className="mini-btn" onClick={() => void automatic()}>切回自动</button>
        </>}
        <button className="mini-btn" onClick={() => useStore.getState().retryPlayback()}><RefreshCw size={13} />重试</button>
        <button className="mini-btn" onClick={revealSources}><Radio size={14} />{local ? '查看本地音乐' : '更换音源'}</button>
        {!full && officialTrack(current) && <OfficialButton target={officialTrack(current)!} compact />}
        {!full && <button className="icon-btn" title="收起提示" onClick={() => useStore.getState().pause()}><X size={16} /></button>}
      </div>
    </div>
  }
  if (stage === 'resolving' || stage === 'recovering' || stage === 'buffering') {
    return <span role="status" className="playback-status busy"><Loader2 size={12} className="spin" />
      {stage === 'resolving' ? (local ? '正在打开文件' : '正在连接音源') : stage === 'recovering' ? '播放中断，正在恢复' : '正在缓冲'}
    </span>
  }
  if (failure && stage === 'paused') return <span className="playback-status">{failureLabel[failure]}</span>
  const source = sources?.providers.find(p => p.id === resolveInfo?.providerId)?.name ?? resolveInfo?.providerId
  const platformName = resolveInfo?.providerId === 'lx:pack-xinglan'
    ? ({kw:'酷我',wy:'网易云',tx:'QQ',kg:'酷狗'} as Record<string,string>)[resolveInfo.platform] : undefined
  const selected = resolveInfo?.format ?? (resolveInfo?.quality==='original'?'原始音质':resolveInfo?.quality.toUpperCase())
  const preferred = resolveInfo?.format ? (quality==='flac' && selected!=='FLAC' && resolveInfo?.providerId!=='library:local') :
    !!selected && selected!==quality.toUpperCase() && ['128K','320K','FLAC'].includes(selected)
  const label = resolveInfo?.providerId==='library:local' && selected==='PCM' ? '本地曲库 · 容错解码' : local ? '本地 · ' + (current.key.split('.').pop()?.toUpperCase() || '音频')
    : selected ? ([source,platformName].filter(Boolean).join(' / ') + ' · ' + selected + (preferred ? '  (首选 ' + quality.toUpperCase() + ')' : '')) : '点击继续播放'
  return <span className="playback-status" title={label}>
    {stage === 'playing' && <AudioLines size={12} />}<span>{label}</span>
  </span>
}
