// Local FLAC fallback. This worker never writes to disk and never contacts a service.
const {parentPort,workerData}=require('node:worker_threads')
const fs=require('node:fs')
const path=require('node:path')
const {file,size,mtimeMs}=workerData
const maximum=128*1024*1024
// In this worker Emscripten must load the adjacent WASM file through fs.
globalThis.fetch=undefined
process.env.FLAC_SCRIPT_LOCATION=__dirname+path.sep
const flac=require('./libflac.min.wasm.js')
function decode(){
  let handle,fd,stream,wave,alignment,width,last=0,missing=0,errors=0
  const chunk=new Uint8Array(65536)
  const ensure=value=>{if(!value)throw Error('Invalid local stream')}
  const check=()=>{
    const stat=fs.fstatSync(fd)
    ensure(stat.isFile() && stat.size===size && stat.mtimeMs===mtimeMs)
  }
  function metadata(m){
    if(!m || stream)return
    const {sampleRate:rate,total_samples:frames,channels,bitsPerSample:bits}=m
    ensure([16,24].includes(bits)&&[1,2].includes(channels)&&Number.isInteger(rate)&&rate>=8000&&rate<=192000)
    width=bits/8
    alignment=channels*width
    const bytes=frames*alignment
    ensure(Number.isSafeInteger(frames) && frames>0 && bytes<=maximum)
    stream=m
    // Silence occupies only missing sample positions. It never shifts later lyrics or seeks.
    wave=Buffer.alloc(44+bytes)
    wave.write('RIFF',0);wave.writeUInt32LE(36+bytes,4);wave.write('WAVEfmt ',8)
    wave.writeUInt32LE(16,16);wave.writeUInt16LE(1,20);wave.writeUInt16LE(channels,22)
    wave.writeUInt32LE(rate,24);wave.writeUInt32LE(rate*alignment,28)
    wave.writeUInt16LE(alignment,32);wave.writeUInt16LE(bits,34)
    wave.write('data',36);wave.writeUInt32LE(bytes,40)
  }
  function read(request){
    const count=fs.readSync(fd,chunk,0,Math.min(request,chunk.length))
    return {buffer:chunk.subarray(0,count),readDataLength:count}
  }
  function write(planes,frame) {
    ensure(stream && frame.sampleRate===stream.sampleRate && frame.bitsPerSample===stream.bitsPerSample &&
      planes.length===stream.channels && frame.numberType==='samples')
    const n=frame.blocksize,start=frame.number
    ensure(Number.isInteger(start) && Number.isInteger(n) && n>0 && start>=last && start+n<=stream.total_samples)
    ensure(last!==0 || start===0)
    missing+=start-last
    ensure(missing<=Math.min(stream.sampleRate*2,stream.total_samples*.03))
    // libflac.js exposes each 24-bit sample in a four-byte little-endian slot.
    const stride=width===3?4:2
    for(let c=0;c<planes.length;c++){
      const data=planes[c]
      ensure(data.length===n*stride)
      for(let i=0,j=44+start*alignment+c*width;i<data.length;i+=stride,j+=alignment){
        wave[j]=data[i];wave[j+1]=data[i+1]
        if(width===3)wave[j+2]=data[i+2]
      }
    }
    last=start+n
    return true
  }
  try{
    ensure(typeof file==='string' && /\.flac$/i.test(file) && size<=maximum && !fs.lstatSync(file).isSymbolicLink())
    fd=fs.openSync(file,'r')
    check()
    handle=flac.create_libflac_decoder(false)
    ensure(handle && flac.init_decoder_stream(handle,read,write,()=>{ensure(++errors<=80)},metadata)===0)
    ensure(flac.FLAC__stream_decoder_process_until_end_of_stream(handle) && flac.FLAC__stream_decoder_finish(handle))
    ensure(stream && last===stream.total_samples && wave && errors<=80)
    check()
    parentPort.postMessage({wave:wave.buffer,missingMs:Math.round(missing*1000/stream.sampleRate),errors},[wave.buffer])
  }catch{
    parentPort.postMessage(null)
  }finally{
    if(handle)flac.FLAC__stream_decoder_delete(handle)
    if(fd!==undefined)fs.closeSync(fd)
  }
}
if(flac.isReady())decode()
else flac.on('ready',decode)
