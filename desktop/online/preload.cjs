const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('library',{
  call:(kind,options)=>ipcRenderer.invoke('listen',kind,options),
  onBatch:fn=>ipcRenderer.on('listen:batch',(_event,data)=>fn(data)),
  frame:packet=>ipcRenderer.send('listen:time',packet)
})
