'use strict'
// The coordinator holds opaque media handles. A failure never advances the queue.
function createTransport(core,call,observe,deviceFallback=false,platforms=['bc','au']){
  let state='idle',generation=0,active=null,volume=.25
  let decoder=null,position=0,origin='',session=null,lastAttempt='',lastRefusal=''
  const update=(type,rest={})=>observe({type,...rest})
  function stop(){
    generation++
    decoder?.stop()
    decoder=null;session=null
    state='idle'
    void call('stop')
  }
  async function play(row,choice='auto',once=false,start=0){
    stop()
    const own=generation
    const prior=active===row?(origin||lastAttempt):''
    lastRefusal=''
    active=row
    position=start
    const special=['file','wy'].includes(row.platform)
    if(special){choice=row.platform;once=false}
    const others=platforms.filter(k=>k!==row.platform)
    const initial=once?(platforms.includes(choice)&&choice!==prior?choice:prior===row.platform?others[0]:row.platform):(choice==='auto'?row.platform:choice)
    const alternatives=choice==='auto'&&!once&&!special?others.slice():[]
    origin=''
    let failed=false,attemptedDevice=false
    const attempt=async(key,canRetry,at,repair=false,previous=null)=>{
      if(own!==generation)return
      const target=key!==row.platform
      const device=target&&key==='file'
      const next=alternatives.shift()
      lastAttempt=key
      state='resolving'
      update('lookup',{key,target,at})
      const response=await call('open',{handle:row.handle,site:key,alternate:target&&!device,once,repair,device})
      if(own!==generation)return
      const reject=async reason=>{
        if(own!==generation||failed)return
        lastRefusal=reason
        update('refused',{reason,key})
        if(key==='file'&&response?.repairable&&reason==='decode'&&!repair)return attempt(key,false,position,true,previous)
        if(canRetry&&next&&!['permission','stale','output','cancelled'].includes(reason)&&row.duration>0){
          return attempt(next,alternatives.length>0,position)
        }
        if(deviceFallback&&!attemptedDevice&&!once&&row.platform!=='file'&&(choice==='auto'||row.platform==='wy')&&row.duration>0&&
           !['cancelled','output','stale','permission','login','noDownload'].includes(reason)){
          attemptedDevice=true
          return attempt('file',false,position,false,{reason,key})
        }
        failed=true
        state='failed'
        decoder?.stop()
        void call('stop')
        update('failed',device&&previous&&reason==='mismatch'?previous:{reason,key})
      }
      if(!response?.url)return reject(response?.error||'unavailable')
      const track=response.track
      if(track.platform!==key||(key!=='file'&&!track.duration)||
          (row.duration>0&&!core.durationOk(row.duration,track.duration)))return reject('length')
      row.duration||=track.duration
      if(target&&!core.exactRows(row,[track]).length)return reject('mismatch')
      update('matched',{key,seconds:track.duration,newArt:!target&&track.hasCover&&!row.hasCover})
      const provider={key,backend:key,enabled:true,authorized:true,local:key==='file',
        allows:url=>url===response.url,resolve:async()=>({url:response.url})}
      let reason='unavailable'
      const engine=new core.Player({
        volume,budget:12900,
        probe:(url,signal)=>response.segmented?probeSegments(url,signal,10000,call):core.probeAudio(url,signal,9000),
        observe:event=>{
          if(own!==generation||decoder!==engine)return
          if(event.type==='rejected')reason=event.reason
          if(event.type==='playing'){
            origin=key;state='playing'
            row.duration||=event.seconds
            update('playing',{key,seconds:event.seconds,at:event.position,missing:response.missing})
          }
          if(event.type==='lost')position=event.position
          if(event.type==='time'){
            position=event.position
            update('time',{key,position,bytes:event.decoded})
          }
          if(event.type==='ended'){
            state='ended'
            update('ended',{key,complete:event.complete,seconds:event.seconds,decoded:event.decoded,coverage:event.coverage})
          }
          if(event.type==='failed'){
            const message=event.reason==='unavailable'?reason:event.reason
            void reject(message)
          }
        }
      })
      decoder=engine
      engine.pin=key
      await engine.play(track,[provider],{at:Math.max(0,Math.min(at,track.duration-.12))})
    }
    session={choice,once}
    return attempt(initial,choice==='auto'&&!once,start)
  }
  return {
    play,
    stop,
    get state(){return state},
    get origin(){return origin},
    get lastAttempt(){return lastAttempt},
    get lastRefusal(){return lastRefusal},
    get position(){return decoder?.opened?.audio.currentTime??position},
    setVolume(value){volume=Math.min(1,Math.max(0,value));decoder?.setVolume(volume)},
    seek(at){if(['playing','paused'].includes(state))decoder?.seek(at)},
    async toggle(){
      if(!active)return
      if(state==='resolving'){
        stop()
        update('cancelled')
      }else if(state==='playing'){
        decoder.pause();state='paused';update('paused',{key:origin})
      }else if(state==='paused'){
        const handle=generation
        const ok=await decoder.resume()
        if(ok&&generation===handle){state='playing';update('resumed',{key:origin})}
      }else return play(active,session?.choice||'auto',session?.once||false)
    },
  }
}
if(typeof module!=='undefined')module.exports={createTransport}
