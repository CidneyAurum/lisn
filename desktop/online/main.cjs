'use strict'
const {app,BrowserWindow,ipcMain,session,protocol,dialog,safeStorage,screen}=require('electron')
const {Gateway,apiNames}=require('./gateway.cjs')
const {Vault}=require('./vault.cjs')
const {formats,parseFile,replaceText}=require('./services.cjs')
const {createAccount,reason,download}=require('./account.cjs')
const {displayOptions,findPublicLyrics,overlayManager}=require('./lyrics.cjs')
const {documentGuard}=require('./trusted.cjs')
const fs=require('node:fs'),path=require('node:path')
const page=path.join(__dirname,'index.html')
const names=[...apiNames,'auto']
protocol.registerSchemesAsPrivileged([
  {scheme:'lisn-stream',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true}},
  {scheme:'lisn-art',privileges:{standard:true,secure:true}}
])
const reasons=['length','mismatch','unavailable','stale','permission','missing','cancelled','timeout','exists','decode','login','noDownload','limit']
async function start({hidden=false,events=()=>{},allowTest,root,testing}={}){
  await app.whenReady()
  const vault=new Vault(root||app.getPath('userData'))
  const ui=session.fromPartition('lisn-frontend',{cache:false})
  const transport=session.fromPartition('lisn-public',{cache:false})
  for(const s of [ui,transport]){
    s.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
    s.setPermissionCheckHandler(()=>false)
    s.on('will-download',e=>e.preventDefault())
  }
  ui.webRequest.onBeforeRequest((event,cb)=>cb({cancel:!['lisn-stream:','lisn-art:','file:','data:'].includes(new URL(event.url).protocol)}))
  let connection
  function account(){return connection??=createAccount(vault,safeStorage)}
  const gate=new Gateway(transport,events,vault,account)
  ui.protocol.handle('lisn-stream',req=>gate.stream(req))
  ui.protocol.handle('lisn-art',req=>gate.cover(req))
  const w=new BrowserWindow({width:1220,height:810,minWidth:890,minHeight:625,show:false,
    title:'聆 LISN',autoHideMenuBar:true,icon:path.join(__dirname,'icon.ico'),backgroundColor:'#faf9fc',
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false,session:ui,
      preload:path.join(__dirname,'preload.cjs'),devTools:false,backgroundThrottling:false}})
  const view=w.webContents
  view.setWindowOpenHandler(()=>({action:'deny'}))
  view.on('will-navigate',e=>e.preventDefault())
  view.on('will-attach-webview',e=>e.preventDefault())
  const overlay=overlayManager({BrowserWindow,screen,main:w,hidden,webSession:ui})
  const prefs=path.join(vault.dir,'origin.json')
  let selected='auto',lyrics=new AbortController(),downloading=false
  try{
    const k=JSON.parse(fs.readFileSync(prefs,'utf8')).selected
    if(names.includes(k))selected=k
  }catch{}
  const trusted=documentGuard(view,page,require('original-fs').realpathSync.native)
  let initialized=false,rendererReady=false
  const stage=(e,info)=>{if(trusted(e))overlay.frame(info)}
  ipcMain.on('listen:time',stage)
  function publish(items){return items.map(item=>gate.issue(item))}
  function record(handle){
    const row=gate.records.get(handle)
    if(!row)throw Error('stale')
    return row
  }
  function pageOf(rows,number){
    const p=Math.min(Math.max(1,Number.isInteger(number)?number:1),1000)
    return {rows:publish(rows.slice((p-1)*100,p*100)),total:rows.length,more:rows.length>p*100}
  }
  async function words(opt){
    const row=record(opt.handle)
    lyrics.abort()
    lyrics=new AbortController()
    const signal=lyrics.signal
    if(opt.pick){
      const chosen=await dialog.showOpenDialog(w,{title:'载入当前曲目的时间轴歌词',properties:['openFile'],filters:[{name:'LRC 歌词',extensions:['lrc']}]})
      if(chosen.canceled||signal.aborted)return {cancelled:true}
      const file=chosen.filePaths[0]
      if(!/\.lrc$/i.test(file))throw Error('mismatch')
      return {lines:await vault.lyric(row,file),source:'user'}
    }
    let result=await vault.lyric(row)
    if(result.length||!opt.online||row.platform==='file')return {lines:result,source:'local'}
    if(row.platform==='wy')result=await (await account()).lyric(row,signal)
    else result=await findPublicLyrics((url,init)=>transport.fetch(url,init),row,signal)
    return {lines:result,source:row.platform==='wy'?'wy':'lrclib'}
  }
  ipcMain.handle('listen',async(e,kind,opt={})=>{
    if(!trusted(e))throw Error('访问被拒绝')
    try{
      if(kind==='preference'){
        if(names.includes(opt.pin)){
          selected=opt.pin
          replaceText(prefs,JSON.stringify({selected}))
        }
        return {selected}
      }
      if(kind==='resume'){
        const result=await vault.resume(gate)
        result.lyric=displayOptions(result.lyric)
        initialized=true
        return {...result,selected}
      }
      if(!initialized)return {error:'notReady'}
      if(kind==='ready'){rendererReady=true;return {ok:true}}
      if(kind==='save'){
        vault.persist({...opt,lyric:displayOptions(opt.lyric)},gate)
        return {}
      }
      if(kind==='stage')return overlay.update(opt)
      if(kind==='lyrics')return await words(opt)
      if(kind==='recent'){vault.recent(record(opt.handle));return {}}
      if(kind==='like')return {liked:vault.like(record(opt.handle))}
      if(kind==='groups')return {items:[
        ...vault.sheets.map(t=>({title:t.name,count:t.songs.length,key:t.key})),
        ...vault.legacy().map((entry,i)=>({title:entry.name,count:entry.songs.length,ref:i,previous:true}))]}
      if(kind==='saveSheet')return vault.saveSheet(opt.title,opt.handles,gate)
      if(kind==='deleteSheet'){vault.removeSheet(opt.key);return {}}
      if(kind==='sheet'){
        const sheet=vault.sheets.find(x=>x.key===opt.key)
        if(!sheet)throw Error('stale')
        return {rows:publish(await vault.restore(sheet.songs))}
      }
      if(kind==='old'){
        const rows=vault.legacy()[opt.ref]?.songs||[]
        return {rows:rows.slice(0,500).map((r,i)=>({...r,platform:'old',id:'old'+i})),total:rows.length}
      }
      if(kind==='shelf'){
        if(opt.name==='file'){
          const r=await vault.scan()
          return {...pageOf(r.rows,opt.page),unavailable:r.missing,limited:r.limited}
        }
        const list=opt.name==='liked'?vault.likes:vault.history
        return pageOf(await vault.restore(list),opt.page)
      }
      if(kind==='add'){
        const directory=opt.folder===true
        const result=await dialog.showOpenDialog(w,directory?{title:'加入音乐文件夹',properties:['openDirectory','multiSelections']}:
          {title:'打开音频',properties:['openFile','multiSelections'],filters:[{name:'音频文件',extensions:formats}]})
        if(result.canceled)return {cancelled:true}
        const scan=await vault.add(result.filePaths,directory)
        const added=scan.rows.filter(r=>result.filePaths.includes(r.local.filePath))
        return pageOf(!directory&&added.length?added:scan.rows,1)
      }
      if(kind==='cloud'){
        const r=await (await account()).call(opt.action,opt)
        if(opt.action==='logout'){
          if([...gate.media.values()].some(t=>t.key==='wy'))gate.stop()
          for(const [id,t] of gate.records)if(t.platform==='wy')gate.records.delete(id)
        }
        if(r.rows)r.rows=publish(r.rows)
        return r
      }
      if(kind==='download'){
        const row=record(opt.handle)
        if(row.platform!=='wy'||downloading||allowTest)throw Error('permission')
        downloading=true
        try{return await download(await account(),row,dialog,w,parseFile)}
        finally{downloading=false}
      }
      if(kind==='lookup')return await gate.search(opt.query,selected,partial=>{
        if(!view.isDestroyed()&&trusted(e)&&Number.isSafeInteger(opt.id))view.send('listen:batch',{id:opt.id,...partial})
      })
      if(kind==='artist'&&selected!=='au')return await gate.artist(opt.handle)
      if(kind==='backup')return await gate.backup(opt.handle,opt.current)
      if(kind==='fragment')return await gate.fragment(opt.ticket,opt.index)
      if(kind==='check')return await gate.check(opt.handle)
      if(kind==='keep'&&Array.isArray(opt.ids)){gate.pin(opt.ids);return {}}
      if(kind==='stop'){gate.stop();return {}}
      if(kind==='open'){
        const track=record(opt.handle)
        if(allowTest&&(opt.alternate||!allowTest(track)))throw Error('permission')
        if(opt.device){
          if(allowTest&&track.platform!=='file')throw Error('permission')
          if(track.platform!=='wy'&&selected!=='auto')throw Error('permission')
          return await gate.tryDevice(opt.handle,!!opt.repair)
        }
        const destination=opt.alternate?opt.site:track.platform
        if(opt.alternate&&!apiNames.includes(destination))throw Error('permission')
        if(!['file','wy'].includes(track.platform)&&selected!=='auto'&&destination!==selected&&opt.once!==true)throw Error('mismatch')
        return await gate.open(opt.handle,!!opt.alternate,!!opt.repair,destination)
      }
    }catch(error){
      return {error:reason(error)||(error.name==='AbortError'?'cancelled':reasons.includes(error.message)?error.message:'unavailable')}
    }
    return {error:'unavailable'}
  })
  const shutting=()=>{
    overlay.close();lyrics.abort();clearTimeout(vault.timer)
    if(rendererReady)try{vault.flush()}catch{}
  }
  w.on('close',shutting)
  w.once('closed',()=>{
    ipcMain.off('listen:time',stage);ipcMain.removeHandler('listen')
    gate.stop();gate.queryController?.abort();ui.protocol.unhandle('lisn-stream');ui.protocol.unhandle('lisn-art')
  })
  if(!hidden)w.once('ready-to-show',()=>w.show())
  if(hidden)view.setAudioMuted(true)
  if(hidden&&testing)await testing({gate,vault,overlay})
  await w.loadFile(page)
  return w
}
if(require.main===module){
 // Preserve the original Electron safeStorage identity. v2 app data lives
 // under that profile, while renderer and network sessions stay in memory.
 const home=app.getPath('userData')
 fs.mkdirSync(home,{recursive:true})
 app.setPath('sessionData',home)
 if(!app.requestSingleInstanceLock())app.quit()
 else{
   app.on('second-instance',()=>{const w=BrowserWindow.getAllWindows().find(x=>x.isFocusable());if(w){w.restore();w.focus()}})
   app.on('window-all-closed',()=>app.quit())
   start().catch(()=>{dialog.showErrorBox('聆 LISN','启动失败，请检查应用目录与配置目录。');app.quit()})
 }
}
module.exports={start}
