import { withTranslation } from '../../shared/lrc'
import { ipcMain, dialog, shell, BrowserWindow, app } from 'electron'
import fs from 'node:fs'
import { LocalLibrary, formats, siblingText, siblingArt } from './localLibrary'
import { readState, writeState } from './stateFiles'
import path from 'node:path'
import type { PlaybackOptions, PlaybackReport } from '../../shared/playback'
import { SourceRegistry } from './sources/registry'
import { HttpSourceConfig } from './sources/http-generic'
import { LxSourceManager } from './sources/lx-runner/manager'
import { SettingsStore } from './settings'
import { MediaServer } from './mediaServer'
import { DownloadManager } from './downloader'
import { Song } from './sources/spi'
import { PlaylistStore } from './playlists'
import { read as id3Read } from 'node-id3'

export interface IpcDeps {
  getWin: () => BrowserWindow | null
  log?: (event:string) => void
  registry: SourceRegistry
  lx: LxSourceManager
  mf?: import('./sources/musicfree/manager').MusicFreeManager
  settings: SettingsStore
  downloads: DownloadManager
  mediaServer: MediaServer
  templatesPath: string
  playlists: PlaylistStore
  broadcast: (channel: string, payload: any) => void
}

function loadTemplates(p: string): HttpSourceConfig[] {
  return readState<{ templates: HttpSourceConfig[] }>(p, 'templates')?.templates ?? []
}
function saveTemplates(p: string, templates: HttpSourceConfig[]): void {
  writeState(p, { templates }, 'templates')
}

export function registerIpc(deps: IpcDeps): void {
  const { registry, lx, settings, downloads, mediaServer } = deps
  const library = registry.collections?.local ?? new LocalLibrary(path.join(app.getPath('userData'),'library-refs.json'),()=>settings.get().downloadDir)
  const trusted = (event:Electron.IpcMainInvokeEvent) => {
    if(event.sender!==deps.getWin()?.webContents || event.senderFrame!==event.sender.mainFrame)throw Error('只允许播放器访问曲库')
  }

  const rebuildAndBroadcast = () => {
    const templates = loadTemplates(deps.templatesPath)
    registry.rebuild(templates)
    const pinned=settings.get().pinnedProviderId
    if(pinned && (lx.entries.some(x=>'lx:'+x.id===pinned&&!x.enabled) ||
       deps.mf?.entries.some(x=>'mf:'+x.id===pinned&&!x.enabled) ||
       templates.some(x=>x.id===pinned&&x.enabled===false))) {
      settings.patch({mode:'auto',pinnedProviderId:null})
      registry.mode='auto'
    }
    deps.broadcast('sources:changed', sourcesSnapshot())
  }

  const sourcesSnapshot = () => ({
    providers: registry.snapshot(),
    pinnedProviderId: settings.get().pinnedProviderId,
    mode: registry.mode,
    lxEntries: lx.snapshot(),
    mfEntries: deps.mf?.snapshot() ?? [],
    templates: loadTemplates(deps.templatesPath).map(({ id, name, enabled }) => ({ id, name, enabled })),
    resolveOrder: lx.resolveOrder
  })

  // ---------- 搜索 / 播放 ----------
  ipcMain.handle('search:aggregate', (_e, keyword: string, page?: number) =>
    registry.search(String(keyword ?? '').trim(), Math.max(1, Number(page) || 1)))
  ipcMain.handle('media:choices',async(event,song:Song)=>{
    trusted(event)
    return registry.choices(song)
  })
  const resolving = new Map<string, AbortController>()
  ipcMain.handle('media:failure', (event, streamUrl: string) => {trusted(event);return mediaServer.failureFor(streamUrl)})
  ipcMain.handle('media:local-recover',async(event,url:string)=>{
    trusted(event)
    try{return await mediaServer.recoverLocal(url,path=>library.resolve(path))}catch{return undefined}
  })
  ipcMain.on('media:local-release',(event,url:string)=>{
    if(event.sender===deps.getWin()?.webContents && typeof url==='string')mediaServer.dropRecovery(url)
  })
  ipcMain.handle('media:format', (event,streamUrl: string)=>{trusted(event);return mediaServer.formatFor(streamUrl)})
  ipcMain.on('media:cancel', (event, id: string) => {
    if (event.sender === deps.getWin()?.webContents) resolving.get(id)?.abort()
  })
  ipcMain.on('media:report', (event, report: PlaybackReport) => {
    if (event.sender !== deps.getWin()?.webContents) return
    registry.reportPlayback(report)
    deps.broadcast('sources:changed', sourcesSnapshot())
  })
  ipcMain.handle('media:resolve', async (event, payload: {
    song: Song; quality: string; pinnedProviderId?: string | null; options?: PlaybackOptions
  }) => {
    if (event.sender !== deps.getWin()?.webContents) throw new Error('播放窗口不可用')
    const id = payload.options?.requestId
    const controller = new AbortController()
    if (id) resolving.set(id, controller)
    try {
      const { url, localFile, ...route } = await registry.resolveUrl(payload.song, payload.quality, {
        ...payload.options, download:false, pinnedProviderId: payload.pinnedProviderId, signal: controller.signal,
        onAccountIssue:(reason,code,fallback)=>deps.log?.('[account] reason='+reason+' code='+(code??'unknown')+
          ' mode='+(payload.pinnedProviderId?'manual':'auto')+' allowAlternative='+fallback),
        onAttempt: a => {
          const label = (v: string) => String(v).replace(/[^a-zA-Z0-9:_-]/g,'').slice(0,50)
          deps.log?.('[route] provider=' + label(a.provider) + ' platform=' + label(a.platform) +
            ' quality=' + label(a.quality) + ' result=' + a.outcome + ' ms=' + a.elapsed +
            ' requests=' + a.requests + ' statuses=' + a.statuses.join(',') +
            (a.attempts.length?' attempts='+a.attempts.join(','):'')+(a.winner?' winner='+a.winner:''))
        }
      })
      controller.signal.throwIfAborted()
      if(localFile)return {...route,streamUrl:mediaServer.localUrlFor(library.resolve(localFile))}
      if(!payload.options?.standby)deps.log?.('[selection] mode='+(payload.pinnedProviderId?'manual':'auto')+
        ' expectedMs='+(route.expectedMs??payload.song.durationMs??'?')+' durationLookup='+!!route.expectedMs)
      return { ...route, streamUrl: mediaServer.streamUrlFor(url, {
        requestId: id, providerId: route.providerId, platform:route.platform, quality: route.quality, expectedMs: route.expectedMs??payload.song.durationMs,
        hasAlternative: route.hasAlternative
      }) }
    } catch (error) {
      // 主动切歌时，渲染端已经取消等待，避免 Electron 将正常取消写成调用异常。
      if (controller.signal.aborted || payload.options?.standby) return null
      throw error
    } finally { if (id) resolving.delete(id) }
  })
  ipcMain.handle('media:pic', (e, song: Song) => {
    trusted(e)
    if(song.key.startsWith('local:'))return siblingArt(library.resolve(song.key.slice(6)))
    return registry.getPic(song)
  })
  ipcMain.handle('media:lyric', async (e, song: Song) => {
    trusted(e)
    // 本地文件:只认同名 .lrc 或 ID3 内嵌歌词,避免错配在线歌词
    if (song.key?.startsWith('local:')) {
      let fp: string
      try { fp=library.resolve(song.key.slice(6)) } catch { return null }
      const [original,translation]=await Promise.all([siblingText(fp,'.lrc'),siblingText(fp,'.zh.lrc')])
      if(original || translation) return withTranslation(original,translation)
      if(!/\.mp3$/i.test(fp))return null
      try {
        const tags: any = id3Read(fp)
        const uslt = tags?.unsynchronisedLyrics
        const text = Array.isArray(uslt) ? uslt[0]?.text : uslt?.text
        if (text) return text
      } catch { /* next */ }
      return null
    }
    return registry.getLyric(song)
  })

  // ---------- 下载 ----------
  ipcMain.handle('dl:enqueue', (_e, payload: { song: Song; quality: string }) => downloads.enqueue(payload.song, payload.quality))
  ipcMain.handle('dl:queue', () => downloads.queue)
  ipcMain.handle('dl:cancel', (_e, id: string) => downloads.cancel(id))
  ipcMain.handle('dl:retry', (_e, id: string) => downloads.retry(id))
  ipcMain.handle('dl:remove', (_e, id: string) => downloads.remove(id))
  ipcMain.handle('dl:clear', () => downloads.clearFinished())

  // ---------- 音源中心 ----------
  ipcMain.handle('sources:snapshot', () => sourcesSnapshot())
  ipcMain.handle('sources:setLxEnabled', async (_e, payload: { id: string; enabled: boolean }) => {
    lx.setEnabled(payload.id, payload.enabled)
    if (payload.enabled) await lx.reload(payload.id)
    rebuildAndBroadcast()
    return sourcesSnapshot()
  })
  ipcMain.handle('sources:reorder', (_e, order: string[]) => {
    lx.setResolveOrder(order)
    rebuildAndBroadcast()
    return sourcesSnapshot()
  })
  ipcMain.handle('sources:setMfEnabled', async (_e, payload: { id: string; enabled: boolean }) => {
    deps.mf?.setEnabled(payload.id, payload.enabled)
    if (payload.enabled) await deps.mf?.reload(payload.id)
    rebuildAndBroadcast()
    return sourcesSnapshot()
  })
  ipcMain.handle('sources:upgradeMf', async (_e, ids: string[]) => {
    const results: { id: string; ok: boolean; detail: string }[] = []
    for (const id of ids) {
      results.push({ id, ...(await deps.mf?.upgrade(id) ?? { ok: false, detail: 'MusicFree 管理器未初始化' }) })
    }
    rebuildAndBroadcast()
    return results
  })
  ipcMain.handle('sources:test', async (_e, id: string) => {
    const p = registry.providers.find(x => x.id === id)
    if (!p?.test) return { ok: false, detail: '该音源不支持测试' }
    return p.test()
  })
  ipcMain.handle('sources:checkUpdates', async () => {
    await lx.checkUpdates()
    await deps.mf?.checkUpdates()
    deps.broadcast('sources:changed', sourcesSnapshot())
    return sourcesSnapshot()
  })
  ipcMain.handle('sources:upgrade', async (_e, ids: string[]) => {
    const results: { id: string; ok: boolean; detail: string }[] = []
    for (const id of ids) {
      results.push({ id, ...(await lx.upgrade(id)) })
    }
    rebuildAndBroadcast()
    return results
  })
  ipcMain.handle('sources:rollback', async (_e, id: string) => {
    const r = id.startsWith('mf:') ? await deps.mf?.rollback(id.slice(3)) : await lx.rollback(id.replace(/^lx:/, ''))
    rebuildAndBroadcast()
    return r ?? { ok: false, detail: '插件尚未就绪' }
  })
  ipcMain.handle('sources:addScript', async (_e, payload: { name: string; url: string }) => {
    const r = await lx.addCustom(payload.name, payload.url)
    rebuildAndBroadcast()
    return r
  })
  ipcMain.handle('sources:addHttp', (_e, config: HttpSourceConfig) => {
    const templates = loadTemplates(deps.templatesPath)
    templates.push({ jsonPath: 'url', qualities: ['320k', '128k'], ...config })
    saveTemplates(deps.templatesPath, templates)
    rebuildAndBroadcast()
    return { ok: true, detail: '已添加 HTTP 音源模板' }
  })
  ipcMain.handle('sources:setHttpEnabled', (_e, payload: { id: string; enabled: boolean }) => {
    const templates = loadTemplates(deps.templatesPath)
    const t = templates.find(x => x.id === payload.id)
    if (t) { t.enabled = payload.enabled; saveTemplates(deps.templatesPath, templates) }
    rebuildAndBroadcast()
    return sourcesSnapshot()
  })
  ipcMain.handle('sources:setMode', (_e, mode: 'auto' | 'manual', id?: string | null) => {
    const pinnedProviderId = mode === 'manual' ? id ?? null : null
    if (pinnedProviderId && !registry.providers.some(p => p.id === pinnedProviderId && !p.caps.metadataOnly)) throw new Error('该音源尚未就绪')
    registry.mode = pinnedProviderId ? 'manual' : 'auto'
    settings.patch({ mode: registry.mode, pinnedProviderId })
    deps.broadcast('sources:changed', sourcesSnapshot())
    return sourcesSnapshot()
  })

  // ---------- 自建歌单 ----------
  ipcMain.handle('pl:list', () => deps.playlists.list())
  ipcMain.handle('pl:like', (_e, song: Song) => {
    const liked = deps.playlists.toggleLike(song)
    deps.broadcast('playlists:changed', deps.playlists.list())
    return liked
  })
  ipcMain.handle('pl:create', (_e, name: string) => {
    const pl = deps.playlists.create(name)
    deps.broadcast('playlists:changed', deps.playlists.list())
    return pl
  })
  ipcMain.handle('pl:rename', (_e, payload: { id: string; name: string }) => {
    deps.playlists.rename(payload.id, payload.name)
    deps.broadcast('playlists:changed', deps.playlists.list())
  })
  ipcMain.handle('pl:export', (_e, id: string) => deps.playlists.exportJson(id))
  ipcMain.handle('pl:import', (_e, payload: { text: string }) => {
    const r = deps.playlists.importJson(payload.text)
    deps.broadcast('playlists:changed', deps.playlists.list())
    return r
  })
  ipcMain.handle('pl:delete', (_e, id: string) => {
    deps.playlists.delete(id)
    deps.broadcast('playlists:changed', deps.playlists.list())
  })
  ipcMain.handle('pl:addSong', (_e, payload: { id: string; song: Song }) => {
    const r = deps.playlists.addSong(payload.id, payload.song)
    deps.broadcast('playlists:changed', deps.playlists.list())
    return r
  })
  ipcMain.handle('pl:setCover', (_e, payload: { id: string; cover: string | null }) => {
    const r = deps.playlists.setCover(payload.id, payload.cover)
    deps.broadcast('playlists:changed', deps.playlists.list())
    return r
  })
  ipcMain.handle('pl:removeSong', (_e, payload: { id: string; songKey: string }) => {
    deps.playlists.removeSong(payload.id, payload.songKey)
    deps.broadcast('playlists:changed', deps.playlists.list())
  })
  ipcMain.handle('pl:saveFromSearch', (_e, payload: { name: string; keyword: string; songs: Song[] }) => {
    const pl = deps.playlists.saveFromSearch(payload.name, payload.keyword, payload.songs)
    deps.broadcast('playlists:changed', deps.playlists.list())
    return pl
  })

  // ---------- 设置 / 本地库 / 系统 ----------
  ipcMain.handle('settings:get', () => ({ ...settings.get(), retiredPin: settings.retiredPin }))
  ipcMain.handle('settings:patch', (_e, p: Partial<SettingsAll>) => {
    const next = settings.patch(p)
    if (p.downloadDir) library.invalidate()
    if (p.mode) registry.mode = p.mode
    return next
  })
  ipcMain.handle('dialog:pickFolder', async () => {
    const win = deps.getWin()
    const r = win ? await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }) : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle('library:scan', (e)=>{trusted(e);return library.scan()})
  ipcMain.handle('library:choose', async(e,kind:'folder'|'files')=>{
    trusted(e)
    const win=deps.getWin()
    if(!win) return []
    const dirs=kind==='folder'
    const dialogResult=await dialog.showOpenDialog(win,dirs ? {title:'添加音乐文件夹',properties:['openDirectory']} :
      {title:'选择音频文件',properties:['openFile','multiSelections'],filters:[{name:'音频',extensions:formats}]})
    if(dialogResult.canceled)return []
    return library.add(dialogResult.filePaths,dirs)
  })
  ipcMain.handle('library:forget',(e,ref:string)=>{trusted(e);library.forget(ref)})
  ipcMain.handle('app:openPath', (e,p:string)=>{
    trusted(e)
    const dir=settings.get().downloadDir
    if(p===dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory())return shell.openPath(dir)
    if(downloads.queue.some(item=>item.status==='completed' && item.filePath===p))return shell.showItemInFolder(p)
    shell.showItemInFolder(library.resolve(p))
  })
  ipcMain.handle('app:localStreamUrl',(e,p:string)=>{
    trusted(e)
    return mediaServer.localUrlFor(library.resolve(p))
  })
  ipcMain.handle('app:version', () => app.getVersion())

  // ---------- 窗口控制 ----------
  ipcMain.on('win:minimize', () => deps.getWin()?.minimize())
  ipcMain.on('win:maximize', () => {
    const w = deps.getWin()
    if (!w) return
    w.isMaximized() ? w.unmaximize() : w.maximize()
  })
  ipcMain.on('win:close', () => deps.getWin()?.close())
}

type SettingsAll = import('./settings').Settings
