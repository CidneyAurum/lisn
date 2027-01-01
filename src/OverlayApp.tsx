import { lyricBlock, visibleGlyphs, type LyricBlock } from '../shared/lyricLayout'
import { useEffect, useRef, useState } from 'react'

/**
 * 桌面歌词悬浮窗(独立置顶窗口)
 * 忠实移植 TempuraYMY0728/Limbus-Like-Lyric-Simulator 的 effect.py 演出:
 *  - LRC 时间轴驱动,100ms/字 逐字显现(未显现字符不绘制)
 *  - 抖动:每 143ms 每字符随机目标 ±2px,当前值向目标插值 0.3(跳动质感)
 *  - 句完成后保持显现在原地,下一行时间到才切句(等价上游 2000ms 停留)
 *  - 旧句入淡出队列:保持原字号/角度/位置,alpha -8/30ms,y -1.5/30ms(向上飘散)
 *  - 新句位置随机(按配置垂直区间)、随机角度 -10°~10°
 *  - 透视:fw = 1 + px·rx + py·ry,字符位置与字号除以 fw
 *  - 双层绘制:金描边阴影(offset 3,3)+ 奶白主体(#fffeef/#d8a523)
 * 性能:字符精灵缓存(阴影/辉光只渲染一次,帧内仅 drawImage)+ 30fps 上限
 *      + 闲置自动停机(无当前行/暂停定格时零循环开销,数据变化唤醒)
 * 数据:主窗口经主进程推送 overlay:lyrics / overlay:pos(60ms 节流)
 * 交互:整窗点击穿透,关闭只从应用内部
 */

interface PushedLyrics {
  lines: { timeMs: number; text: string; translation?: string }[]
  title: string
  artist: string
  loading?: boolean
}

interface OverlayCfg { color: string; stroke: string; fontSize: number; glow: boolean; position?: 'top' | 'center' | 'bottom' }

declare global {
  interface Window {
    overlayBridge: {
      onLyrics(cb: (data: PushedLyrics) => void): () => void
      onPos(cb: (sec: number,advancing:boolean) => void): () => void
      onConfig(cb: (cfg: OverlayCfg) => void): () => void
    }
    overlayControls: {
      ready(): void
      setLocked(v: boolean): void
    }
  }
}

const CREDIT_PATTERNS = [
  /作词/, /作曲/, /编曲/, /制作人/, /OP[：:]/, /SP[：:]/, /原唱/, /翻唱/, /混音/, /录音/,
  /和声/, /监制/, /统筹/, /企划/, /出品/, /封面/, /曲\s*[：:]/, /词\s*[：:]/,
  /吉他\s*[：:]/, /贝斯\s*[：:]/, /鼓\s*[：:]/, /键盘\s*[：:]/, /弦乐\s*[：:]/,
  /program(ming)?\s*[：:]/i, /produced\s+by/i, /written\s+by/i, /composed\s+by/i, /arranged\s+by/i, /mixed\s+by/i, /mastered\s+by/i,
]
const INST_PATTERNS = [
  /\(inst\.?\)/i, /（inst\.?）/i, /\[inst\.?\]/i, /【inst\.?】/i, /\binst\.?$/i,
  /instrumental/i, /纯音乐/, /伴奏/, /off\s*vocal/i, /offvocal/i, /カラオケ/i, /karaoke/i,
]
const isFilteredLine = (t: string) => CREDIT_PATTERNS.some(re => re.test(t)) || INST_PATTERNS.some(re => re.test(t)) ||
  !t.trim()
// LRC 头部元数据行(「歌名 - 歌手 (Romanization)」):含歌手名且带连字符的短行
const isMetaLine = (t: string, artist: string) =>
  artist.length >= 2 && t.length < 60 && /[-–—]/.test(t) && t.includes(artist)

const GLOW_PAD = 22
const SHADOW_OFF = 3
const FONT_STACK = 'Mikodacs, "Source Han Sans SC", "Microsoft YaHei"'
const fontOf = (px: number) => `700 ${px}px ${FONT_STACK}`

/** 字符精灵:阴影+辉光+主体一次渲染,运行期仅 drawImage */
function makeCharSprite(ch: string, fontPx: number, color: string, stroke: string, glow: boolean): HTMLCanvasElement {
  const measure = document.createElement('canvas').getContext('2d')!
  measure.font = fontOf(fontPx)
  const w = Math.ceil(measure.measureText(ch).width)
  const h = Math.ceil(fontPx * 1.35)
  const cv = document.createElement('canvas')
  cv.width = w + GLOW_PAD * 2 + SHADOW_OFF
  cv.height = h + GLOW_PAD * 2 + SHADOW_OFF
  const c = cv.getContext('2d')!
  c.font = fontOf(fontPx)
  c.textBaseline = 'alphabetic'
  const bx = GLOW_PAD
  const by = GLOW_PAD + Math.ceil(fontPx)
  c.fillStyle = stroke
  c.fillText(ch, bx + SHADOW_OFF, by + SHADOW_OFF)
  if (glow) { c.shadowColor = stroke; c.shadowBlur = 14 }
  c.fillStyle = color
  c.fillText(ch, bx, by)
  return cv
}

interface Shake { x: number; y: number; tx: number; ty: number }
interface FadingLine {
  sprite: HTMLCanvasElement
  alpha: number
  x: number
  y: number
}

export function OverlayApp(): JSX.Element {
  const [ready, setReady] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const lyricsRef = useRef<PushedLyrics | null>(null)
  const posRef = useRef(0)
  const posChangedAtRef = useRef(0)
  const advancing=useRef(false)
  const cfgRef = useRef<OverlayCfg>({ color: '#fffeef', stroke: '#d8a523', fontSize: 42, glow: true })
  const wakeRef = useRef<() => void>(() => {})

  useEffect(() => {
    const bridge = window.overlayBridge
    if (!bridge) return
    const offLyrics = bridge.onLyrics(data => {
      lyricsRef.current = data
      wakeRef.current()
    })
    const offPos = bridge.onPos((sec,run) => {
      if (!Number.isFinite(sec)) return
      posRef.current=sec
      advancing.current=run
      posChangedAtRef.current=performance.now()
      wakeRef.current()
    })
    const offConfig = bridge.onConfig?.(cfg => {
      const next = { ...cfgRef.current, ...cfg }
      next.fontSize = Number.isFinite(next.fontSize) ? Math.max(20, Math.min(80, next.fontSize)) : 42
      cfgRef.current = next
      wakeRef.current()
    })
    window.overlayControls?.ready()
    setReady(true)
    return () => { offLyrics(); offPos(); offConfig?.() }
  }, [])

  useEffect(() => {
    if (!ready) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let stopped = false
    Promise.all([
      document.fonts.load('700 34px Mikodacs'),
      document.fonts.load('700 34px "Source Han Sans SC"'),
    ]).then(() => wakeRef.current()).catch(() => {})

    const resize = () => {
      const w = canvas.parentElement?.clientWidth ?? 800
      const h = canvas.parentElement?.clientHeight ?? 300
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; wakeRef.current() }
    }
    resize()
    const ro = new ResizeObserver(resize)
    if (canvas.parentElement) ro.observe(canvas.parentElement)

    // ---- 演出状态机(对齐 effect.py) ----
    let shownIdx = -1
    let signature = ''
    let waitingKey = ''
    let lastTrack = ''
    let chars: string[] = []
    let charShown = 0
    let anchor = { x: 0, y: 0, angle: 0 }
    let fontPx = 42
    let persp = { px: 0, py: 0, sx: 1 }
    let block: LyricBlock | undefined
    let charSprites: HTMLCanvasElement[] = []
    let lineSprite: HTMLCanvasElement | null = null
    let linePad = GLOW_PAD + SHADOW_OFF
    const shakes: Shake[] = []
    const fading: FadingLine[] = []
    let shakeTimer = 0
    let fadeTimer = 0
    let lastDrawn = 0

    const drawTranslation = (c:CanvasRenderingContext2D,b:LyricBlock,cfg:OverlayCfg,x:number,y:number) => {
      if(!b.translation.length)return
      c.save()
      c.font=fontOf(b.translationSize)
      c.textAlign='center'
      c.textBaseline='alphabetic'
      c.lineJoin='round'
      c.lineWidth=Math.max(2,b.translationSize/9)
      c.strokeStyle='rgba(0,8,16,.86)'
      c.fillStyle=cfg.color
      for (const row of b.translation) {
        c.strokeText(row.text, x+b.width/2, y+row.baseline, b.width)
        c.fillText(row.text, x+b.width/2, y+row.baseline, b.width)
      }
      c.restore()
    }
    const buildLineSprites = (cfg: OverlayCfg,b:LyricBlock) => {
      charSprites = chars.map(ch => makeCharSprite(ch, fontPx, cfg.color, cfg.stroke, cfg.glow))
      const pad=GLOW_PAD+SHADOW_OFF
      const cv=document.createElement('canvas')
      cv.width=Math.max(1,Math.ceil(b.width)+2*pad)
      cv.height=Math.max(1,Math.ceil(b.height)+2*pad)
      const c=cv.getContext('2d')!
      b.glyphs.forEach((g,i)=>c.drawImage(charSprites[i],pad+g.x-GLOW_PAD,pad+g.y-GLOW_PAD))
      drawTranslation(c,b,cfg,pad,pad)
      lineSprite=cv
      linePad=pad
    }

    /** 单帧;返回 false 表示进入闲置(调用方停止调度) */
    const render = (): boolean => {
      const W = canvas.width
      const H = canvas.height
      const now = performance.now()
      // 用实际音频进度做锚点，短暂补间；缓冲、暂停和跳转时立即停住。
      const posMs = posRef.current*1000 + (advancing.current ? Math.min(350,now-posChangedAtRef.current):0)
      const lines = lyricsRef.current?.lines ?? []
      const cfg = cfgRef.current
      const paused = !advancing.current || now - posChangedAtRef.current > 450

      // ---- 定位当前行(跳过职员表/伴奏/元数据行) ----
      const artist = lyricsRef.current?.artist ?? ''
      let cur = -1
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].timeMs <= posMs && !isFilteredLine(lines[i].text) && !isMetaLine(lines[i].text, artist)) cur = i
      }

      // 前奏或无同步歌词时仍显示曲目信息。暂停只冻结画面，不能擦掉最后一行。
      const rows = cur < 0 ? '0' : lines[cur].translation ? '2' : '1'
      if (canvas.dataset.rows !== rows) canvas.dataset.rows = rows
      const mode = cur < 0 ? 'waiting' : 'line'
      if (canvas.dataset.mode !== mode) canvas.dataset.mode = mode
      if (canvas.dataset.index !== String(cur)) canvas.dataset.index = String(cur)
      const track = lyricsRef.current
      const name = [track?.title, artist].filter(Boolean).join(' · ')
      const style = [cfg.fontSize, cfg.position, cfg.color, cfg.stroke, cfg.glow, W, H].join('|')
      if (cur < 0) {
        const label = name || '桌面歌词已开启'
        const id = JSON.stringify([style, label, lines.length > 0, track?.loading])
        if (waitingKey !== id) {
          waitingKey = id
          ctx.clearRect(0, 0, W, H)
          ctx.save()
          const size = Math.min(38, Math.max(18, cfg.fontSize * .68))
          const y = H * (cfg.position === 'bottom' ? .78 : cfg.position === 'center' ? .45 : .12)
          ctx.font = fontOf(size)
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.lineWidth = Math.max(2, size / 9)
          ctx.lineJoin = 'round'
          ctx.strokeStyle = 'rgba(0, 8, 16, .84)'
          ctx.fillStyle = cfg.color
          ctx.strokeText(label, W / 2, y, W * .88)
          ctx.fillText(label, W / 2, y, W * .88)
          if (name && !lines.length) {
            ctx.font = fontOf(Math.min(18, size * .68))
            const hint = track?.loading ? '正在匹配同步歌词…' : '暂无同步歌词'
            ctx.strokeText(hint, W / 2, y + size + 6)
            ctx.fillText(hint, W / 2, y + size + 6)
          }
          ctx.restore()
        }
        shownIdx = -1
        signature = ''
        lastTrack = name
        fading.length = 0
        return false
      }
      waitingKey = ''
      const identity = JSON.stringify([style, name, cur, lines[cur].text, lines[cur].translation, lines[cur].timeMs])
      if (signature !== identity && (cur === shownIdx || lastTrack !== name)) {
        shownIdx = -1
        fading.length = 0
      }
      lastTrack = name
      signature = identity

      // ---- 切句 ----
      if (cur !== shownIdx) {
        if (shownIdx >= 0 && charShown > 0 && lineSprite) {
          fading.push({ sprite: lineSprite, alpha: 255, x: anchor.x - linePad, y: anchor.y - linePad })
          if (fading.length > 4) fading.shift()
        }
        shownIdx = cur
        if (cur >= 0) {
          charShown=0
          const m=document.createElement('canvas').getContext('2d')!
          const desired=Math.min(cfg.fontSize * Math.max(1,W/1200), Math.max(20,W/14))
          block=lyricBlock(lines[cur],W*.89,H*.8,desired,(ch,px)=>{
            m.font=fontOf(px)
            return m.measureText(ch).width
          })
          canvas.dataset.renderedRows=String(block.rowCount)
          fontPx=block.size
          chars=block.glyphs.map(g=>g.char)
          const totalW=block.width
          const zone = cfg.position ?? 'top'
          const yMin = zone === 'top' ? 0.06 : zone === 'center' ? 0.14 : 0.34
          const yMax = zone === 'top' ? 0.40 : zone === 'center' ? 0.56 : 0.74
          const freeHeight=Math.max(0,H-block.height-12)
          const low=Math.min(freeHeight,H*yMin)
          anchor.x=W*.05+Math.random()*Math.max(0,W*.9-totalW)
          anchor.y=low+Math.random()*Math.max(0,Math.min(freeHeight,H*yMax-block.height)-low)
          // 多行作为整体布局。单行的旋转也要为左右端点预留空间。
          const margin=Math.max(0,Math.min(anchor.y-8,freeHeight-anchor.y))
          const tilt=block.rowCount>1?0:Math.min(9,margin/Math.max(1,totalW)*45)
          anchor.angle=(Math.random()*2-1)*tilt
          const relX = (anchor.x + totalW / 2 - W / 2) / (W / 2)
          const relY = (anchor.y - H / 2) / (H / 2)
          persp = block.rowCount>1 ? {px:0,py:0,sx:1} : { px: 0.00005 * relX, py: 0.0003 * relY, sx: 1 + 0.03 * Math.max(0, relX) }
          shakes.length = 0
          for (let i = 0; i < chars.length; i++) shakes.push({ x: 0, y: 0, tx: 0, ty: 0 })
          buildLineSprites(cfg,block)
        }
      }

      if (cur >= 0) {
        const duration = (lines[cur+1]?.timeMs ?? Infinity)-lines[cur].timeMs
        charShown=visibleGlyphs(chars.length,posMs-lines[cur].timeMs,duration)
      }

      // ---- 抖动(143ms 节拍) ----
      if (!paused && now - shakeTimer > 143) {
        shakeTimer = now
        for (const sh of shakes) {
          sh.tx = Math.random() * 4 - 2
          sh.ty = Math.random() * 4 - 2
          sh.x += (sh.tx - sh.x) * 0.3
          sh.y += (sh.ty - sh.y) * 0.3
        }
      }

      // ---- 淡出行更新(30ms 节拍) ----
      if (now - fadeTimer > 30) {
        fadeTimer = now
        for (let fi = fading.length - 1; fi >= 0; fi--) {
          const f = fading[fi]
          f.alpha -= 8
          f.y -= 1.5
          if (f.alpha <= 0) fading.splice(fi, 1)
        }
      }

      // ---- 绘制(30fps 上限) ----
      if (paused || now - lastDrawn >= 33) {
        lastDrawn = now
        ctx.clearRect(0, 0, W, H)
        for (const f of fading) {
          ctx.globalAlpha = Math.max(0, f.alpha / 255)
          ctx.drawImage(f.sprite, f.x, f.y)
        }
        ctx.globalAlpha = 1
        if (cur >= 0 && charShown > 0 && block) {
          const rad = (anchor.angle * Math.PI) / 180
          // 字符图片已经包含从顶边到基线的一段距离，这里只减去辉光留白。
          for (let i = 0; i < charShown && i < chars.length; i++) {
            const sp = charSprites[i]
            if (!sp) continue
            const cursor = block.glyphs[i].x
            const rx = cursor * Math.cos(rad)
            const ry = cursor * Math.sin(rad) + block.glyphs[i].y
            const fw = Math.min(1.6, Math.max(0.6, 1 + persp.px * rx + persp.py * ry))
            const dx = anchor.x + (persp.sx * rx) / fw
            const dy = anchor.y + ry / fw
            const jx = shakes[i]?.x ?? 0
            const jy = shakes[i]?.y ?? 0
            ctx.drawImage(
              sp,
              dx + jx - GLOW_PAD / fw, dy + jy - GLOW_PAD / fw,
              sp.width / fw, sp.height / fw,
            )
          }
          drawTranslation(ctx,block,cfg,anchor.x,anchor.y)
        }
      }
      return !paused || fading.length > 0
    }

    // ---- 循环驱动:闲置自动停机,数据变化唤醒 ----
    let rafActive = false
    const frame = () => {
      if (stopped || !rafActive) return
      if (render()) requestAnimationFrame(frame)
      else rafActive = false
    }
    wakeRef.current = () => {
      if (!stopped && !rafActive) {
        rafActive = true
        requestAnimationFrame(frame)
      }
    }
    wakeRef.current()
    return () => { stopped = true; rafActive = false; wakeRef.current = () => {}; ro.disconnect() }
  }, [ready])

  return (
    <div className="limbus-overlay">
      <canvas ref={canvasRef} className="lo-canvas" />
    </div>
  )
}
