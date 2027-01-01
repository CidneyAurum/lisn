import { useState } from 'react'
import { Heart } from 'lucide-react'
import type { Song } from '../types'
import { useStore } from '../stores/store'

export function LikeButton({ song }: { song: Song }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const liked = useStore(s => !!s.playlists.find(p => p.id === 'lisn-favorites')?.songs.some(item => item.key === song.key))
  const toggle = async () => {
    if (busy) return
    setBusy(true)
    try {
      const added = await window.glass.toggleLike(song)
      await useStore.getState().refreshPlaylists()
      useStore.getState().showToast(added ? '已加入我的收藏' : '已取消收藏')
    } catch { useStore.getState().showToast('收藏未能保存，请重试') }
    finally { setBusy(false) }
  }
  return <button className={'icon-btn like-button' + (liked ? ' liked' : '')} aria-pressed={liked}
    title={liked ? '取消收藏' : '收藏'} disabled={busy} onClick={e => { e.stopPropagation(); void toggle() }}>
    <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
  </button>
}
