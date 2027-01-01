import { Cloud, Search, Download, Library, Radio, Settings2, Compass, ListMusic, Plus, Heart, History, ArrowUpRight } from 'lucide-react'
import { useStore, type View } from '../stores/store'

type Item = [View, string, typeof Search]
const browse: Item[] = [['discover', '发现', Compass], ['search', '搜索', Search]]
const music: Item[] = [['netease','我的网易云', Cloud], ['favorites', '我的收藏', Heart], ['recent', '最近播放', History],
  ['library', '本地音乐', Library], ['downloads', '下载管理', Download]]
const tools: Item[] = [['sources', '音源中心', Radio], ['settings', '设置', Settings2]]

export function Sidebar(): JSX.Element {
  const view = useStore(s => s.view)
  const setView = useStore(s => s.setView)
  const downloads = useStore(s => s.downloads)
  const sources = useStore(s => s.sources)
  const activeDl = downloads.filter(d => ['downloading', 'waiting', 'resolving'].includes(d.status)).length
  const playlists = useStore(s => s.playlists).filter(p => p.id !== 'lisn-favorites')
  const selection = useStore(s => s.playlist)
  const live = sources?.providers.filter(p => (p.health.lastPlaybackOk ?? 0) > (p.health.lastPlaybackFailure ?? 0)).length ?? 0

  const item = ([id, label, Icon]: Item) => <button key={id} aria-current={view === id ? 'page' : undefined}
    className={'nav-item' + (view === id ? ' active' : '')} onClick={() => setView(id)}>
    <Icon size={18} strokeWidth={1.75} />{label}
    {id === 'downloads' && activeDl > 0 && <span className="nav-badge">{activeDl}</span>}
    {id === 'sources' && <span className="nav-indicator" title={live ? live + ' 个来源近期播放成功' : '尚无播放验证'} data-ok={live > 0} />}
  </button>
  return <aside className="sidebar glass-sidebar">
    <nav aria-label="发现音乐">{browse.map(item)}</nav>
    <nav aria-label="我的音乐">
      <div className="nav-section-title">我的音乐</div>
      {music.map(item)}
    </nav>
    <div className="playlists-rail">
      <div className="nav-section-title">我的歌单
        <button aria-label="新建歌单" title="新建歌单" onClick={() => useStore.setState({ playlistAction: {kind: 'create'} })}><Plus size={16} /></button>
      </div>
      <div className="rail-list">
        {playlists.map(p => (
          <button key={p.id} className={'playlist-item' + (view === 'playlist' && selection?.kind === 'custom' && selection.id === p.id ? ' active' : '')}
            onClick={() => useStore.setState({ view: 'playlist', playlist: { kind: 'custom', id: p.id } })}>
            <ListMusic size={16} className="pl-ico" />
            <span className="rail-text">{p.name}</span><span className="rail-total">{p.songs.length}</span>
          </button>
        ))}
        {!playlists.length && <button className="create-link" onClick={() => useStore.setState({ playlistAction: { kind: 'create' } })}>
          创建第一张歌单 <ArrowUpRight size={14} />
        </button>}
      </div>
    </div>
    <nav className="rail-tools" aria-label="管理">{tools.map(item)}</nav>
  </aside>
}
