import { app, BrowserWindow, ipcMain, safeStorage, session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { AccountError, NeteaseAccount, type AccountTransport, type Grant, type GrantStore } from './neteaseAccount'
import { replaceText } from './stateFiles'
import { neteaseMessages, type NetEaseState } from '../../shared/netease'

function authStore(): GrantStore {
  const file = path.join(app.getPath('userData'), 'accounts', 'netease.dat')
  const available = () => safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  return {
    load() {
      if (!fs.existsSync(file) || !available() || fs.statSync(file).size>100000) return
      try { return JSON.parse(safeStorage.decryptString(Buffer.from(fs.readFileSync(file,'utf8'),'base64'))) as Grant }
      catch { return }
    },
    save(grant) {
      if (!available()) return false
      try {
        replaceText(file, safeStorage.encryptString(JSON.stringify(grant)).toString('base64'))
        return true
      } catch { return false }
    },
    clear() {
      if (fs.existsSync(file)) {
        try { fs.unlinkSync(file) } catch { replaceText(file,'') }
      }
    }
  }
}

export function installNetease(main:()=>BrowserWindow|null,changed:(state:NetEaseState)=>void){
  const requireLocal=createRequire(__filename)
  let client:AccountTransport | undefined
  const service=new NeteaseAccount((method,data,options)=>{
    client ??= requireLocal('./netease-api.cjs') as AccountTransport
    const webFetch = options.website
      ? (url:string,init:RequestInit)=>session.fromPartition('persist:lisn-official-wy').fetch(url,init)
      : undefined
    return client(method,data,{...options,webFetch})
  },authStore())
  service.onChange=state=>{
    const w=main()
    if(w&&!w.isDestroyed())w.webContents.send('ncm:state-changed',state)
    changed(state)
  }
  const handle=(key:string,handler:(...args:any[])=>unknown)=>{
    ipcMain.handle('ncm:'+key,async(event,...args)=>{
      if(event.sender!==main()?.webContents || event.senderFrame!==event.sender.mainFrame)
        throw new Error('仅允许从播放器操作账号')
      try { return await handler(...args) }
      catch(e) { throw new Error(e instanceof AccountError ? e.message : neteaseMessages.offline) }
    })
  }
  handle('state',()=>service.state())
  handle('verify',()=>service.verify())
  handle('collection',(id,page,refresh)=>service.collection(id,page,!!refresh))
  handle('website',()=>service.useWebsite())
  handle('begin',()=>service.begin())
  handle('cancel',id=>service.cancel(id))
  handle('poll',id=>service.poll(id))
  handle('logout',()=>service.logout())
  handle('playlists',page=>service.playlists(page))
  handle('songs',(id,page)=>service.songs(id,page))
  handle('search',(keyword,page)=>service.search(keyword,page))
  return service
}
