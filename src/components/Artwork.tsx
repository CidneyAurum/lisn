import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Disc3 } from 'lucide-react'
import type { Song } from '../types'
import { artworkUrls } from '../utils/artwork'

type Props = {
  song?: Song | null
  src?: string
  className?: string
  eager?: boolean
  background?: boolean
  fallback?: ReactNode
  onReady?: (url: string) => void
}

// 只在当前会话内记住故障地址。离线后重新联网可再次尝试。
const failed = new Map<string, number>()
function remember(url: string) {
  if (!/^https?:/.test(url)) return
  failed.set(url, Date.now() + 60_000)
  if (failed.size > 256) failed.delete(failed.keys().next().value!)
}

export function Artwork(props: Props): JSX.Element {
  const urls = useMemo(() => artworkUrls(props.song, props.src), [props.song, props.src])
  // 旧图片的错误、超时和异步补图不能更改新曲目。
  return <Picture key={JSON.stringify([props.song?.key, urls])} {...props} urls={urls} />
}

function Picture({ song, className = '', eager, background, fallback, onReady, urls }: Props & { urls: string[] }) {
  const box = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(!!eager)
  const [attempt, setAttempt] = useState(0)
  const [good, setGood] = useState('')
  const [extra, setExtra] = useState('')
  const options = useMemo(() => {
    const allowed = urls.filter(url => (failed.get(url) ?? 0) < Date.now())
    return allowed.length ? allowed : urls
  }, [urls])
  const current = options[attempt] ?? (attempt === options.length ? extra : '')
  const retry = () => {
    if (current) remember(current)
    setAttempt(old => old === attempt ? old + 1 : old)
  }
  useEffect(() => {
    if (visible || !box.current) return
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setVisible(true)
    }, { rootMargin: '150px' })
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [visible])
  useEffect(() => {
    if (!visible || !current || good === current) return
    const timer = setTimeout(retry, attempt + 1 < options.length ? 1800 : 7500)
    return () => clearTimeout(timer)
  }, [current, good, visible, attempt, options.length])
  useEffect(() => {
    if (!visible || !song || attempt !== options.length || extra) return
    const local=song.key.startsWith('local:') || song.origins.some(o=>o.providerId==='library:navidrome')
    const canRefresh = local || song.origins?.some(o => o.extra?.picId || ['wy', 'tx'].includes(o.platform))
    if (!canRefresh || (!local && !eager && !urls.length)) return
    let alive = true
    window.glass.pic({ ...song, picUrl: undefined }).then(url => {
      if (!alive || !url) return
      const next = artworkUrls(undefined, url)[0]
      if (next && !urls.includes(next)) setExtra(next)
    }).catch(() => {})
    return () => { alive = false }
  }, [visible, song, urls, options.length, attempt, extra, eager])
  const ready = !!current && good === current
  return <span ref={box} className={'lisn-art ' + className} data-art={ready ? 'ready' : current ? 'pending' : 'empty'} aria-hidden="true">
    {!ready && !background && (fallback ?? <span className="lisn-record"><Disc3 size="54%" strokeWidth={1.6}/></span>)}
    {visible && current && <img key={current} alt="" src={current} decoding="async" draggable={false}
      referrerPolicy="no-referrer" style={{ visibility: ready ? 'visible' : 'hidden' }}
      onLoad={e => {
        if (!e.currentTarget.naturalWidth || !e.currentTarget.naturalHeight) { retry(); return }
        failed.delete(current)
        setGood(current)
        onReady?.(current)
      }} onError={retry} />}
  </span>
}
