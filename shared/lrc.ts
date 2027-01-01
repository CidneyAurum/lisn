export interface LrcLine { timeMs: number; text: string; translation?: string }

const STAMP = /\[(\d{1,3})(?::(\d{1,2}))?(?:[.:](\d{1,3}))?]/g

function fracMs(raw: string): number {
  if (!raw) return 0
  if (raw.length === 1) return Number(raw) * 100
  if (raw.length === 2) return Number(raw) * 10
  return Number(raw.slice(0, 3))
}

/** 兼容标准 [mm:ss.xx] 与酷我的 [ss.xx] 秒制时间戳 */
export function parseLrc(lrc: string): LrcLine[] {
  const out: LrcLine[] = []
  for (const raw of lrc.split('\n')) {
    const stamps = [...raw.matchAll(STAMP)]
    if (!stamps.length) continue
    const text = raw.slice(stamps[stamps.length - 1].index! + stamps[stamps.length - 1][0].length).trim()
    for (const m of stamps) {
      const [, g1, g2, g3] = m
      const timeMs = g2 === undefined
        ? Number(g1) * 1000 + fracMs(g3 ?? '')
        : Number(g1) * 60000 + Number(g2) * 1000 + fracMs(g3 ?? '')
      out.push({ timeMs, text })
    }
  }
  return out.sort((a, b) => a.timeMs - b.timeMs)
}

export function currentIndex(lines: LrcLine[], positionSec: number): number {
  const pos = positionSec * 1000 + 300
  let low = 0
  let high = lines.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (lines[mid].timeMs <= pos) low = mid + 1
    else high = mid
  }
  return low - 1
}

export function lyricHasTimeline(raw: string): boolean {
  return parseLrc(raw).length >= 2
}

export type LyricLanguage = 'zh' | 'original' | 'both'
const han = /[\u3400-\u9fff]/
const kana = /[\u3040-\u30ff\uac00-\ud7af]/
const chinese = (text: string) => han.test(text) && !kana.test(text)
const normal = (text: string) => text.normalize('NFKC').replace(/\s+/gu,'').trim()
const clean = (s: string) => s.trim().replace(/^\uFEFF/,'')
const noTranslation = /^(?:\/\/+|纯音乐(?:，?请欣赏)?|暂无(?:翻译|歌词)|此歌曲.*暂无翻译|作词[:：]|作曲[:：]|翻译[:：]|译者[:：])/i

/** 同一文件中的等时双行合并为一个时间点。无中文时不把两句原文误作译文。 */
export function parseSynced(raw: string): LrcLine[] {
  const output: LrcLine[] = []
  const offset = Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0)
  for (const row of parseLrc(raw)) {
    const text = clean(row.text)
    const timeMs = Math.max(0, row.timeMs - (Number.isFinite(offset) ? offset : 0))
    const prev = output[output.length - 1]
    if (!prev || prev.timeMs !== timeMs) {
      output.push({timeMs, text})
      continue
    }
    if (!text || normal(prev.text) === normal(text) || (prev.translation && normal(prev.translation) === normal(text))) continue
    if (!prev.text) { prev.text = text; continue }
    if (chinese(text) && !noTranslation.test(text) && !prev.translation) prev.translation = text
    else if (chinese(prev.text) && !chinese(text) && !prev.translation) {
      prev.translation = prev.text
      prev.text = text
    } else if (!noTranslation.test(text)) prev.text += ' / ' + text
  }
  return output
}

export function lyricMode(mode: unknown): LyricLanguage {
  return mode === 'zh' || mode === 'both' ? mode : 'original'
}

export function displayLyrics(lines: LrcLine[], choice?: LyricLanguage): LrcLine[] {
  if (lyricMode(choice) === 'both') return lines
  return lines.map(({timeMs,text,translation}) => ({timeMs, text:choice === 'zh' ? translation || text : text}))
}

function timestamp(ms: number) {
  const fmt = (n:number, length=2) => String(n).padStart(length,'0')
  return '['+fmt(Math.floor(ms / 60000))+':'+fmt(Math.floor(ms / 1000) % 60)+'.'+fmt(ms % 1000,3)+']'
}

/** 按最近时间点一对一配对。先分配精确匹配，再考虑小幅偏差。 */
export function withTranslation(original?: string, translated?: string): string | undefined {
  if (!original?.trim()) return translated?.trim() || undefined
  if (!translated?.trim() || original === translated) return original
  const rows = parseSynced(original)
  const translations = parseSynced(translated)
  if (!rows.length || !translations.length) return original
  const choices = new Map<number,{text:string; distance:number}>()
  let j = 0
  for (const candidate of translations) {
    const text = candidate.text
    if (!chinese(text) || noTranslation.test(text)) continue
    while (j + 1 < rows.length && Math.abs(rows[j+1].timeMs - candidate.timeMs) < Math.abs(rows[j].timeMs - candidate.timeMs)) j++
    const row = rows[j]
    const distance = Math.abs(row.timeMs - candidate.timeMs)
    if (distance > 500 || !row.text || normal(row.text) === normal(text)) continue
    if (distance < (choices.get(j)?.distance ?? Infinity)) choices.set(j,{text,distance})
  }
  if (!choices.size) return original
  return rows.flatMap((row,i) => {
    const t = timestamp(row.timeMs)
    const alt = choices.get(i)?.text || row.translation
    return alt ? [t+row.text,t+alt] : [t+row.text]
  }).join('\n')
}

export function lyricText(input: unknown): string | undefined {
  if (typeof input === 'string') return input.trim() || undefined
  if (!input || typeof input !== 'object') return
  const obj=input as Record<string,unknown>
  const pick=(keys:string[])=>{
    for(const key of keys){
      const part = obj[key]
      const raw = typeof part === 'string' ? part : (part as {lyric?:string}|null)?.lyric
      if (typeof raw === 'string' && raw.trim()) return raw
    }
    return undefined
  }
  return withTranslation(pick(['rawLrc','lrc','lyric']),pick(['translation','tlyric','translatedLrc','transLrc','translationLrc']))
}
