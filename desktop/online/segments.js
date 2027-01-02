'use strict'
// The renderer receives only a per-play ticket and numbered segments. No remote URI is accepted.
function probeSegments(ticket,signal,timeout,call){
 return new Promise((resolve,reject)=>{
   if(!window.Hls?.isSupported())return reject(Error('decode'))
   const media=new Audio()
   media.muted=true
   const root='https://media.invalid/'
   class LocalLoader {
     constructor(){
       this.stats={aborted:false,loaded:0,total:0,retry:0,chunkCount:0,bwEstimate:0,
         loading:{start:0,first:0,end:0},parsing:{start:0,end:0},buffering:{start:0,first:0,end:0}}
     }
     abort(){this.stats.aborted=true}
     destroy(){this.abort();this.context=null}
     async load(context,_config,callbacks){
       this.context=context
       const {url}=context
       const path=url.startsWith(root)?url.slice(root.length):''
       const index=path==='main.m3u8'?'manifest':/^\d{1,4}\.ts$/.test(path)?Number(path.slice(0,-3)):null
       const s=this.stats
       s.loading.start=performance.now()
       try{
         if(index===null)throw Error('index')
         const data=await call('fragment',{ticket,index})
         if(s.aborted||signal.aborted||closed)return
         if(index==='manifest'?typeof data!=='string':!(data instanceof ArrayBuffer))throw Error('data')
         s.loading.first=s.loading.end=performance.now()
         s.loaded=s.total=index==='manifest'?data.length:data.byteLength
         s.chunkCount=1
         callbacks.onSuccess({url,data,code:200},s,context,null)
       }catch{
         if(!s.aborted&&!signal.aborted&&!closed)callbacks.onError({code:502,text:'segment'},context,null,s)
       }
     }
   }
   let closed=false,settled=false
   const hls=new Hls({loader:LocalLoader,enableWorker:false,lowLatencyMode:false,maxBufferLength:26,maxMaxBufferLength:45,
     backBufferLength:12,progressive:false,debug:false,autoStartLoad:true})
   const cleanup=()=>{
     clearTimeout(watch)
     media.oncanplay=media.onloadedmetadata=media.ondurationchange=media.onerror=null
   }
   const close=()=>{
     if(closed)return
     closed=true;cleanup()
     signal.removeEventListener('abort',cancel)
     media.pause();hls.destroy()
     media.removeAttribute('src');media.load()
   }
   const failed=reason=>{
     if(closed)return
     if(settled){
       media.dispatchEvent(new Event('error'))
       return
     }
     settled=true;close();reject(Error(reason))
   }
   const cancel=()=>settled?close():failed('cancelled')
   const watch=setTimeout(()=>failed('timeout'),timeout)
   if(signal.aborted)return cancel()
   signal.addEventListener('abort',cancel,{once:true})
   const ready=()=>{
     if(settled||closed||!Number.isFinite(media.duration)||media.duration<=0||media.readyState<3)return
     cleanup();settled=true;resolve({audio:media,seconds:media.duration,close})
   }
   media.oncanplay=media.onloadedmetadata=media.ondurationchange=ready
   media.onerror=()=>failed('decode')
   hls.on(Hls.Events.ERROR,(_e,error)=>{if(error.fatal)failed('decode')})
   hls.on(Hls.Events.MEDIA_ATTACHED,()=>{if(!closed)hls.loadSource(root+'main.m3u8')})
   hls.attachMedia(media)
 })
}
