import type { PlaybackOptions, PlaybackReport, StreamTicket } from '../shared/playback'

export interface SongOrigin {
  providerId: string
  platform: string
  songId: string
  hash?: string
  copyrightId?: string
  extra?: Record<string, unknown>
}

export interface Song {
  key: string
  name: string
  artist: string
  album?: string
  durationMs?: number
  origins: SongOrigin[]
  picUrl?: string
}

export interface SourceHealth {
  status: 'loading' | 'ok' | 'error' | 'disabled'
  latencyMs?: number
  okCount: number
  failCount: number
  lastError?: string
  lastOkAt?: number
  playbackOk?: number
  playbackFailures?: number
  lastPlaybackFailureKind?: string
  lastPlaybackOk?: number
  lastPlaybackFailure?: number
}

export interface ProviderSnapshot {
  id: string
  name: string
  kind: 'gd' | 'lx-script' | 'musicfree-plugin' | 'http-api' | 'custom' | 'account' | 'catalog'
  caps: { platforms: string[]; qualities: string[]; supportsSearch: boolean; metadataOnly?: boolean }
  health: SourceHealth
}

export interface LxEntrySnap {
  loaded?: boolean
  loadFailed?: boolean
  canRollback?: boolean
  id: string
  name: string
  enabled: boolean
  repo?: string
  file?: string
  rawUrl?: string
  localVersion?: string
  remoteDate?: string
}

export interface HttpTemplateSnap {
  id: string
  name: string
  urlTemplate?: string
  enabled?: boolean
}

export interface SourcesSnapshot {
  pinnedProviderId?: string | null
  providers: ProviderSnapshot[]
  mode: 'auto' | 'manual'
  lxEntries: LxEntrySnap[]
  mfEntries: MfEntrySnap[]
  templates: HttpTemplateSnap[]
  resolveOrder: string[]
}

export interface DownloadItem {
  id: string
  name: string
  artist: string
  album?: string
  quality: string
  status: 'waiting' | 'resolving' | 'downloading' | 'completed' | 'failed' | 'cancelled'
  progress: number
  received: number
  total: number
  filePath?: string
  error?: string
  sourceId?: string
  platform?: string
  createdAt: number
}

export interface Settings {
  retiredPin?: string
  pinnedProviderId?: string | null
  reliablePlayback?: boolean
  audius?:boolean
  preferLibrary?:boolean
  downloadDir: string
  quality: '128k' | '320k' | 'flac'
  mode: 'auto' | 'manual'
  intervalMs: number
  autoCheckUpdates: boolean
  playMode: 'loop' | 'one' | 'shuffle'
  lyricLanguage?: import('../shared/lrc').LyricLanguage
  desktopLyrics?: boolean
  limbus?: { shake?: number; color: string; stroke: string; fontSize: number; glow: boolean; position: 'top' | 'center' | 'bottom' }
}

export type LibrarySnapshot = {dir:string; files:LibraryFile[]; folders?:string[]; singles?:string[]; unavailable?:number; limited?:boolean}
export interface LibraryFile {
  filePath: string
  name: string
  artist: string
  format?: string
  album?: string
  durationMs?: number
  isFlac: boolean
  size: number
  mtime: number
}

export interface SearchPage {
  songs: Song[]
  hasMore: boolean
  page: number
}

export interface MfEntrySnap {
  loaded?: boolean
  loadFailed?: boolean
  canRollback?: boolean
  id: string
  name: string
  platform: string
  enabled: boolean
  repo?: string
  version?: string
  remoteDate?: string
}

export interface UserPlaylist {
  id: string
  name: string
  createdAt: number
  keyword?: string
  cover?: string
  songs: Song[]
}

export interface GlassApi {
  collections: import('../shared/collections').CollectionAPI
  netease: import('../shared/netease').NetEaseApi
  cloudMusicInstalled():Promise<boolean>
  cloudMusicMatch(song:Song):Promise<string|undefined>
  cloudMusicPlay(id:string):Promise<void>
  openOfficial(target: import('../shared/official').OfficialTarget): Promise<void>
  onOfficialAudio(cb: () => void): () => void
  devFixture?: boolean
  search(keyword: string, page?: number): Promise<SearchPage>
  resolve(song: Song, quality: string, pinnedProviderId?: string | null, options?: PlaybackOptions): Promise<StreamTicket>
  cancelResolve?(requestId: string): void
  recoverLocal?(streamUrl:string):Promise<{streamUrl:string;missingMs:number}|undefined>
  releaseLocal?(streamUrl:string):void
  trackChoices(song:Song):Promise<import('../shared/playback').VersionChoice[]>
  streamFormat?(streamUrl:string): Promise<string|undefined>
  streamFailure?(streamUrl: string): Promise<'network' | 'format' | 'notice' | undefined>
  playbackReport?(report: PlaybackReport): void
  diag?(message: string): void
  pic(song: Song): Promise<string | undefined>
  lyric(song: Song): Promise<string | undefined>
  enqueue(song: Song, quality: string): Promise<DownloadItem>
  queue(): Promise<DownloadItem[]>
  cancelDl(id: string): Promise<void>
  retryDl(id: string): Promise<void>
  removeDl(id: string): Promise<void>
  clearDl(): Promise<void>
  sources(): Promise<SourcesSnapshot>
  setLxEnabled(id: string, enabled: boolean): Promise<SourcesSnapshot>
  setMfEnabled(id: string, enabled: boolean): Promise<SourcesSnapshot>
  upgradeMfSources(ids: string[]): Promise<{ id: string; ok: boolean; detail: string }[]>
  setHttpEnabled(id: string, enabled: boolean): Promise<SourcesSnapshot>
  reorderSources(order: string[]): Promise<SourcesSnapshot>
  testSource(id: string): Promise<{ ok: boolean; detail: string }>
  checkUpdates(): Promise<SourcesSnapshot>
  upgradeSources(ids: string[]): Promise<{ id: string; ok: boolean; detail: string }[]>
  rollbackSource(id: string): Promise<{ ok: boolean; detail: string }>
  addScriptSource(name: string, url: string): Promise<{ ok: boolean; detail: string; id?: string }>
  addHttpSource(config: unknown): Promise<{ ok: boolean; detail: string }>
  setMode(mode: 'auto' | 'manual', id?: string | null): Promise<SourcesSnapshot>
  plList(): Promise<UserPlaylist[]>
  toggleLike(song: Song): Promise<boolean>
  plCreate(name: string): Promise<UserPlaylist>
  plDelete(id: string): Promise<void>
  plExport(id: string): Promise<string | null>
  plImport(text: string): Promise<{ ok: boolean; detail: string }>
  plRename(id: string, name: string): Promise<void>
  plAddSong(id: string, song: Song): Promise<{ ok: boolean; detail: string }>

  plSetCover(id: string, cover: string | null): Promise<{ ok: boolean; detail: string }>
  plRemoveSong(id: string, songKey: string): Promise<void>
  plSaveFromSearch(name: string, keyword: string, songs: Song[]): Promise<UserPlaylist>
  onPlaylistsChanged(cb: (list: UserPlaylist[]) => void): () => void

  getSettings(): Promise<Settings>
  patchSettings(p: Partial<Settings>): Promise<Settings>
  pickFolder(): Promise<string | null>
  chooseMusic(kind:'folder'|'files'):Promise<string[]>
  forgetMusic(ref:string):Promise<void>
  libraryScan(): Promise<LibrarySnapshot>
  openPath(p: string): Promise<void>
  localStreamUrl(p: string): Promise<string>
  minimize(): void
  maximize(): void
  close(): void
  onQueue(cb: (items: DownloadItem[]) => void): () => void
  overlayPushLyrics(data: { loading?: boolean; lines: { timeMs: number; text: string; translation?: string }[]; title: string; artist: string }): void
  overlayPushPos(sec: number, running?:boolean): void
  overlaySetPos(pos: string): void
  onLimbusState(cb: (visible: boolean) => void): () => void
  overlaySetConfig(cfg: unknown): void
  onLimbusConfig(cb: (cfg: unknown) => void): () => void
  limbusToggle(temporary?:boolean): Promise<boolean>
  limbusVisible(): Promise<boolean>
  onOverlayRepush(cb: () => void): () => void
  onTrayControl(cb: (action: string) => void): () => void
  onSourcesChanged(cb: (snapshot: SourcesSnapshot) => void): () => void
}

declare global {
  interface Window { glass: GlassApi }
}
