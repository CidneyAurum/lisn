import type { Song } from '../types'

/** 只使用当前曲目已有的封面，旧歌单里常有多份原生曲目信息。 */
export function artworkUrls(song?: Song | null, override?: string): string[] {
  const urls = new Set<string>()
  const add = (raw: unknown) => {
    if (typeof raw !== 'string' || !raw.trim()) return
    const value = raw.trim()
    if (/^data:image\/(?:jpeg|png|webp|gif|avif);base64,/i.test(value)) {
      urls.add(value)
      return
    }
    try {
      const url = new URL(value.startsWith('//') ? 'https:' + value : value)
      if (/(^|\.)migu\.cn$/i.test(url.hostname)) return
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) return
      urls.add(url.href)
    } catch { /* 忽略无效的旧地址 */ }
  }
  add(override)
  if (!song?.origins?.length || song.origins.some(o => o.platform !== 'mg')) add(song?.picUrl)
  for (const origin of song?.origins || []) {
    if (origin?.platform === 'mg') continue
    const item = origin?.extra?.mfItem as Record<string, unknown> | undefined
    add(item?.artwork)
    add(item?.picUrl)
    add(origin?.extra?.artwork)
    add(origin?.extra?.picUrl)
  }
  return Array.from(urls)
}
