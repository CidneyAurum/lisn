import { app, BrowserWindow, ipcMain, session, shell } from 'electron'
import path from 'node:path'
import { cloudMusicLink } from './cloudMusicLink'
import type { SourceRegistry } from './sources/registry'
import type { Song } from './sources/spi'
import { allowedOfficialPage, officialUrl, officialNames, type OfficialSite, type OfficialTarget } from '../../shared/official'

/** 官网负责登录和播放。独立浏览会话无 LISN preload，也不把凭据读回或注入插件。 */
export function registerOfficialPages(main: () => BrowserWindow | null, registry:SourceRegistry) {
  const trusted=(event:Electron.IpcMainInvokeEvent)=>{
    if(event.sender!==main()?.webContents || event.senderFrame!==event.sender.mainFrame)throw Error('仅允许从播放器打开')
  }
  const installed=async()=>{
    if(process.platform!=='win32')return false
    const info=await app.getApplicationInfoForProtocol('orpheus://').catch(()=>undefined)
    return !!info && path.basename(info.path).toLowerCase()==='cloudmusic.exe'
  }
  ipcMain.handle('official:desktop-available',event=>{trusted(event);return installed()})
  ipcMain.handle('official:desktop-match',(event,song:Song)=>{trusted(event);return registry.cloudMusicId(song)})
  ipcMain.handle('official:desktop-play',async(event,id:string)=>{
    trusted(event)
    const url=cloudMusicLink(id)
    if(!await installed())throw Error('未找到网易云客户端')
    await shell.openExternal(url)
  })
  const windows = new Map<OfficialSite, BrowserWindow>()
  const onAccountPage = new Set<OfficialSite>()
  const timeout = 18000
  const open = async (target: OfficialTarget) => {
    const url = officialUrl(target)
    const site = target.site
    let win = windows.get(site)
    if (!win || win.isDestroyed()) {
      const web = session.fromPartition('persist:lisn-official-' + site)
      web.setPermissionCheckHandler(() => false)
      web.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
      const view = new BrowserWindow({
        width: 1080, height: 760, minWidth: 680, minHeight: 490,
        autoHideMenuBar: true, title: officialNames[site] + ' · 官方网站',
        backgroundColor: '#ffffff',
        webPreferences: { session: web, sandbox: true, contextIsolation: true, nodeIntegration: false,
          webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, devTools: false }
      })
      windows.set(site, view)
      const wc = view.webContents
      const onDownload = (e: Electron.Event) => e.preventDefault()
      web.on('will-download', onDownload)
      view.on('closed', () => {
        web.off('will-download', onDownload)
        if (windows.get(site) === view) { windows.delete(site); onAccountPage.delete(site) }
      })
      const onlyOfficial = (event: Electron.Event, next: string) => {
        if (!allowedOfficialPage(site, next)) event.preventDefault()
      }
      wc.on('will-navigate', onlyOfficial)
      wc.on('will-redirect', onlyOfficial)
      wc.on('will-attach-webview', e => e.preventDefault())
      wc.on('page-title-updated', e => e.preventDefault())
      wc.on('did-navigate-in-page', (_event, href, isMainFrame) => {
        if (isMainFrame && href !== officialUrl({site})) onAccountPage.delete(site)
      })
      wc.on('did-navigate', (_e, href) => {
        onAccountPage.delete(site)
        if (allowedOfficialPage(site, href)) view.setTitle(officialNames[site] + ' · ' + new URL(href).hostname)
      })
      wc.setWindowOpenHandler(({ url: href }) => {
        if (allowedOfficialPage(site, href)) {
          setImmediate(() => {
            if (!view.isDestroyed()) void wc.loadURL(href).catch(() => {})
          })
        }
        return { action: 'deny' }
      })
      wc.on('media-started-playing', () => {
        const owner = main()
        if (owner && !owner.isDestroyed()) owner.webContents.send('official:playing', site)
      })
      win = view
    }
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    const view = win
    // 再点账号入口时优先展示已打开的窗口，避免刷新未完成的扫码流程。
    if (!target.id && onAccountPage.has(site) && allowedOfficialPage(site, view.webContents.getURL())) return
    if (target.id) onAccountPage.delete(site)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([view.loadURL(url), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeout)
      })])
      if (!target.id) onAccountPage.add(site)
    } catch {
      if (!view.isDestroyed() && !allowedOfficialPage(site, view.webContents.getURL())) view.destroy()
      throw new Error('官网暂时无法加载，请稍后重试')
    } finally { clearTimeout(timer) }
  }
  ipcMain.handle('official:open', async (event, target: OfficialTarget) => {
    trusted(event)
    await open(target)
  })
}
