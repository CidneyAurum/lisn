import type { LrcLine } from './lrc'

type Measure = (text:string, size:number) => number
type Row = { chars:string[]; advances:number[]; width:number }

export interface LyricBlock {
  size:number
  translationSize:number
  width:number
  height:number
  rowCount:number
  glyphs:{ char:string; x:number; y:number }[]
  translation:{ text:string; baseline:number }[]
  second:{char:string; x:number; baseline:number}[]
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined,{granularity:'grapheme'}) : null
const units = (input:string) => {
  // 限制异常字幕的一行，避免不可信响应分配巨量画布。
  const value=input.length>1024 ? input.slice(0,1023)+'…' : input
  return segmenter ? Array.from(segmenter.segment(value),p=>p.segment) : Array.from(value)
}
const breakAt = (text:string) => /[\s\-–—/,，。！？、…\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(text)

/** 按实际字符宽度折行。保留英文单词和组合字符，超长单词才在内部拆开。 */
function wrap(chars:string[], size:number, bound:number, gap:number, measure:Measure) {
  const advances=chars.map(ch=>measure(ch,size)+gap)
  const rows:Row[]=[]
  for (let start=0;start<chars.length;) {
    let end=start, last=start, used=0
    while(end<chars.length) {
      if(end>start && used+advances[end]>bound) break
      used+=advances[end]
      if (breakAt(chars[end])) last=end+1
      end++
    }
    if(end<chars.length && last>start)end=last
    let stop=end
    while(stop>start && !chars[stop-1].trim())stop--
    if(stop>start) {
      const widths=advances.slice(start,stop)
      rows.push({chars:chars.slice(start,stop),advances:widths,width:widths.reduce((a,b)=>a+b,0)-gap})
    }
    start=end
    while(start<chars.length && !chars[start].trim())start++
  }
  return rows
}

/** 一句对应一个时间点。原文和译文各自按宽度折行，再将整个文本块放入窗口。 */
export function lyricBlock(line: Pick<LrcLine,'text'|'translation'>, maxWidth:number, maxHeight:number,
  preferred:number, measure:Measure):LyricBlock {
  const normal=units(line.text.trim())
  const translated=units(line.translation?.trim()??'')
  const width=Math.max(1,maxWidth), height=Math.max(1,maxHeight)
  let size=Math.max(1,preferred)
  for(let pass=0;;pass++) {
    const translationSize=size*.74
    const top=wrap(normal,size,width,Math.min(4,size*.09),measure)
    const bottom=wrap(translated,translationSize,width,Math.min(4,translationSize*.085),measure)
    const left=top.length*size*1.54
    const translateY=left+(bottom.length ? size*.13:0)
    const blockHeight=translateY+bottom.length*translationSize*1.4
    const blockWidth=Math.max(0,...top.map(row=>row.width),...bottom.map(row=>row.width))
    if(pass<12 && size>1 && (blockHeight>height || blockWidth>width || (pass<5 && (top.length>2 || bottom.length>2)))) {
      size=Math.max(1,size*Math.min(.89,Math.sqrt(height/Math.max(1,blockHeight)),width/Math.max(1,blockWidth)))
      continue
    }
    const glyphs=top.flatMap((row,i)=>{
      let x=(blockWidth-row.width)*.5
      return row.chars.map((char,j)=>{
        const glyph={char,x,y:i*size*1.54}
        x+=row.advances[j]
        return glyph
      })
    })
    const second=bottom.flatMap((row,i)=>{
      let x=(blockWidth-row.width)*.5
      const baseline=translateY+translationSize*(i*1.4+1)
      return row.chars.map((char,index)=>{
        const glyph={char, x, baseline}
        x+=row.advances[index]
        return glyph
      })
    })
    return {size,translationSize,second,width:blockWidth,height:blockHeight,rowCount:top.length+bottom.length,glyphs,
      translation:bottom.map((row,i)=>({text:row.chars.join(''),baseline:translateY+translationSize*(i*1.4+1)}))}
  }
}

/** 以音频位置为唯一时钟，短句在切句之前显完，长间奏不拖慢上一句。 */
export function visibleGlyphs(count:number, elapsed:number, duration?:number) {
  if (count<=0 || elapsed<0) return 0
  const usable=duration && duration>0 ? duration*.86 : Infinity
  const step=Math.min(100,usable/count)
  return Math.min(count,1+Math.floor(elapsed/step))
}
