import { Artwork } from './Artwork'
import { useEffect, useState } from 'react'
import { Play, Pause, SkipBack, SkipForward, Download, Loader2, Pin, PinOff, ListMusic, Volume2, Repeat, Repeat1, Shuffle, AudioLines, MoonStar, Maximize2, Captions, Plus } from 'lucide-react'
import { useStore, getAudio } from '../stores/store'
import { motion, AnimatePresence } from 'framer-motion'
import { LikeButton } from './LikeButton'
import { PlaybackFeedback } from './PlaybackFeedback'
import { AddToPlaylistDialog } from './SongTable'
import { LyricPanel } from './LyricPanel'
import { PlaybackProgress } from './PlaybackProgress'
import { useLimbusVisible } from '../hooks/useLimbusVisible'

const QUALITIES = [
  { id: '320k', label: '320K', tip: '320k 极品' },
  { id: '128k', label: '128K', tip: '128k 标准' },
  { id: 'flac', label: 'FLAC', tip: 'FLAC 无损' }
] as const

export function PlayerDock(): JSX.Element | null {
  const current = useStore(s => s.current)
  const playing = useStore(s => s.playing)
  const loading = useStore(s => s.loading)
  const quality = useStore(s => s.quality)
  const setQuality = useStore(s => s.setQuality)
  const stage = useStore(s => s.stage)
  const pinnedSourceId = useStore(s => s.pinnedSourceId)
  const setPinnedSource = useStore(s => s.setPinnedSource)
  const sources = useStore(s => s.sources)
  const play = useStore(s => s.play)
  const queue = useStore(s => s.queue)
  const queueIdx = useStore(s => s.queueIdx)
  const playNext = useStore(s => s.playNext)
  const playPrev = useStore(s => s.playPrev)
  const playMode = useStore(s => s.playMode)
  const cyclePlayMode = useStore(s => s.cyclePlayMode)
  const sleepTimerAt = useStore(s => s.sleepTimerAt)
  const setSleepTimer = useStore(s => s.setSleepTimer)
  const setFullPlayer = useStore(s => s.setFullPlayer)
  const limbusOn = useLimbusVisible()
  const showToast = useStore(s => s.showToast)

  const [volume, setVolume] = useState(() => {
    const saved = localStorage.getItem('lisn-volume')
    const v = saved === null ? 0.85 : Number(saved)
    return isNaN(v) ? 0.85 : Math.min(Math.max(v, 0), 1)
  })
  const [showQuality, setShowQuality] = useState(false)
  const [showPin, setShowPin] = useState(false)
  const showQueue = useStore(s => s.queueOpen)
  const setShowQueue = (flag: boolean | ((old: boolean) => boolean)) =>
    useStore.setState(s => ({ queueOpen: typeof flag === 'boolean' ? flag : flag(s.queueOpen) }))
  const [plSong, setPlSong] = useState<import('../types').Song | null>(null)
  const [showLyric, setShowLyric] = useState(false)
  const [showSleep, setShowSleep] = useState(false)

  useEffect(() => {
    getAudio().volume = volume
    localStorage.setItem('lisn-volume', String(volume))
  }, [volume])

  useEffect(() => {
    const audio = getAudio()
    const sync = () => setVolume(audio.volume)
    audio.addEventListener('volumechange', sync)
    return () => audio.removeEventListener('volumechange', sync)
  }, [])
  useEffect(() => {
    if (!showQueue && !showPin && !showQuality && !showSleep) return
    const close = () => { useStore.setState({ queueOpen: false }); setShowPin(false); setShowQuality(false); setShowSleep(false) }
    const outside = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.quality-menu, .dlg')) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', key) }
  }, [showQueue, showPin, showQuality, showSleep])
  if (!current) return null
  const local = current.key.startsWith('local:')

  const doDownload = async () => {
    if (!current) return
    await window.glass.enqueue(current, quality)
    showToast('已加入下载队列（' + current.name + ' · ' + quality.toUpperCase() + '）')
  }

  const resolvableProviders = (sources?.providers ?? []).filter(p => !p.caps.metadataOnly && p.health.status !== 'disabled')
  const qLabel = QUALITIES.find(q => q.id === quality)?.label ?? quality

  return (
    <>
      {showLyric && <LyricPanel />}
      <div className="dock glass-dock">
      {stage === 'failed' && <PlaybackFeedback />}
      <div className="dock-identity">
      {/* 左：封面 + 歌名/歌手 + 音质徽章（网易云式）;点击展开全屏播放页 */}
      <div
        className="dock-track" role="button" tabIndex={0}
        onKeyDown={e => { if (e.key === 'Enter') setFullPlayer(true) }}
        onClick={() => useStore.getState().setFullPlayer?.(true)}
        title="展开播放页 / 歌词"
        style={{ cursor: 'pointer' }}
      >
        <div className={'dock-cover' + (playing ? ' breathing' : '')}>
          <Artwork song={current} eager onReady={url => {
            const live = useStore.getState().current
            if (current && live === current && current.picUrl !== url) {
              useStore.setState({ current: { ...current, picUrl: url } })
            }
          }} />
        </div>
        <div className="dock-meta">
          <div className="dock-name" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{current?.name ?? '解析中…'}</span>
          </div>
          <div className="dock-artist">{current?.artist ?? ''}</div>
          <div className="dock-src">{stage === 'failed' ? '播放未完成' : <PlaybackFeedback />}</div>
        </div>
      </div>
      <LikeButton song={current} />
      </div>

      <div className="dock-center">
        <div className="dock-controls">
          <button
            className="ctrl-btn"
            onClick={cyclePlayMode}
            title={playMode === 'loop' ? '列表循环' : playMode === 'shuffle' ? '随机播放' : '单曲循环'}
            style={playMode !== 'loop' ? { color: '#7fd8ff' } : {}}
          >
            {playMode === 'one' ? <Repeat1 size={17} /> : playMode === 'shuffle' ? <Shuffle size={17} /> : <Repeat size={17} />}
          </button>
          <button className="ctrl-btn" onClick={playPrev} title="上一首"><SkipBack size={19} /></button>
          <button className="play-btn" title={loading ? '取消加载' : playing ? '暂停' : '播放'} onClick={() => {
            if (loading) { useStore.getState().pause(); return }
            void useStore.getState().togglePlay()
          }}>
            {loading ? <Loader2 size={19} className="spin" /> : playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
          </button>
          <button className="ctrl-btn" onClick={playNext} title="下一首"><SkipForward size={19} /></button>
        </div>
        <PlaybackProgress />
      </div>

      {/* 右：音量 / 音质 / 锁定源 / 下载 / 队列 */}
      <div className="dock-right">
        <div className="quality-menu">
          <button className="icon-btn" title="播放队列" onClick={() => { setShowQueue(v => !v); setShowQuality(false); setShowPin(false); setShowSleep(false) }}>
            <ListMusic size={17} />
          </button>
          <AnimatePresence>
            {showQueue && (
              <motion.div className="queue-pop" initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.18 }}>
                <div className="q-head">当前播放（{queue.length}）</div>
                {queue.map((s, i) => (
                  <button key={s.key + ':' + i} className={'queue-item' + (i === queueIdx ? ' on' : '')} onClick={() => { void play(s, queue); }}>
                    <span className="qi-idx">{i === queueIdx ? '♪' : String(i + 1).padStart(2, '0')}</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="qi-name">{s.name}</div>
                      <div className="qi-artist">{s.artist}</div>
                    </div>
                    <span
                      className="icon-btn accent"
                      title="加入歌单"
                      style={{ width: 22, height: 22, flexShrink: 0 }}
                      onClick={e => { e.stopPropagation(); setPlSong(s) }}
                    >
                      <Plus size={13} />
                    </span>
                  </button>
                ))}
                {!queue.length && <div className="muted" style={{ padding: '14px', fontSize: 12 }}>队列空</div>}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 音量 */}
        <div className="quality-menu" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Volume2 size={15} color="var(--text-3)" />
          <input
            type="range" min={0} max={1} step={0.01} value={volume}
            onChange={e => setVolume(Number(e.target.value))}
            style={{ width: 74, accentColor: '#39c5bb', cursor: 'pointer' }}
          />
        </div>

        {/* 音质 */}
        <div className="quality-menu">
          <button className="q-pill" title={local ? '本地文件按原音质播放' : '选择首选音质'} disabled={local} onClick={() => { setShowQuality(v => !v); setShowPin(false); setShowQueue(false) }}>
            {local ? (current.key.toLowerCase().endsWith('.flac') ? 'FLAC' : 'MP3') : qLabel}
          </button>
          <AnimatePresence>
            {showQuality && (
              <motion.div className="q-pop" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.18 }}>
                {QUALITIES.map(q => (
                  <button key={q.id} className={'q-opt' + (quality === q.id ? ' on' : '')} onClick={() => { setQuality(q.id); setShowQuality(false) }}>
                    {q.tip}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 锁定源 */}
        <div className="quality-menu">
          <button className={'icon-btn' + (pinnedSourceId ? '' : '')} title="锁定解析音源" style={pinnedSourceId ? { color: '#7fd8ff' } : {}} onClick={() => { setShowPin(v => !v); setShowQuality(false); setShowQueue(false) }}>
            {pinnedSourceId ? <Pin size={15} /> : <PinOff size={15} />}
          </button>
          <AnimatePresence>
            {showPin && (
              <motion.div className="pin-pop" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.18 }}>
                <div style={{ padding: '8px 12px', fontSize: 11, color: 'var(--text-3)' }}>
                  锁定后解析只走该音源（{sources?.mode === 'manual' ? '手动模式' : '自动模式'}）
                </div>
                <button className="q-opt" onClick={() => { setPinnedSource(null); setShowPin(false) }}>
                  <span>自动选择</span>
                </button>
                {resolvableProviders.map(p => (
                  <button key={p.id} className={'q-opt' + (pinnedSourceId === p.id ? ' on' : '')} onClick={() => { setPinnedSource(p.id); setShowPin(false) }}>
                    <span>{p.name}</span>
                    <span style={{ fontSize: 10 }}>{p.health.latencyMs ? p.health.latencyMs + 'ms' : ''}</span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <button
          className={'icon-btn' + (showLyric ? ' on' : '')}
          title="同步歌词"
          onClick={() => { setShowLyric(v => !v); setShowQueue(false); setShowQuality(false); setShowPin(false); setShowSleep(false) }}
        >
          <AudioLines size={17} />
        </button>
        <div className="quality-menu">
          <button
            className="icon-btn"
            title="睡眠定时"
            style={sleepTimerAt ? { color: '#7fd8ff' } : {}}
            onClick={() => { setShowSleep(v => !v); setShowQueue(false); setShowQuality(false); setShowPin(false); setShowLyric(false) }}
          >
            <MoonStar size={16} />
          </button>
          <AnimatePresence>
            {showSleep && (
              <motion.div className="q-pop" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.18 }}>
                <div style={{ padding: '8px 12px', fontSize: 11, color: 'var(--text-3)' }}>
                  {sleepTimerAt ? '定时中,到点自动暂停' : '播放将在选定时间后暂停'}
                </div>
                {[15, 30, 60].map(m => (
                  <button key={m} className="q-opt" onClick={() => { setSleepTimer(m); setShowSleep(false) }}>
                    <span>{m} 分钟</span>
                  </button>
                ))}
                <button className="q-opt" onClick={() => { setSleepTimer(0); setShowSleep(false) }}>
                  <span style={{ color: 'var(--danger)' }}>取消定时</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <button className="icon-btn" disabled={local} onClick={doDownload} title={'下载 ' + quality.toUpperCase()}>
          <Download size={17} />
        </button>
        <button
          className={'icon-btn' + (limbusOn ? ' on' : '')}
          title="桌面歌词(Limbus 演出悬浮窗)"
          onClick={() => { void window.glass.limbusToggle().catch(() => showToast('桌面歌词启动失败，请重试')) }}
        >
          <Captions size={17} />
        </button>
        <button className="icon-btn" title="全屏播放" onClick={() => setFullPlayer(true)}>
          <Maximize2 size={16} />
        </button>
      </div>

      <AnimatePresence>
        {plSong && <AddToPlaylistDialog song={plSong} onClose={() => setPlSong(null)} />}
      </AnimatePresence>

    </div>
    </>
  )
}
