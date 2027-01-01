import { Artwork } from '../components/Artwork'
import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Shuffle, Play, Loader2, ChevronRight, Plus, ListMusic, Heart, History, Library, Import, ArrowUpRight, Headphones, AudioLines } from 'lucide-react'
import { useStore } from '../stores/store'

const HOT_CHIPS = ['晴天', '海阔天空', '突然好想你', '漠河舞厅', '孤勇者', '起风了']

function greeting(): string {
  const h = new Date().getHours()
  if (h < 5) return '夜深了'
  if (h < 11) return '早上好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
}

/** 日期稳定哈希 → 每天固定选 2 个关键词 */
const DAILY_POOL = ['周杰伦', '林俊杰', '陈奕迅', '邓紫棋', '薛之谦', '五月天', '告五人', '房东的猫', '毛不易', '新裤子', '回春丹', '泽野弘之', 'YOASOBI', 'Aimer', 'RADWIMPS', '米津玄师']
function dailyKeywords(): string[] {
  const d = new Date()
  const seed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()
  const a = DAILY_POOL[seed % DAILY_POOL.length]
  const b = DAILY_POOL[(seed * 7 + 3) % DAILY_POOL.length]
  return [...new Set([a, b])]
}

export function DiscoverView(): JSX.Element {
  const setView = useStore(s => s.setView)
  const doSearch = useStore(s => s.doSearch)
  const playlists = useStore(s => s.playlists)
  const searching = useStore(s => s.searching)
  const current = useStore(s => s.current)
  const playing = useStore(s => s.playing)
  const loading = useStore(s => s.loading)
  const failed = useStore(s => s.stage === 'failed')
  const recent = useStore(s => s.recent)
  const queue = useStore(s => s.queue)
  const favorites = playlists.find(p => p.id === 'lisn-favorites')?.songs ?? []
  const mine = playlists.filter(p => p.id !== 'lisn-favorites')
  const searchHistory = useStore(s => s.searchHistory)
  const clearSearchHistory = useStore(s => s.clearSearchHistory)
  const [dailyLoading, setDailyLoading] = useState(false)
  const recommendationRequest = useRef(0)
  const today = new Date()
  const g = greeting()

  useEffect(() => {
    void useStore.getState().refreshPlaylists()
    return () => { recommendationRequest.current++ }
  }, [])

  const openDaily = async () => {
    if (dailyLoading) return
    const request = ++recommendationRequest.current
    setDailyLoading(true)
    try {
      const kws = dailyKeywords()
      const merged: import('../types').Song[] = []
      const seen = new Set<string>()
      for (const k of kws) {
        const r = await window.glass.search(k, 1)
        if (request !== recommendationRequest.current) return
        for (const s of r.songs) {
          if (!seen.has(s.key)) { seen.add(s.key); merged.push(s) }
        }
        if (merged.length >= 45) break
      }
      if (!merged.length) { useStore.getState().showToast('暂时没有推荐结果，请检查音源状态'); return }
      const dateStr = (today.getMonth() + 1) + '月' + today.getDate() + '日'
      setView('playlist')
      useStore.setState({
        playlist: { kind: 'agg', title: '每日推荐 · ' + dateStr, sub: '根据今天日期为你轮换的 ' + kws.join(' / ') + ' 精选', keyword: kws.join(' '), songs: merged.slice(0, 50) }
      })
    } catch { useStore.getState().showToast('每日推荐加载失败，请重试') }
    finally { setDailyLoading(false) }
  }

  const startRoaming = async () => {
    const request = ++recommendationRequest.current
    const keyword = HOT_CHIPS[Math.floor(Math.random() * HOT_CHIPS.length)]
    await doSearch(keyword)
    const state = useStore.getState()
    if (request !== recommendationRequest.current || state.keyword !== keyword || state.searching) return
    const songs = state.results
    if (!songs.length) { state.showToast('漫游暂时没有结果，再试一次'); return }
    const song = songs[Math.floor(Math.random() * Math.min(songs.length, 20))]
    setView('search')
    useStore.getState().showToast('私人漫游：' + song.name + ' · ' + song.artist)
    await useStore.getState().play(song, songs)
  }

  const openCurrent = () => {
    const state = useStore.getState()
    if (state.playing || state.loading) state.setFullPlayer(true)
    else void state.togglePlay()
  }
  const visit = (id: string) => useStore.setState({ view: 'playlist', playlist: { kind: 'custom', id } })
  const browse = (keyword: string) => { void doSearch(keyword); setView('search') }
  const day = today.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
  const picks = dailyKeywords()
  return (
    <div className="listen-home">
      <div className="home-welcome">
        <h1>{g}</h1>
        <span>{day}</span>
      </div>
      <section className="spotlight">
        <div className="spotlight-copy">
          <div className="spotlight-tag"><AudioLines size={17} /> {failed ? '播放未完成' : loading ? '正在准备' : current ? (playing ? '正在播放' : '上次听到') : '今日精选'}</div>
          <h2 title={current?.name}>{current ? current.name : '每日推荐'}</h2>
          <p>{current ? current.artist + (current.album ? '  ·  ' + current.album : '') : picks.join('  /  ') + '  的作品精选'}</p>
          <div className="spotlight-cta">
            {current && <button className="action-solid" onClick={openCurrent}>
              {playing || loading ? <Headphones size={17} /> : <Play size={16} fill="currentColor" />}
              {failed ? '重新尝试' : playing || loading ? '进入播放页' : '继续播放'}
            </button>}
            <button className={'hero-card daily ' + (current ? 'action-translucent' : 'action-solid')}
              disabled={dailyLoading} onClick={() => void openDaily()}>
              {dailyLoading ? <Loader2 size={16} className="spin" /> : <CalendarDays size={16} />}
              {dailyLoading ? '正在准备' : current ? '每日推荐' : '查看推荐'}
            </button>
            <button className="action-translucent" disabled={searching} onClick={() => void startRoaming()}>
              {searching ? <Loader2 size={16} className="spin" /> : <Shuffle size={16} />} 私人漫游
            </button>
          </div>
        </div>
      </section>

      <nav className="home-shelves" aria-label="我的音乐">
        <button onClick={() => setView('recent')}>
          <span className="shelf-icon recent"><History /></span>
          <span><strong>最近播放</strong><small>{recent.length ? recent[0].name : '查看听过的歌曲'}</small></span><ChevronRight />
        </button>
        <button onClick={() => setView('favorites')}>
          <span className="shelf-icon favorites"><Heart /></span>
          <span><strong>我的收藏</strong><small>{favorites.length ? favorites.length + ' 首喜欢的音乐' : '收藏喜欢的歌曲'}</small></span><ChevronRight />
        </button>
        <button onClick={() => setView('library')}>
          <span className="shelf-icon library"><Library /></span>
          <span><strong>本地音乐</strong><small>无需网络即可播放</small></span><ChevronRight />
        </button>
      </nav>

      <section className="home-grid">
        <div className="home-list">
          <div className="shelf-head">
            <h2>我的歌单</h2><span>{mine.length}</span>
            <button className="text-link" onClick={() => useStore.setState({ playlistAction: {kind: 'import'} })}><Import size={14} />导入</button>
            <button className="text-link" onClick={() => useStore.setState({ playlistAction: {kind: 'create'} })}><Plus size={15} />新建</button>
          </div>
          {mine.length ? <div className="home-playlists">
            {mine.map((p, i) => {
              const first = p.songs.find(s => s.picUrl) ?? p.songs[0]
              return <button key={p.id} className="playlist-tile" onClick={() => visit(p.id)}>
                <span className={'tile-cover tone-' + (i % 4)}>
                  <Artwork src={p.cover} song={first} fallback={<ListMusic size={25} />} />
                </span>
                <span><strong>{p.name}</strong><small>{p.songs.length} 首</small></span>
                <ChevronRight size={16} />
              </button>
            })}
          </div> : <button className="first-playlist" onClick={() => useStore.setState({ playlistAction: {kind: 'create'} })}>
            <Plus size={24} /><span><strong>新建第一张歌单</strong><small>把想一起听的歌放在这里</small></span>
          </button>}
        </div>
        <div className="home-list">
          {queue.length > 0 ? <>
            <div className="shelf-head"><h2>播放队列</h2><span>{queue.length}</span>
              <button className="text-link" onClick={() => useStore.setState({ queueOpen: true })}>全部 <ArrowUpRight size={15} /></button></div>
            <div className="short-queue">{queue.slice(0, 5).map((song, i) =>
              <button key={song.key + i} className={song.key === current?.key ? 'selected' : ''} onClick={() => void useStore.getState().play(song, queue)}>
                <span>{song.key === current?.key ? <AudioLines size={16} /> : String(i + 1).padStart(2, '0')}</span>
                <strong>{song.name}</strong><small>{song.artist}</small><Play size={13} />
              </button>)}
            </div>
          </> : <>
            <div className="shelf-head">
              <h2>{searchHistory.length ? '最近搜索' : '试试这些歌'}</h2>
              <span />
              {!!searchHistory.length && <button className="text-link" onClick={() => clearSearchHistory()}>清空</button>}
            </div>
            <div className="hint-row">{(searchHistory.length ? searchHistory.slice(0, 10) : HOT_CHIPS).map(h =>
              <button key={h} className="chip" onClick={() => browse(h)}>{h}</button>)}</div>
          </>}
        </div>
      </section>
    </div>
  )
}
