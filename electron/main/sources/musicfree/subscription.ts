import { providerTrackId } from '../../../../shared/trackIdentity'
import { createHash } from 'node:crypto'
import catalog from '../../../../shared/musicfree-subscription.json'
import type { Song, SongOrigin } from '../spi'
import type { MfSourceEntry } from './manager'

/** 入选的检索与歌词插件。用户启用后再下载，不能用远程清单中的新地址覆盖固定版本。 */
export const reviewedPlugins: MfSourceEntry[] = catalog.plugins.map(row => ({
  id: row.id, name: row.name + ' · 社区', enabled:false, platform:row.platform,
  file:row.file, repo:catalog.repo, branch:catalog.revision,
  rawUrl:'https://raw.githubusercontent.com/'+catalog.repo+'/'+catalog.revision+'/'+row.file,
  jsdelivrUrl: row.entry, version:row.version
}))
export function verifyPlugin(id:string, code:string): void {
  const row=catalog.plugins.find(item=>item.id===id)
  if (row && createHash('sha256').update(code).digest('hex')!==row.sha256) throw Error('插件校验不一致')
}

const text=(s:unknown)=>typeof s==='string'||typeof s==='number'?String(s).trim():''
const normal=(s:unknown)=>text(s).normalize('NFKC').toLowerCase().replace(/\s+/g,'')
export function trackId(raw:Record<string,unknown>, platform:string): string {
  if (platform==='mg') return text(raw.copyrightId) || text(raw.id)
  return providerTrackId(platform,raw)
}

/** 旧歌单缺少插件私有条目时，通过同平台搜索恢复。不得凭同名或首条结果猜歌。 */
export function matchSong(rows: Record<string,unknown>[], origin: SongOrigin, song: Song) {
  const prior = origin.extra?.mfItem as Record<string,unknown> | undefined
  const wanted = new Set([origin.songId, origin.hash, origin.copyrightId, providerTrackId(origin.platform,prior,origin.songId)]
    .map(text).filter(Boolean))
  const correct=rows.filter(item=>{
    if (normal(item.title??item.name)!==normal(song.name) || !normal(song.artist) || song.artist==='未知歌手') return false
    if (normal(item.artist)!==normal(song.artist)) return false
    const ms=Number(item.duration)*1000
    return !song.durationMs || !(ms>0) || Math.abs(ms-song.durationMs)<=4000
  })
  const exact=correct.find(row=>wanted.has(trackId(row,origin.platform)) || wanted.has(text(row.id)))
  if (exact) return exact
  if (correct.length !== 1) return
  const album = normal(song.album)
  const sameAlbum = !!album && normal(correct[0].album) === album
  if (!sameAlbum && (!song.durationMs || !(Number(correct[0].duration) > 0))) return
  return correct[0]
}

/** 同平台旧曲目的确定编号足以请求歌词，无需先把歌名和歌手发给检索服务。 */
export function legacyLyricItem(origin: SongOrigin, song: Song) {
  if (song.key.startsWith('local:')) return
  const id = providerTrackId(origin.platform, origin.extra?.mfItem as Record<string, unknown> | undefined, origin.songId)
  const common = { title: song.name, artist: song.artist, album: song.album || '' }
  if (origin.platform === 'wy' && /^[1-9]\d{0,18}$/.test(id))
    return { ...common, id: 'netease_' + id, _src: { netease: { id } } }
  if (origin.platform === 'tx' && /^[a-zA-Z0-9]{8,32}$/.test(id) && /[a-zA-Z]/.test(id))
    return { ...common, id: 'qq_' + id, songmid: id, _src: { qq: { mid: id } } }
}
