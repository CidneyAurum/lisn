import {installCollections} from './collections'
import {NAV,AUDIUS} from '../../shared/collections'
import { installNetease } from './netease'
import { NETEASE_ID } from '../../shared/netease'
import { registerOfficialPages } from './officialPages'
import { app, BrowserWindow, Tray, Menu, ipcMain } from 'electron'
import path from 'node:path'
import { SourceRegistry } from './sources/registry'
import { LxSourceManager } from './sources/lx-runner/manager'
import { MusicFreeManager } from './sources/musicfree/manager'
import { SettingsStore } from './settings'
import { MediaServer } from './mediaServer'
import { DownloadManager } from './downloader'
import { PlaylistStore } from './playlists'
import { registerIpc } from './ipc'
import { readState } from './stateFiles'
import type { HttpSourceConfig } from './sources/http-generic'

let win: BrowserWindow | null = null
let quitting = false

// 单实例锁:二次启动时聚焦已有窗口
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) { win.show(); win.focus() }
  })
}
let tray: Tray | null = null
let limbusOverlay: BrowserWindow | null = null

// lx 沙箱内脚本的异步网络失败（如 ikun 启动自检）可能产生未处理 rejection——只记日志，不影响应用
process.on('unhandledRejection', (reason) => {
  diagLog('[unhandledRejection] ' + (reason instanceof Error ? reason.name : 'unknown'))
})
// 未捕获异常同样兜底（如 AbortSignal 超时）：记日志不弹 GUI 错误框，避免打扰
process.on('uncaughtException', (err) => {
  diagLog('[uncaughtException] ' + (err instanceof Error ? err.name : 'unknown'))
})

function loadBounds(): { width: number; height: number; x?: number; y?: number } {
  try {
    const f = path.join(app.getPath('userData'), 'window-state.json')
    const b = JSON.parse(fs.readFileSync(f, 'utf-8'))
    if (b.width >= 1120 && b.height >= 720) return b
  } catch { /* 首次运行 */ }
  return { width: 1440, height: 920 }
}

/** 诊断日志:写入 userData/lisn.log,便于排查播放中断等现场问题 */
export function diagLog(line: string): void {
  try {
    const f = path.join(app.getPath('userData'), 'lisn.log')
    if (fs.existsSync(f) && fs.statSync(f).size > 2 * 1024 * 1024) fs.renameSync(f, f + '.previous')
    const message = line.replace(/https?:\/\/[^\s]+/gi, '[url]').replace(/[\r\n]+/g, ' ').slice(0, 400)
    fs.appendFileSync(f, new Date().toISOString() + ' ' + message + '\n')
  } catch { /* ignore */ }
}

app.on('web-contents-created', (_event, content) => {
  content.setWindowOpenHandler(() => ({ action: 'deny' }))
  content.on('will-navigate', event => event.preventDefault())
  content.on('will-attach-webview', event => event.preventDefault())
})

function createWindow(): void {
  const bounds = loadBounds()
  win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x != null ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 980,
    minHeight: 660,
    frame: false,
    backgroundColor: '#141412',
    show: false,
    icon: path.join(app.getAppPath(), 'build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      additionalArguments: app.isPackaged ? [] : ['--lisn-devtools-fixture'],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win?.show())
  // 渲染进程崩溃(含 OOM/GPU 异常)自动重载,避免留下黑窗
  win.webContents.on('render-process-gone', (_e, details) => {
    diagLog('[crash] render-process-gone reason=' + details.reason + ' exit=' + details.exitCode)
    console.error('[render-process-gone]', details.reason, details.exitCode)
    setTimeout(() => { try { win?.webContents.reload() } catch { /* ignore */ } }, 500)
  })
  // 开发期调试截图：GLASS_DEBUG_SHOT=1 时 2.5s 后截屏
  if (process.env.GLASS_DEBUG_SHOT === '1') {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const img = await win!.webContents.capturePage()
          fs.mkdirSync(path.join(app.getPath('userData'), 'debug'), { recursive: true })
          const p = path.join(app.getPath('userData'), 'debug', 'window.png')
          fs.writeFileSync(p, img.toPNG())
          console.log('[debug] screenshot saved: ' + p)
        } catch (e) { console.error('[debug] screenshot failed', e) }
      }, 2500)
    })
  }
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  // 关闭按钮 → 最小化到托盘(托盘菜单/再次点击退出)
  win.on('close', (e) => {
    try {
      const b = win?.getBounds()
      if (b) fs.writeFileSync(path.join(app.getPath('userData'), 'window-state.json'), JSON.stringify(b))
    } catch { /* ignore */ }
    if (!quitting && tray) {
      e.preventDefault()
      win?.hide()
    }
  })
  win.on('closed', () => { win = null })
}

import fs from 'node:fs'

// 开发期 CDP 调试通道:LISN_CDP_PORT=9222 pnpm dev → 渲染进程可程序化验证
if (!app.isPackaged && process.env.LISN_CDP_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.LISN_CDP_PORT)
}

// 悬浮窗覆盖整个工作区(透明+穿透),歌词位置由渲染端随机落位,无需按 pos 摆窗
function placeLimbusOverlay(): void {
  try {
    const wa = require('electron').screen.getPrimaryDisplay().workArea
    limbusOverlay?.setBounds({ x: wa.x, y: wa.y, width: wa.width, height: wa.height })
  } catch { /* ignore */ }
}

app.whenReady().then(async () => {
  const userData = app.getPath('userData')
  const sourcesDir = path.join(userData, 'sources')
  const templatesPath = path.join(sourcesDir, 'http-templates.json')

  const settings = new SettingsStore(path.join(userData, 'settings.json'), path.join(app.getPath('music'), 'GlassMusic'))
  const mediaServer = new MediaServer({ onDiagnostic: message => diagLog('[media] ' + message) })
  await mediaServer.start()
  diagLog('[media] proxy port=' + mediaServer.port)
  diagLog('[app] start version=' + app.getVersion() + ' build=' + new Date().toISOString().slice(0, 10) + ' features=proxy-reconnect,watchdog,diag')

  const lx = new LxSourceManager(sourcesDir)
  await lx.init()
  const mf = new MusicFreeManager(sourcesDir)
  await mf.init()
  const account = installNetease(() => win, state => {
    if (!state.connected) {
      mediaServer.revokeProvider(NETEASE_ID)
      downloads.cancelProvider(NETEASE_ID)
    }
    if (!state.connected && settings.get().pinnedProviderId === NETEASE_ID) {
      settings.patch({mode:'auto', pinnedProviderId:null})
      registry.mode = 'auto'
    }
    refreshSources()
  })
  if (!account.state().connected && settings.get().pinnedProviderId === NETEASE_ID)
    settings.patch({mode:'auto', pinnedProviderId:null})
  const collections=installCollections(settings,()=>win,(id,disabled)=>{
    mediaServer.revokeProvider(id)
    downloads.cancelProvider(id)
    if(disabled && settings.get().pinnedProviderId===id){
      settings.patch({mode:'auto',pinnedProviderId:null})
      registry.mode='auto'
    }
    win?.webContents.send('catalog:revoke',id)
    refreshSources()
  })
  const pin=settings.get().pinnedProviderId
  if((pin===NAV && !collections.nav.state().connected) || (pin===AUDIUS && !collections.publicEnabled()))
    settings.patch({mode:'auto',pinnedProviderId:null})
  const registry = new SourceRegistry(lx, mf, account,collections)
  registry.mode = settings.get().mode
  // 窗口可见前先注册内置和本地模板源；插件就绪后再补充。
  const templatesForPlayback = () => readState<{ templates: HttpSourceConfig[] }>(templatesPath, 'templates')?.templates ?? []
  registry.rebuild(templatesForPlayback())
  app.once('before-quit', () => mediaServer.stop())

  const broadcast = (channel: string, payload: any) => win?.webContents.send(channel, payload)
  const downloads = new DownloadManager(registry, settings, broadcast)
  const playlists = new PlaylistStore(path.join(userData, 'playlists.json'))

  registerOfficialPages(() => win,registry)
  registerIpc({
    getWin: () => win, log: diagLog,
    registry, lx, mf, settings, downloads, mediaServer,
    templatesPath,
    playlists,
    broadcast
  })

  // ---- 桌面歌词悬浮窗(limbus 演出 overlay) ----
  // 区分用户要求的状态和窗口创建中的瞬时状态。两个窗口都可能先加载完。
  let enabled = settings.get().desktopLyrics === true
  let overlayReady = false
  let latestLyrics: unknown
  let latestTime = 0
  let advancing=false
  const notify = () => {
    if (win && !win.isDestroyed()) win.webContents.send('limbus:state', enabled)
  }
  const sendToOverlay = (ch: string, payload: unknown) => {
    if (enabled && overlayReady && limbusOverlay && !limbusOverlay.isDestroyed())
      limbusOverlay.webContents.send(ch, payload)
  }
  const replayOverlay = () => {
    if (!enabled) return
    sendToOverlay('limbus:config', settings.get().limbus ?? {})
    if (latestLyrics) sendToOverlay('overlay:lyrics', latestLyrics)
    sendToOverlay('overlay:pos',{sec:latestTime,advancing})
    if (win && !win.isDestroyed()) win.webContents.send('overlay:repush')
  }
  ipcMain.on('overlay:lyrics', (e, data) => {
    if (e.sender !== win?.webContents || !enabled) return
    latestLyrics = data
    sendToOverlay('overlay:lyrics', data)
  })
  ipcMain.on('overlay:pos', (e, sec, running) => {
    if (e.sender !== win?.webContents || !enabled || !Number.isFinite(sec)) return
    latestTime = Math.max(0, sec)
    advancing=running===true
    sendToOverlay('overlay:pos',{sec:latestTime,advancing})
  })
  ipcMain.on('limbus:setPos', () => placeLimbusOverlay())
  ipcMain.on('limbus:setConfig', (e, cfg) => {
    if (e.sender !== win?.webContents || !cfg || typeof cfg !== 'object') return
    settings.patch({ limbus: cfg })
    sendToOverlay('limbus:config', cfg)
  })
  ipcMain.on('diag:log', (_e, msg: string) => diagLog('[renderer] ' + String(msg).slice(0, 400)))
  ipcMain.on('overlay:ready', (e) => {
    if (limbusOverlay?.webContents !== e.sender) return
    overlayReady = true
    replayOverlay()
    diagLog('[lyrics] overlay-ready')
  })
  ipcMain.handle('limbus:visible', () => enabled)
  const showLyrics = () => {
    if (limbusOverlay && !limbusOverlay.isDestroyed()) {
      placeLimbusOverlay()
      limbusOverlay.showInactive()
      replayOverlay()
      return
    }
    const { screen } = require('electron') as typeof import('electron')
    const wa = screen.getPrimaryDisplay().workArea
    const ow = new BrowserWindow({
      ...wa, transparent: true, frame: false, hasShadow: false, show: false,
      alwaysOnTop: true, skipTaskbar: true, resizable: false, focusable: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false
      }
    })
    limbusOverlay = ow
    overlayReady = false
    ow.setAlwaysOnTop(true, 'screen-saver')
    ow.setIgnoreMouseEvents(true, { forward: true })
    screen.on('display-metrics-changed', placeLimbusOverlay)
    ow.on('closed', () => {
      screen.off('display-metrics-changed', placeLimbusOverlay)
      if (limbusOverlay !== ow) return
      limbusOverlay = null
      overlayReady = false
      if (!quitting) { enabled = false; notify() }
    })
    ow.webContents.on('did-start-loading', () => { overlayReady = false })
    ow.webContents.on('did-finish-load', () => {
      if (enabled && !ow.isDestroyed()) { ow.showInactive(); notify(); replayOverlay() }
    })
    ow.webContents.once('render-process-gone', () => {
      if (!quitting && !ow.isDestroyed()) { diagLog('[lyrics] renderer-reload'); ow.webContents.reload() }
    })
    void ow.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: 'overlay' }).catch(() => {
      diagLog('[lyrics] load-failed')
      if (!ow.isDestroyed()) ow.destroy()
    })
  }
  ipcMain.handle('limbus:toggle', (event,temporary=false) => {
    if(event.sender!==win?.webContents)throw Error('请从播放器打开歌词')
    enabled = !enabled
    try {
      if (enabled) showLyrics()
      else {
        latestLyrics = undefined
        latestTime = 0
        advancing=false
        limbusOverlay?.hide()
      }
      if(temporary!==true)settings.patch({ desktopLyrics: enabled })
    } catch (error) {
      enabled = !!limbusOverlay?.isVisible()
      notify()
      throw error
    }
    notify()
    return enabled
  })

  await createWindow()
  if (enabled) {
    try { showLyrics() } catch { enabled = false; notify(); diagLog('[lyrics] startup-failed') }
  }

  // 系统托盘
  try {
    const candidates = [
      path.join(app.getAppPath(), 'build/icon.png'),
      path.join(__dirname, '../../build/icon.png'),
      path.join(process.resourcesPath ?? '', 'build/icon.png'),
      path.join(process.resourcesPath ?? '', 'icon.png'),
    ]
    const iconPath = candidates.find(p => fs.existsSync(p))
    if (!iconPath) throw new Error('托盘图标文件缺失: ' + candidates.join(' | '))
    tray = new Tray(iconPath)
    tray.setToolTip('聆 LISN')
    const showWin = () => { win?.show(); win?.focus() }
    tray.on('click', showWin)
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '显示主界面', click: showWin },
      { type: 'separator' },
      { label: '播放 / 暂停', click: () => win?.webContents.send('tray:control', 'toggle') },
      { label: '下一首', click: () => win?.webContents.send('tray:control', 'next') },
      { label: '上一首', click: () => win?.webContents.send('tray:control', 'prev') },
      { type: 'separator' },
      { label: '退出', click: () => { quitting = true; app.quit() } }
    ]))
  } catch (e) {
    console.warn('[tray] 初始化失败(不影响主功能)', e)
  }

  // 音源脚本加载（与窗口并行展示 UI）
  const refreshSources = () => {
    const templates = templatesForPlayback()
    registry.rebuild(templates)
    broadcast('sources:changed', {
      providers: registry.snapshot(), mode: registry.mode, pinnedProviderId: settings.get().pinnedProviderId,
      lxEntries: lx.snapshot(), mfEntries: mf.snapshot(),
      templates: templates.map(({ id, name, enabled }) => ({ id, name, enabled })), resolveOrder: lx.resolveOrder
    })
  }
  void Promise.all([lx.loadAll(refreshSources), mf.loadAll(refreshSources)]).then(([lxR, mfR]) => {
    console.log('[sources] lx loaded:', JSON.stringify(lxR.ok), 'failed:', JSON.stringify(lxR.failed))
    console.log('[sources] mf loaded:', JSON.stringify(mfR.ok), 'failed:', JSON.stringify(mfR.failed))
    if (settings.get().autoCheckUpdates) {
      void Promise.allSettled([lx.checkUpdates(), mf.checkUpdates()]).then(refreshSources)
    }
  })
})

app.on('before-quit', () => { quitting = true })

app.on('window-all-closed', () => {
  app.quit()
})
