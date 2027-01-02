import {Worker} from 'node:worker_threads'
import path from 'node:path'
import {lstatSync} from 'node:fs'

export type RecoveredAudio={wave:Buffer;missingMs:number;errors:number}
export type FileIdentity={size:number;mtimeMs:number}
const max=128*1024*1024

/** Only callable with a path already checked by the local library and its original read ticket. */
export async function rescueFlac(file:string,original:FileIdentity,signal:AbortSignal):Promise<RecoveredAudio|undefined>{
  if(signal.aborted || !/\.flac$/i.test(file) || original.size>max)return
  const current=lstatSync(file)
  if(!current.isFile()||current.size!==original.size||current.mtimeMs!==original.mtimeMs)return
  const base=__dirname.replace(/([\\/])app\.asar([\\/])/i,'$1app.asar.unpacked$2')
  const child=new Worker(path.join(base,'flac','worker.cjs'),{
    workerData:{file,size:original.size,mtimeMs:original.mtimeMs},env:{},
    execArgv:[],resourceLimits:{maxOldGenerationSizeMb:96},stdout:true,stderr:true
  })
  child.stdout.resume()
  child.stderr.resume()
  return new Promise(resolve=>{
    let done=false
    const stop=()=>finish()
    const finish=(result?:RecoveredAudio)=>{
      if(done)return
      done=true
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      void child.terminate().catch(()=>{})
      resolve(result)
    }
    const timer=setTimeout(stop,6200)
    signal.addEventListener('abort',stop,{once:true})
    child.once('error',stop)
    child.once('exit',stop)
    child.once('message',m=>{
      if(!(m?.wave instanceof ArrayBuffer) || m.wave.byteLength>max+44 ||
          !Number.isInteger(m.missingMs)||m.missingMs<0||m.missingMs>2000)return stop()
      finish({wave:Buffer.from(m.wave),missingMs:m.missingMs,errors:m.errors})
    })
    if(signal.aborted)stop()
  })
}
