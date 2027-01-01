import type { Song } from '../types'

const KEY = 'lisn-lastplay'
interface Snapshot { current: Song | null; queue: Song[]; queueIdx: number }
const isSong = (s: Song | null): s is Song => !!s && typeof s.key === 'string' &&
  typeof s.name === 'string' && Array.isArray(s.origins)

/** 老版本最多保存前 300 首，当前歌曲可能在截断区域之外。 */
export function restoreQueue(store: Pick<Storage, 'getItem'>): Snapshot {
  const empty = { current: null, queue: [], queueIdx: -1 }
  try {
    const parsed = JSON.parse(store.getItem(KEY) ?? 'null')
    if (!isSong(parsed?.current)) return empty
    const current: Song = parsed.current
    const queue: Song[] = Array.isArray(parsed.queue) ? parsed.queue.filter(isSong) : []
    let index = queue[parsed.queueIdx]?.key === current.key ? Number(parsed.queueIdx) : queue.findIndex(s => s.key === current.key)
    if (index < 0) { queue.push(current); index = queue.length - 1 }
    return { current, queue, queueIdx: index }
  } catch { return empty }
}

/** 优先保存当前曲附近的队列。空间不足逐步缩小窗口，不清理其它本地数据。 */
export function saveQueue(store: Pick<Storage, 'setItem'>, state: Snapshot): void {
  if (!state.current) return
  for (const limit of [300, 80, 20, 1]) {
    const first = Math.max(0, Math.min(state.queueIdx - Math.floor(limit / 2), state.queue.length - limit))
    const queue = state.queue.slice(first, first + limit)
    try {
      store.setItem(KEY, JSON.stringify({ schemaVersion: 1, current: state.current, queue, queueIdx: state.queueIdx - first }))
      return
    } catch { /* 尝试更小的快照，原记录仍保留。 */ }
  }
}
