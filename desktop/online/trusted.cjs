'use strict'
const {fileURLToPath}=require('node:url')
const path=require('node:path')
const fs=require('node:fs')

// Compare the real on-disk container, not the spelling of an 8.3 path.
// The renderer must still be the exact main frame, never a child or an overlay.
function documentGuard(view,file,realpath=fs.realpathSync.native){
 const dir=path.dirname(file),leaf=path.basename(file)
 const container=realpath(dir)
 let accepted
 return event=>{
   try{
     const frame=event.senderFrame
     if(event.sender!==view||!frame||frame!==view.mainFrame||view.isDestroyed())return false
     const address=frame.url
     if(typeof address!=='string'||!address)return false
     if(address===accepted)return true
     const url=new URL(address)
     if(url.protocol!=='file:'||url.host||url.search||url.hash||!address.startsWith('file:///')||
       /[\\?#\0]|%2f|%5c|%00/i.test(address)||url.pathname.startsWith('//'))return false
     const actual=fileURLToPath(url)
     if(path.basename(actual)!==leaf||realpath(path.dirname(actual))!==container)return false
     accepted=address
     return true
   }catch{return false}
 }
}
module.exports={documentGuard}
