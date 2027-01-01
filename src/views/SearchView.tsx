import { useEffect, useMemo, useState } from 'react'
import { Search, Play, ChevronDown, Loader2, Save } from 'lucide-react'
import { useStore } from '../stores/store'
import { SongTable, SearchSkeleton } from '../components/SongTable'

const HOT = ['周杰伦', '晴天', '林俊杰', '邓紫棋', '海阔天空', '陈奕迅', '夜曲', '赵雷']

export function SearchView(): JSX.Element {
  const keyword = useStore(s => s.keyword)
  const results = useStore(s => s.results)
  const searching = useStore(s => s.searching)
  const searched = useStore(s => s.searched)
  const doSearch = useStore(s => s.doSearch)
  const loadMore = useStore(s => s.loadMore)
  const hasMore = useStore(s => s.hasMore)
  const loadingMore = useStore(s => s.loadingMore)
  const searchError = useStore(s => s.searchError)
  const [srcFilter, setSrcFilter] = useState('all')

  useEffect(() => { setSrcFilter('all') }, [keyword])

  const platforms = useMemo(() => {
    const set = new Set<string>()
    results.forEach(r => r.origins.forEach(o => { if (o.platform !== 'mg') set.add(o.platform) }))
    return Array.from(set)
  }, [results])
  const filtered = useMemo(() => srcFilter === 'all' ? results : results.filter(r => r.origins.some(o => o.platform === srcFilter)), [results, srcFilter])
  const PLAT_LABEL: Record<string, string> = { wy: '网易', kw: '酷我', kg: '酷狗', tx: 'Q音' }

  const history = useStore(s => s.searchHistory)
  return <div className="search-view">
    {searched || searching ? (
      <>
        <div className="source-heading">
          <div className="results-heading">
            <h1 title={keyword}>{keyword}</h1>
            <p>{searching ? '正在搜索…' : '共 ' + results.length + ' 首' + (srcFilter !== 'all' ? '，筛选后 ' + filtered.length + ' 首' : '')}</p>
          </div>
          <div className="spacer" />
          {filtered.length > 0 && <>
            <button className="mini-btn save-search" onClick={() => useStore.setState({
              playlistAction: { kind: 'save', songs: filtered, keyword }
            })}><Save size={15} />存为歌单</button>
            <button className="mini-btn primary" onClick={() => void useStore.getState().play(filtered[0], filtered)}>
              <Play size={14} fill="currentColor" />播放全部
            </button>
          </>}
        </div>
        {searching ? <SearchSkeleton /> : results.length ? <>
          {platforms.length > 1 && <div className="hint-row results-filters">
            {['all', ...platforms].map(pf => <button key={pf} className="chip"
              aria-pressed={pf === srcFilter} onClick={() => setSrcFilter(pf)}>
              {pf === 'all' ? '全部' : PLAT_LABEL[pf] ?? pf}
            </button>)}
          </div>}
          <div className="song-heading"><span>#</span><span /><span>歌曲与歌手</span><span>专辑</span><span>来源</span><span>操作</span></div>
          <SongTable songs={filtered} />
          {hasMore && <div className="load-more">
            <button className="mini-btn" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? <><Loader2 size={13} className="spin" /> 加载中…</> : <><ChevronDown size={13} /> 加载更多</>}
            </button>
          </div>}
        </> : <div className="collection-empty">
          <Search size={36} />
          <h2>{searchError ? '搜索未完成' : '没有找到相关歌曲'}</h2>
          <p>{searchError ?? '可以换一个关键词，或检查可用音源。'}</p>
          <div className="row">
            <button className="mini-btn" onClick={() => void doSearch(keyword)}>重新搜索</button>
            <button className="mini-btn" onClick={() => useStore.getState().setView('sources')}>检查音源</button>
          </div>
        </div>}
      </>
    ) : <div className="start-search">
      <h1>搜索音乐</h1>
      <p>在顶部搜索栏输入歌曲、歌手或专辑，也可以按 Ctrl K 开始。</p>
      {!!history.length && <><div className="shelf-head"><h2>最近搜索</h2><span />
        <button className="text-link" onClick={() => useStore.getState().clearSearchHistory()}>清空</button>
      </div><div className="hint-row">{history.slice(0, 18).map(k =>
        <button key={k} className="chip" onClick={() => void doSearch(k)}>{k}</button>)}</div></>}
      <div className="shelf-head"><h2>试试这些关键词</h2></div>
      <div className="hint-row">{HOT.map(keyword =>
        <button key={keyword} className="chip" onClick={() => void doSearch(keyword)}>{keyword}</button>)}</div>
    </div>}
  </div>
}
