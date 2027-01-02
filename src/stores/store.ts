import {catalogIssues,type CatalogScope} from '../../shared/collections'
import {neteaseMessages} from '../../shared/netease'
import { create } from 'zustand'
import { restoreQueue, saveQueue } from '../utils/queueStorage'
import type { Song, DownloadItem, SourcesSnapshot, Settings, LibraryFile, UserPlaylist } from '../types'
import { PlaybackController, type PlayerState } from '../player/playbackController'
import { applySongCovers, mergeSearchPage, queueIndex } from '../utils/playerState'

export type View = 'home' | 'server' | 'shelf' | 'stage' | 'lyrics' | 'netease' | 'discover' | 'search' | 'playlist' | 'downloads' | 'library' | 'sources' | 'settings' | 'recent' | 'favorites'

export type PlaylistAction =
  | { kind: 'create' | 'import' }
  | { kind: 'rename' | 'delete'; playlist: UserPlaylist }
  | { kind: 'save'; keyword: string; songs: Song[] }

interface AppState extends PlayerState {
  view: View
  scope:CatalogScope
  navTrail:Location[]
  navIndex:number
  go:(delta:number)=>void
  openList:(id:string)=>void
  // 搜索
  keyword: string
  results: Song[]
  searching: boolean
  loadingMore: boolean
  hasMore: boolean
  page: number
  searched: boolean
  // 下载
  downloads: DownloadItem[]
  // 音源
  sources: SourcesSnapshot | null
  // 设置/库
  settings: Settings | null
  library: import('../types').LibrarySnapshot | null
  // 歌单视图：kind=agg 聚合歌单（每日推荐）| kind=custom 自建歌单
  playlist:
    | { kind: 'agg'; title: string; sub: string; keyword: string; songs: Song[] }
    | { kind: 'custom'; id: string }
    | null
  playlists: UserPlaylist[]
  playlistAction: PlaylistAction | null
  recent: Song[]
  rememberPlay: (song: Song) => void
  clearRecent: () => void
  searchError: string | null
  // 播放队列（来自搜索结果）
  queue: Song[]
  queueIdx: number
  queueOpen: boolean
  reorderQueue:(from:number,to:number)=>void
  nextInQueue:(song:Song)=>void
  dropFromQueue:(key:string)=>void
  // toast
  toast: { id: number; msg: string } | null

  setView: (v: View) => void
  setKeyword: (k: string) => void
  doSearch: (kw?: string,scope?:CatalogScope) => Promise<void>
  loadMore: () => Promise<void>
  ensurePics: (songs: Song[]) => void
  play: (song: Song, list?: Song[]) => Promise<void>
  playNext: () => void
  playPrev: () => void
  playMode: 'loop' | 'one' | 'shuffle'
  fullPlayer: boolean
  setFullPlayer: (v: boolean) => void
  searchHistory: string[]
  clearSearchHistory: () => void
  cyclePlayMode: () => void
  sleepTimerAt: number | null
  setSleepTimer: (minutes: number) => void
  releaseNetEase: (provider?:string) => void
  playVersion:(choice:import('../../shared/playback').TrackChoice)=>void
  retryPlayback: (once?:boolean) => void
  pause: () => void
  playLocalFile: (filePath: string, name: string, artist: string) => Promise<void>
  togglePlay: () => Promise<void>
  setQuality: (q: '128k' | '320k' | 'flac') => void
  setPinnedSource: (id: string | null) => Promise<boolean>
  clearManualBlocked: () => void
  refreshDownloads: () => Promise<void>
  refreshSources: () => Promise<void>
  refreshSettings: () => Promise<void>
  refreshLibrary: () => Promise<void>
  refreshPlaylists: () => Promise<void>
  showToast: (msg: string) => void
}

// 模块级 <audio> 单例
let audioEl: HTMLAudioElement | null = null
let searchToken = 0
let modeToken = 0
export function getAudio(): HTMLAudioElement {
  if (!audioEl) {
    audioEl = new Audio()
    audioEl.preload = 'auto'
  }
  return audioEl
}

const picPending = new Set<string>()
const picQueue = new Map<string, Song>()
const readyPics = new Map<string, string>()
let picWorkers = 0
let picFlushTimer: ReturnType<typeof setTimeout> | null = null

function relevantSong(key: string): boolean {
  const state = useStore.getState()
  return state.current?.key === key || state.results.some(song => song.key === key) || state.queue.some(song => song.key === key)
}

function flushPics(): void {
  picFlushTimer = null
  const covers = new Map(readyPics)
  readyPics.clear()
  const state = useStore.getState()
  const results = applySongCovers(state.results, covers)
  const queue = applySongCovers(state.queue, covers)
  const current = state.current && !state.current.picUrl && covers.has(state.current.key)
    ? { ...state.current, picUrl: covers.get(state.current.key) }
    : state.current
  if (results !== state.results || queue !== state.queue || current !== state.current) {
    useStore.setState({ results, queue, current })
  }
}

function pumpPics(): void {
  while (picWorkers < 4 && picQueue.size) {
    const [key, song] = picQueue.entries().next().value!
    picQueue.delete(key)
    if (!relevantSong(key)) { picPending.delete(key); continue }
    picWorkers++
    void window.glass.pic(song).then(pic => {
      if (pic && relevantSong(key)) {
        readyPics.set(key, pic)
        picFlushTimer ??= setTimeout(flushPics, 50)
      }
    }).catch(() => {}).finally(() => {
      picPending.delete(key)
      picWorkers--
      pumpPics()
    })
  }
}

type Location={view:View;id?:string}
function navigate(st:AppState,item:Location){
  const stack=st.navTrail.slice(0,st.navIndex+1)
  const last=stack.at(-1)
  if(!last || last.view!==item.view || last.id!==item.id)stack.push(item)
  const navTrail=stack.slice(-60)
  return {navTrail,navIndex:navTrail.length-1,view:item.view,
    ...(item.id?{playlist:{kind:'custom' as const,id:item.id}}:{}),queueOpen:false,fullPlayer:false}
}
async function searchCatalog(query:string,page:number,scope:CatalogScope) {
  const api=window.glass
  if(scope==='audius')return api.collections.searchAudius(query,page)
  if(scope==='navidrome')return api.collections.browse(query,page)
  if(scope==='netease'){
    const result=await api.netease.search(query,page)
    return {songs:result.songs,page,hasMore:result.more}
  }
  if(scope==='local'){
    const library=useStore.getState().library??await api.libraryScan()
    const hits=library.files.filter(f=>[f.name,f.artist,f.album].join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    return {page,hasMore:hits.length>page*80,songs:hits.slice((page-1)*80,page*80).map(f=>({
      key:'local:'+f.filePath,name:f.name,artist:f.artist,durationMs:f.durationMs,album:f.album,origins:[]
    })) as Song[]}
  }
  return api.search(query,page)
}
const restored = restoreQueue(localStorage)

export const useStore = create<AppState>((set, get) => ({
  view: 'home',
  scope:'all',navTrail:[{view:'home'}],navIndex:0,
  openList:id=>set(navigate(get(),{view:'playlist',id})),
  go:delta=>{
    const st=get(),i=st.navIndex+delta
    const item=st.navTrail[i]
    if(item)set({view:item.view,navIndex:i,fullPlayer:false,queueOpen:false,
      ...(item.id?{playlist:{kind:'custom',id:item.id}}:{})})
  },
  keyword: '',
  results: [],
  searching: false,
  loadingMore: false,
  hasMore: false,
  page: 1,
  searched: false,
  downloads: [],
  sources: null,
  settings: null,
  library: null,
  playlist: null,
  playlists: [],
  playlistAction: null,
  searchError: null,
  recent: (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('lisn-recent') ?? '[]')
      return Array.isArray(saved) ? saved.filter(s => s?.key && s.name && Array.isArray(s.origins)).slice(0, 30) : []
    } catch { return [] }
  })(),
  rememberPlay: song => {
    const recent = [song, ...get().recent.filter(s => s.key !== song.key)].slice(0, 30)
    set({ recent })
    try { localStorage.setItem('lisn-recent', JSON.stringify(recent)) } catch { /* 本次会话仍可访问 */ }
  },
  clearRecent: () => {
    set({ recent: [] })
    try { localStorage.removeItem('lisn-recent') } catch { /* 本地空间不可用 */ }
  },
  ...restored,
  queueOpen:false,
  reorderQueue:(from,to)=>{
    const st=get()
    if(from===to || !st.queue[from] || !st.queue[to])return
    const queue=st.queue.slice()
    queue.splice(to,0,...queue.splice(from,1))
    set({queue,queueIdx:queue.indexOf(st.queue[st.queueIdx])})
  },
  nextInQueue:song=>{
    const st=get()
    if(!st.current){void st.play(song,[song]);return}
    if(st.current.key===song.key){st.showToast('这首歌正在播放');return}
    const next=st.queue.filter(q=>q.key!==song.key)
    let idx=next.findIndex(q=>q.key===st.current?.key)
    if(idx<0){next.unshift(st.current);idx=0}
    next.splice(idx+1,0,song)
    set({queue:next,queueIdx:idx});st.showToast('已添加到下一首')
  },
  dropFromQueue:key=>{
    const st=get()
    if(st.current?.key===key)return
    const queue=st.queue.filter(q=>q.key!==key)
    set({queue,queueIdx:queue.findIndex(s=>s.key===st.current?.key)})
  },
  toast: null,
  streamUrl: null,
  stage: 'idle',
  playbackError: null,
  playing: false,
  loading: false,
  quality: '320k',
  playMode: 'loop',
  fullPlayer: false,
  searchHistory: (() => { try { return JSON.parse(localStorage.getItem('lisn-search-history') || '[]') } catch { return [] } })(),
  sleepTimerAt: null,
  resolveInfo: null,
  error: null,
  manualBlocked: null,
  pinnedSourceId: null,

  setView:v=>{
    if(v==='stage'){set({fullPlayer:true,queueOpen:false});return}
    set(navigate(get(),{view:v==='discover'?'home':v}))
  },
  setKeyword: (k) => set({ keyword: k }),

  doSearch: async (kw,scope=get().scope) => {
    const keyword = (kw ?? get().keyword).trim()
    if (!keyword || (get().searching && get().keyword === keyword && get().scope===scope)) return
    const token = ++searchToken
    {
      // 搜索历史:去重置顶,最多 30 条
      const hist = get().searchHistory.filter(h => h !== keyword)
      hist.unshift(keyword)
      const clipped = hist.slice(0, 30)
      set({ searchHistory: clipped })
      try { localStorage.setItem('lisn-search-history', JSON.stringify(clipped)) } catch { /* 配额 */ }
    }
    set({ scope,searching: true, loadingMore: false, searched: true, keyword, searchError: null, results: [], page: 1, hasMore: false })
    try {
      const r = await searchCatalog(keyword,1,scope)
      if (token !== searchToken) return
      set({ results: r.songs, searching: false, hasMore: r.hasMore, page: 1 })
      get().ensurePics(r.songs)
    } catch (e) {
      if (token !== searchToken) return
      const searchError=[...Object.values(catalogIssues),...Object.values(neteaseMessages)].find(m=>String(e).includes(m))
      set({ searching:false,results:[],searchError:searchError??'检索服务暂时不可用，请稍后重试' })
    }
  },

  loadMore: async () => {
    const st = get()
    if (!st.keyword || st.searching || st.loadingMore || !st.hasMore) return
    const token = searchToken
    set({ loadingMore: true })
    try {
      const r = await searchCatalog(st.keyword,st.page+1,st.scope)
      if (token !== searchToken) return
      const results = mergeSearchPage(get().results, r.songs)
      set({ results, loadingMore: false, hasMore: r.hasMore, page: r.page })
      get().ensurePics(r.songs)
    } catch (e) {
      if (token !== searchToken) return
      set({ loadingMore: false, hasMore: false })
    }
  },

  ensurePics: (songs) => {
    // Drop covers queued by obsolete searches before adding the next visible page.
    for (const key of picQueue.keys()) {
      if (!relevantSong(key)) { picQueue.delete(key); picPending.delete(key) }
    }
    for (const s of songs.slice(0, 60)) {
      if (s.picUrl || s.key.startsWith('local:') || picPending.has(s.key) || readyPics.has(s.key)) continue
      picPending.add(s.key)
      picQueue.set(s.key, s)
    }
    pumpPics()
  },

  play: async (song, list) => {
    const st = get()
    const candidates = list ?? (st.queue.some(item => item.key === song.key) ? st.queue : st.results)
    const queue = candidates.some(item => item.key === song.key) ? candidates : [song]
    const idx = queue.findIndex(item => item.key === song.key)
    set({ queue, queueIdx: idx, current: song, toast: null })
    get().ensurePics([song])
    await playback.play(song)
  },

  playNext: () => {
    const { queue, queueIdx, playMode } = get()
    if (!queue.length) return
    const next = queueIndex(queue.length, queueIdx, 1, playMode === 'shuffle')
    void get().play(queue[next], queue)
  },
  playPrev: () => {
    const { queue, queueIdx, playMode } = get()
    if (!queue.length) return
    const prev = queueIndex(queue.length, queueIdx, -1, playMode === 'shuffle')
    void get().play(queue[prev], queue)
  },

  setFullPlayer: (v:boolean) => set({fullPlayer:v,queueOpen:false}),
  clearSearchHistory: () => {
    set({ searchHistory: [] })
    try { localStorage.removeItem('lisn-search-history') } catch { /* ignore */ }
  },
  setSleepTimer: (minutes: number) => {
    const w = window as any
    if (w.__sleepTimer) { clearTimeout(w.__sleepTimer); w.__sleepTimer = null }
    if (minutes > 0) {
      w.__sleepTimer = setTimeout(() => {
        get().pause()
        set({ sleepTimerAt: null })
        const id = Date.now()
        set({ toast: { id, msg: '睡眠时间到,已暂停播放' } })
        setTimeout(() => { if (get().toast?.id === id) set({ toast: null }) }, 3200)
      }, minutes * 60000)
      set({ sleepTimerAt: Date.now() + minutes * 60000 })
    } else {
      set({ sleepTimerAt: null })
    }
  },
  cyclePlayMode: () => {
    const cur = get().playMode
    const next: 'loop' | 'one' | 'shuffle' = cur === 'loop' ? 'shuffle' : cur === 'shuffle' ? 'one' : 'loop'
    set({ playMode: next })
    getAudio().loop = next === 'one'
    const s = get().settings
    if (s) { const nextSettings = { ...s, playMode: next }; set({ settings: nextSettings }); void window.glass.patchSettings({ playMode: next }) }
  },
  releaseNetEase: provider => playback.releaseNetEase(provider),
  playVersion: choice=>playback.playVersion(choice),
  retryPlayback: once => playback.retry(once),
  pause: () => playback.pause(),
  /** 本地文件播放:更新 current(此前遗漏导致歌词/封面串到上一首在线歌曲) */
  playLocalFile: async (filePath: string, name: string, artist: string) => {
    const song: Song = { key: 'local:' + filePath, name, artist, origins: [] }
    await get().play(song, [song])
  },
  togglePlay: () => playback.toggle(),
  setQuality: (q) => {
    if (get().quality === q) return
    set({ quality: q })
    const { settings } = get()
    if (settings) set({ settings: { ...settings, quality: q } })
    void window.glass.patchSettings({ quality: q }).catch(() => {})
    playback.qualityChanged()
  },
  setPinnedSource: async (id) => {
    const token = ++modeToken
    try {
      const sources = await window.glass.setMode(id ? 'manual' : 'auto', id)
      if (modeToken !== token) return false
      const { settings } = get()
      set({ sources, pinnedSourceId: id, manualBlocked: null,
        settings: settings ? { ...settings, mode: sources.mode, pinnedProviderId: id } : null })
      get().showToast(id ? '已锁定音源，下次播放时生效' : '已恢复自动选择')
      return true
    } catch {
      if (modeToken === token) get().showToast('音源设置未保存，请重试')
      return false
    }
  },
  clearManualBlocked: () => set({ manualBlocked: null }),

  refreshDownloads: async () => set({ downloads: await window.glass.queue() }),
  refreshSources: async () => set({ sources: await window.glass.sources() }),
  refreshSettings: async () => {
    const s = await window.glass.getSettings()
    if (s.retiredPin && !get().settings) get().showToast('原锁定项已退出播放列表，已恢复自动选择')
    set({ settings: s, quality: s.quality, playMode: s.playMode ?? 'loop', pinnedSourceId: s.mode === 'manual' ? s.pinnedProviderId ?? null : null })
  },
  refreshLibrary: async () => set({ library: await window.glass.libraryScan() }),
  refreshPlaylists: async () => set({ playlists: await window.glass.plList() }),

  showToast: (msg) => {
    const id = Date.now()
    set({ toast: { id, msg } })
    setTimeout(() => { if (get().toast?.id === id) set({ toast: null }) }, 3200)
  }
}))

// 队列持久化:重启后保留队列与当前曲(streamUrl 不持久,点播放自动重新解析)
useStore.subscribe((s, p) => {
  const queueChanged = s.queue !== p.queue && (s.queue.length !== p.queue.length || s.queue.some((song, index) =>
    song.key !== p.queue[index]?.key || song.origins !== p.queue[index]?.origins))
  if (s.current && (s.current.key !== p.current?.key || queueChanged || s.queueIdx !== p.queueIdx)) {
    saveQueue(localStorage, s)
  }
})

// 本地开发和离线回归使用，打包版不暴露播放器内部引用。
if (window.location?.protocol !== 'file:' || window.glass.devFixture) {
  Object.assign(window, { __store: useStore, __audio: getAudio(), __getAudio: getAudio })
}

const playback: PlaybackController = new PlaybackController(getAudio(), useStore.getState, patch => useStore.setState(patch))
