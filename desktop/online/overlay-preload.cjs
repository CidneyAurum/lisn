const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('bridge',{receive:handler=>ipcRenderer.on('stage:frame',(_,frame)=>handler(frame))})
