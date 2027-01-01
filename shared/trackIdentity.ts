type Identity = { songId: string; platform: string; extra?: Record<string, unknown> }

function field(v: unknown) {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? String(v) : ''
  return typeof v === 'string' ? v.trim() : ''
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** MusicFree 的聚合键只在插件内部使用，不能直接作为平台歌曲编号。 */
export function providerTrackId(platform: string, item: Record<string,unknown> | undefined, fallback?: string) {
  const src = record(item?._src)
  const id = field(item?.id) || field(fallback)
  if (platform === 'wy') {
    const candidates = [field(record(src?.netease)?.id), field(fallback), id]
    for (const value of candidates) {
      const result = /^(?:netease_)?([1-9]\d{0,18})$/.exec(value)
      if (result) return result[1]
    }
  }
  if (platform === 'tx') {
    const qq = record(src?.qq)
    return (field(item?.songmid) || field(item?.mid) || field(qq?.mid) || field(fallback) || id).replace(/^qq_/, '')
  }
  if (platform === 'kg') return field(item?.hash) || id
  return id || field(item?.rid)
}

export function platformId(origin: Identity) {
  if (origin.platform === 'kw') return field(origin.songId).replace(/^MUSIC_/i,'')
  if (origin.platform !== 'wy' && origin.platform !== 'tx') return origin.songId
  return providerTrackId(origin.platform, record(origin.extra?.mfItem), origin.songId)
}

export function qqMediaId(origin: Identity) {
  const native = record(origin.extra?.mfItem)
  return field(record(record(native?._src)?.qq)?.mediaMid) || field(native?.strMediaMid) || field(native?.mediaId)
}
