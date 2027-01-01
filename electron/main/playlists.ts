import { readState, writeState } from './stateFiles'
import { Song, SongOrigin } from './sources/spi'

function normalizeOrigin(origin: SongOrigin): SongOrigin {
  const extra = origin.extra
  if (typeof extra?.__mfItem !== 'string' || extra.mfItem) return origin
  try {
    const item = JSON.parse(extra.__mfItem)
    if (item && typeof item === 'object') {
      const { __mfItem, ...other } = extra
      return { ...origin, extra: { ...other, mfItem: item } }
    }
  } catch { /* 其他平台的条目仍可用于解析 */ }
  return origin
}

export interface UserPlaylist {
  id: string
  name: string
  createdAt: number
  keyword?: string       // 若由搜索结果一键保存，记录来源关键词
  cover?: string         // 自定义封面(dataURL,512px JPEG)
  songs: Song[]
}

export class PlaylistStore {
  constructor(private file: string) {}

  private load(): UserPlaylist[] {
    return readState<{ playlists: UserPlaylist[] }>(this.file, 'playlists')?.playlists ?? []
  }
  private save(list: UserPlaylist[]): void {
    writeState(this.file, { playlists: list }, 'playlists')
  }

  list(): UserPlaylist[] { return this.load() }

  toggleLike(song: Song): boolean {
    const list = this.load()
    let favorites = list.find(p => p.id === 'lisn-favorites')
    if (!favorites) {
      favorites = { id: 'lisn-favorites', name: '我的收藏', createdAt: Date.now(), songs: [] }
      list.unshift(favorites)
    }
    const liked = !favorites.songs.some(item => item.key === song.key)
    if (liked) favorites.songs.unshift(song)
    else favorites.songs = favorites.songs.filter(item => item.key !== song.key)
    this.save(list)
    return liked
  }

  exportJson(id: string): string | null {
    const pl = this.load().find(p => p.id === id)
    return pl ? JSON.stringify(pl, null, 2) : null
  }

  importJson(text: string): { ok: boolean; detail: string } {
    try {
      const raw = JSON.parse(text)
      if (!Array.isArray(raw?.songs)) return { ok: false, detail: '导入失败，缺少歌曲列表' }
      const list = this.load()
      let name: string = String(raw.name ?? '导入的歌单')
      let n = 2
      while (list.some(p => p.name === name)) { name = `${name} (${n++})` }
      const songs: UserPlaylist['songs'] = Array.isArray(raw.songs)
        ? raw.songs.filter((sg: any) => typeof sg?.key === 'string' && typeof sg.name === 'string')
          .map((sg: Song) => ({ ...sg, artist: String(sg.artist ?? '未知歌手'),
            origins: Array.isArray(sg.origins) ? sg.origins.filter(o => o && typeof o.songId === 'string').map(normalizeOrigin) : [] }))
        : []
      const imported: UserPlaylist = {
        id: 'pl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
        name, createdAt: Date.now(), keyword: '导入', songs,
        cover: typeof raw.cover === 'string' && /^data:image\/(png|jpe?g|webp);base64,/i.test(raw.cover) ? raw.cover : undefined
      }
      list.unshift(imported)
      this.save(list)
      return { ok: true, detail: `已导入「${name}」(${songs.length} 首)` }
    } catch (e: any) {
      return { ok: false, detail: '导入失败:' + (e?.message ?? String(e)) }
    }
  }

  create(name: string, keyword?: string, songs: Song[] = []): UserPlaylist {
    const list = this.load()
    const pl: UserPlaylist = { id: 'pl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5), name: name.trim() || '未命名歌单', createdAt: Date.now(), keyword, songs }
    list.unshift(pl)
    this.save(list)
    return pl
  }

  delete(id: string): void { this.save(this.load().filter(p => p.id !== id)) }

  rename(id: string, name: string): void {
    const list = this.load()
    const p = list.find(x => x.id === id)
    if (p) { p.name = name.trim() || p.name; this.save(list) }
  }

  addSong(id: string, song: Song): { ok: boolean; detail: string } {
    const list = this.load()
    const p = list.find(x => x.id === id)
    if (!p) return { ok: false, detail: '歌单不存在' }
    if (p.songs.some(s => s.key === song.key)) return { ok: false, detail: '歌曲已在歌单中' }
    p.songs.unshift(song)
    this.save(list)
    return { ok: true, detail: '已加入「' + p.name + '」' }
  }

  removeSong(id: string, songKey: string): void {
    const list = this.load()
    const p = list.find(x => x.id === id)
    if (p) { p.songs = p.songs.filter(s => s.key !== songKey); this.save(list) }
  }

  /** 搜索结果一键存为歌单 */
  /** 设置/清除自定义封面(dataURL 或 null) */
  setCover(id: string, cover: string | null): { ok: boolean; detail: string } {
    const list = this.load()
    const p = list.find(x => x.id === id)
    if (!p) return { ok: false, detail: '歌单不存在' }
    if (cover) p.cover = cover
    else delete p.cover
    this.save(list)
    return { ok: true, detail: cover ? '封面已更新' : '已恢复默认封面' }
  }

  saveFromSearch(name: string, keyword: string, songs: Song[]): UserPlaylist {
    return this.create(name, keyword, songs)
  }
}
