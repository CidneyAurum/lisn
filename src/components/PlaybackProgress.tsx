import { useEffect, useRef, useState } from 'react'
import { getAudio, useStore } from '../stores/store'

function fmt(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '0:00'
  return Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0')
}

/** Progress events update this small subtree instead of the whole player and its dialogs. */
export function PlaybackProgress({ full = false }: { full?: boolean }): JSX.Element {
  const audio = getAudio()
  const unavailable = useStore(s => !s.streamUrl || s.stage === 'failed' || s.stage === 'resolving' || s.stage === 'recovering')
  const bar = useRef<HTMLDivElement>(null)
  const [state, setState] = useState({ time: 0, duration: 0, buffered: 0 })
  useEffect(() => {
    const update = () => {
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0
      let buffered = 0
      try { if (duration && audio.buffered.length) buffered = Math.min(1, audio.buffered.end(audio.buffered.length - 1) / duration) } catch { /* range reset */ }
      const next = { time: audio.currentTime, duration, buffered }
      setState(prev => prev.time === next.time && prev.duration === duration && prev.buffered === buffered ? prev : next)
    }
    const events = ['timeupdate', 'loadedmetadata', 'durationchange', 'progress', 'emptied']
    update()
    events.forEach(event => audio.addEventListener(event, update))
    return () => events.forEach(event => audio.removeEventListener(event, update))
  }, [audio])
  const [preview, setPreview] = useState<number | null>(null)
  useEffect(() => {
    const reset = () => setPreview(null)
    audio.addEventListener('emptied', reset)
    return () => audio.removeEventListener('emptied', reset)
  }, [audio])
  const seek = (event: React.PointerEvent, commit = false) => {
    if (unavailable || !bar.current || !state.duration) return
    const rect = bar.current.getBoundingClientRect()
    if (rect.width <= 0) return
    const time = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * state.duration
    if (!commit) { setPreview(time); return }
    setPreview(null)
    audio.currentTime = time
    setState(prev => ({ ...prev, time }))
  }
  const shownTime = unavailable ? 0 : preview ?? state.time
  const duration = unavailable ? 0 : state.duration
  const progress = <div className={full ? 'fp-progress' : 'progress'} ref={bar}
    role="slider" aria-label="播放进度" aria-disabled={unavailable} aria-valuemin={0} aria-valuemax={Math.round(duration)}
    aria-valuenow={Math.round(shownTime)} aria-valuetext={fmt(shownTime)} tabIndex={0}
    onKeyDown={e => {
      if (!duration || !['Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      const step = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -5 : 5
      const target = e.key === 'Home' ? 0 : e.key === 'End' ? state.duration : audio.currentTime + step
      audio.currentTime = Math.max(0, Math.min(target, state.duration))
      setState(prev => ({ ...prev, time: audio.currentTime }))
    }}
    onPointerDown={e => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); seek(e) } }}
    onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e) }}
    onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(e, true) }}
    onPointerCancel={() => setPreview(null)} onLostPointerCapture={() => setPreview(null)}>
    {!full && <div className="buf" style={{ ['--buf' as string]: (unavailable ? 0 : state.buffered * 100) + '%' }} />}
    <div className="fill" style={{ ['--fill' as string]: (duration ? shownTime / duration * 100 : 0) + '%' }} />
  </div>
  return full ? <>{progress}<div className="fp-times"><span>{fmt(shownTime)}</span><span>{fmt(duration)}</span></div></>
    : <div className="progress-row"><span className="time">{fmt(shownTime)}</span>{progress}<span className="time right">{fmt(duration)}</span></div>
}
