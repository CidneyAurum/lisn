import { Heart, History, Play, Search, Trash2 } from 'lucide-react'
import { useStore } from '../stores/store'
import { SongTable } from '../components/SongTable'

export function CollectionView({ kind }: { kind: 'recent' | 'favorites' }) {
  const history = kind === 'recent'
  const favorites = useStore(s => s.playlists.find(p => p.id === 'lisn-favorites'))
  const recent = useStore(s => s.recent)
  const list = history ? recent : favorites?.songs ?? []
  return <div className="collection-view">
    <div className="collection-head">
      <div className={'shelf-icon ' + kind}>{history ? <History /> : <Heart />}</div>
      <div>
        <h1>{history ? '最近播放' : '我的收藏'}</h1>
        <span>{list.length} 首{history ? ' · 仅保留本机最近 30 首' : ''}</span>
      </div>
      <div className="spacer" />
      {history && list.length > 0 && <button className="mini-btn" onClick={() => useStore.getState().clearRecent()}><Trash2 size={14} /> 清空记录</button>}
      <button className="mini-btn primary" disabled={!list.length} onClick={() => void useStore.getState().play(list[0], list)}>
        <Play size={14} fill="currentColor" />播放全部
      </button>
    </div>
    {list.length ? <SongTable songs={list} /> :
      <div className="collection-empty">
        {history ? <History size={32} /> : <Heart size={32} />}
        <h2>{history ? '还没有播放记录' : '还没有收藏歌曲'}</h2>
        <p>{history ? '播放过的歌曲会出现在这里。' : '点击歌曲旁的爱心，方便下次找到它。'}</p>
        <button className="mini-btn" onClick={() => useStore.getState().setView('search')}><Search size={15} /> 去搜索</button>
      </div>}
  </div>
}
