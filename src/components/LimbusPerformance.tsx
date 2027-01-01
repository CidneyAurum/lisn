import { lyricBlock, visibleGlyphs, type LyricBlock } from '../../shared/lyricLayout'
import { useEffect, useRef } from 'react'
import type { LrcLine } from '../utils/lrc'

/**
 * Limbus 歌词演出模式(Canvas)
 * 移植自 LimbusLyricSimulator 演出方案:逐字显现 + 字符抖动 + 旧行淡出上升
 * 配色:奶白 #fffeef / 金描边 #d8a523(Limbus 标志性)
 * 与 LRC 时间轴同步:按行时长插值逐字显现;暂停时因 position 冻结而自然停格
 */

interface FadingLine {
  block: LyricBlock
  alpha: number
  y: number
  angle: number
}

// 伴奏/职员表过滤(思路来自 LLS 的 lyric_config 正则)
const FILTER_RE = /(作词|作曲|编曲|混音|和声|监制|吉他|贝斯|键盘|鼓|Inst\b|instrumental)/i

const TEXT_COLOR = '#fffeef'
const STROKE_COLOR = '#d8a523'

interface Props {
  lines: LrcLine[]
  getPositionSec: () => number
  onSeek?: (ms: number) => void
  color?:string
  stroke?:string
  zoom?: number
}

export function LimbusPerformance({ lines, getPositionSec, onSeek, color=TEXT_COLOR, stroke=STROKE_COLOR,zoom=1 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const propsRef = useRef({ lines, getPositionSec, onSeek })
  propsRef.current = { lines, getPositionSec, onSeek }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    let stopped = false

    const resize = () => {
      const rect = canvas.parentElement?.getBoundingClientRect()
      if (rect) {
        const width=Math.max(320,Math.floor(rect.width))
        const height=Math.max(240,Math.floor(rect.height))
        // ResizeObserver 在首次绘制后还会回调。重复赋值会清空暂停中的画布。
        if(canvas.width!==width)canvas.width=width
        if(canvas.height!==height)canvas.height=height
      }
    }
    resize()
    const ro = new ResizeObserver(resize)
    if (canvas.parentElement) ro.observe(canvas.parentElement)

    // 演出状态
    const fading: FadingLine[] = []
    let lastLineIdx = -1
    let renderedLines: LrcLine[] | null = null
    let shakeSeed: number[] = []
    let activeBlock: LyricBlock | undefined
    let blockKey = ''
    let priorTime = -1
    let priorWidth = 0, priorHeight = 0

    const setFont = (px: number) => {
      ctx.font = `bold ${px}px "Microsoft YaHei", "PingFang SC", sans-serif`
    }

    const render = () => {
      if (stopped) return
      const { lines: lrcLines, getPositionSec } = propsRef.current
      if (renderedLines !== lrcLines) {
        renderedLines = lrcLines
        lastLineIdx = -1
        blockKey = ''
        priorTime=-1
        fading.length = 0
      }
      const W = canvas.width
      const H = canvas.height
      const now = performance.now()
      const posMs = getPositionSec() * 1000
      if (priorTime===posMs && priorWidth===W && priorHeight===H && !fading.length) {
        raf=requestAnimationFrame(render)
        return
      }
      priorTime=posMs;priorWidth=W;priorHeight=H

      ctx.clearRect(0, 0, W, H)

      // 定位当前行
      let cur = -1
      for (let i = 0; i < lrcLines.length; i++) {
        if (lrcLines[i].timeMs <= posMs) cur = i
        else break
      }

      let line: LrcLine | null = null
      let lineDur = 4000
      if (cur >= 0) {
        const cand = lrcLines[cur]
        if (!FILTER_RE.test(cand.text)) {
          line = cand
          lineDur = (lrcLines[cur + 1]?.timeMs ?? Infinity) - cand.timeMs
        }
      }

      const rows = line?.translation ? '2' : line ? '1' : '0'
      if (canvas.dataset.rows !== rows) canvas.dataset.rows = rows

      // 行切换:旧行推入淡出数组,重置抖动种子
      if (line && cur !== lastLineIdx) {
        const prevText = lastLineIdx >= 0 && lastLineIdx < lrcLines.length ? lrcLines[lastLineIdx].text : null
        if (prevText && !FILTER_RE.test(prevText) && activeBlock?.rowCount===1 && !line.translation) {
          fading.push({
            block: activeBlock,
            alpha: 1,
            y: (H-activeBlock.height)/2,
            angle: (Math.random() * 16 - 8) * Math.PI / 180,
          })
          if (fading.length > 4) fading.shift()
        }
        lastLineIdx = cur
      }

      // 跳转或切换语言后不再显示已经过时的淡出行。
      if (!line) { fading.length=0; lastLineIdx=-1; activeBlock=undefined; blockKey='' }
      // ---- 淡出的旧行(上升 + 淡出,微透视斜排) ----
      for (let fi = fading.length - 1; fi >= 0; fi--) {
        const f = fading[fi]
        f.alpha -= 0.012
        f.y -= 0.9
        if (f.alpha <= 0) { fading.splice(fi, 1); continue }
        const b=f.block
        setFont(b.size)
        ctx.save()
        ctx.globalAlpha=Math.max(0,f.alpha)*.62
        ctx.translate(W/2,f.y)
        ctx.rotate(f.angle)
        ctx.textBaseline='alphabetic'
        for (const glyph of b.glyphs) {
          const x=glyph.x-b.width/2
          const y=glyph.y+b.size
          ctx.fillStyle=stroke
          ctx.fillText(glyph.char,x+2,y+2)
          ctx.fillStyle=color
          ctx.fillText(glyph.char,x,y)
        }
        ctx.restore()
      }

      // ---- 当前行(逐字显现 + 抖动) ----
      if (line) {
        const key=[cur,W,H].join('/')
        if(!activeBlock||blockKey!==key) {
          activeBlock=lyricBlock(line,W*.89,H*.86,Math.min(44,Math.max(22,W/18))*zoom,(ch,px)=>{
            setFont(px)
            return ctx.measureText(ch).width
          })
          shakeSeed=activeBlock.glyphs.map(()=>Math.random()*Math.PI*2)
          canvas.dataset.renderedRows=String(activeBlock.rowCount)
          blockKey=key
        }
        const b=activeBlock
        const left=(W-b.width)/2
        const top=(H-b.height)/2
        const shown=visibleGlyphs(b.glyphs.length,posMs-line.timeMs,lineDur)
        setFont(b.size)
        ctx.textBaseline='alphabetic'
        for (const [i,glyph] of b.glyphs.entries()) {
          const x=left+glyph.x
          const y=top+glyph.y+b.size
          const jx = Math.sin(now / 90 + shakeSeed[i] * 7) * Math.min(1.7,b.size*.035)
          const jy = Math.cos(now / 110 + shakeSeed[i] * 11) * Math.min(1.2,b.size*.03)
          if (i < shown) {
            ctx.save()
            ctx.globalAlpha = 0.85
            ctx.fillStyle = stroke
            ctx.fillText(glyph.char, x + jx + Math.min(2.5,b.size*.065), y + jy + Math.min(2.5,b.size*.065))
            ctx.fillStyle = '#0d0d0d'
            ctx.globalAlpha = 0.6
            ctx.fillText(glyph.char, x + jx + 1.2, y + jy + 1.2)
            ctx.fillStyle = color
            ctx.globalAlpha = 1
            ctx.fillText(glyph.char, x + jx, y + jy)
            ctx.restore()
          } else {
            ctx.save()
            ctx.globalAlpha = 0.12
            ctx.fillStyle = color
            ctx.fillText(glyph.char, x, y)
            ctx.restore()
          }
        }
        if (b.translation.length) {
          ctx.save()
          setFont(b.translationSize)
          ctx.textAlign = 'center'
          ctx.textBaseline = 'alphabetic'
          ctx.fillStyle = '#f3deac'
          ctx.shadowColor = '#0a0a0a'
          ctx.shadowBlur = 6
          for (const row of b.translation) ctx.fillText(row.text,W/2,top+row.baseline,b.width)
          ctx.restore()
        }
      }

      raf = requestAnimationFrame(render)
    }

    raf = requestAnimationFrame(render)

    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [color,stroke,zoom])

  // 点击左/右半区 = 上一行/下一行起点
  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { lines, getPositionSec, onSeek } = propsRef.current
    if (!onSeek || !lines.length) return
    const posMs = getPositionSec() * 1000
    let cur = -1
    for (let i = 0; i < lines.length; i++) if (lines[i].timeMs <= posMs) cur = i
    const rect = e.currentTarget.getBoundingClientRect()
    const next = e.clientX - rect.left < rect.width / 2 ? cur - 1 : cur + 1
    const target = lines[Math.max(0, Math.min(lines.length - 1, next))]
    if (target) onSeek(target.timeMs)
  }

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      style={{ width: '100%', height: '100%', cursor: 'pointer', display: 'block' }}
    />
  )
}
