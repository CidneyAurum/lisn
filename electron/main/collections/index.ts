import {app, ipcMain, safeStorage, type BrowserWindow} from 'electron'
import {existsSync, readFileSync, unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {NAV,AUDIUS,DISK,CatalogError,type LibraryConnection} from '../../../shared/collections'
import {replaceText} from '../stateFiles'
import {Navidrome} from './navidrome'
import {AudiusCatalog} from './publicCatalog'
import {LocalLibrary} from '../localLibrary'
import type {SettingsStore} from '../settings'
import type {SourceProvider} from '../sources/spi'

export type Libraries = {
  local:LocalLibrary
  nav:Navidrome
  publicAudio:AudiusCatalog
  publicEnabled:()=>boolean
  preferLocal:()=>boolean
  disk:SourceProvider
}

export function installCollections(settings:SettingsStore, getWin:()=>BrowserWindow|null,
  changed:(id:string,disabled:boolean)=>void): Libraries{
  const root=app.getPath('userData'), identity=join(root,'accounts','server.dat')
  const local=new LocalLibrary(join(root,'library-refs.json'),()=>settings.get().downloadDir)
  const secure=()=>safeStorage.isEncryptionAvailable() && (process.platform!=='linux'||safeStorage.getSelectedStorageBackend()!=='basic_text')
  const nav=new Navidrome({
    load(){
      if(!existsSync(identity)||!secure())return
      const saved=readFileSync(identity,'utf8')
      if(saved.length>65536)return
      return JSON.parse(safeStorage.decryptString(Buffer.from(saved,'base64')))
    },
    save(value){
      try{
        if(!secure())return false
        replaceText(identity,safeStorage.encryptString(JSON.stringify(value)).toString('base64'))
        return true
      }catch{return false}
    },
    clear(){
      if(existsSync(identity)){
        try {unlinkSync(identity)}catch{replaceText(identity,'')}
      }
    }
  })
  const publicEnabled=()=>settings.get().audius!==false
  const publicAudio=new AudiusCatalog(publicEnabled)
  nav.changed=()=>changed(NAV,!nav.state().connected)
  const handle=(name:string,fn:(...args:any[])=>unknown)=>{
    ipcMain.handle('catalog:'+name,async(e,...args)=>{
      if(e.sender!==getWin()?.webContents || e.senderFrame!==e.sender.mainFrame)throw Error('只能在主窗口管理音乐来源')
      try{return await fn(...args)}catch(err){throw Error(err instanceof CatalogError ? err.message : '连接服务失败，请重试')}
    })
  }
  handle('state',()=>nav.state())
  handle('connect',(input:LibraryConnection)=>nav.connect(input))
  handle('check',()=>nav.check())
  handle('disconnect',()=>nav.disconnect())
  handle('browse',(q,page)=>nav.search(q,page))
  handle('playlists',()=>nav.playlists())
  handle('playlist',id=>nav.playlist(id))
  handle('audius',(q,page)=>publicAudio.search(q,page))
  handle('enabled',value=>{
    settings.patch({audius:value===true})
    changed(AUDIUS,value!==true)
  })
  return {local,nav,publicAudio,publicEnabled,preferLocal:()=>settings.get().preferLibrary!==false,
    disk:{id:DISK,name:'本地音乐',kind:'catalog',health:{status:'ok',okCount:0,failCount:0},
      caps:{platforms:['disk'],supportsSearch:false,qualities:['original']},
      resolveUrl:async()=>{throw new CatalogError('ambiguous')}}}
}
