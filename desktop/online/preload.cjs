const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('library',{
  call:(kind,options)=>ipcRenderer.invoke('listen',kind,options),
  frame:packet=>ipcRenderer.send('listen:time',packet)
})
