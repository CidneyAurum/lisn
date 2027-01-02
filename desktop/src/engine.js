// SPDX-License-Identifier: AGPL-3.0-only
export {musicFreePort, lxPort, connectedPort, filePort} from './ports.js'
import { getMediaSourceAdapter } from '../upstream/MusicFreeDesktop/src/infra/pluginManager/main/getMediaSourceAdapter'
import { normalizeMediaSource } from '../upstream/MusicFreeDesktop/src/infra/pluginManager/main/mediaSource'
import { fetchWithSimilarFallback } from '../upstream/MusicFreeDesktop/src/renderer/mainWindow/core/trackPlayer/similarSource'
import { resolveSourcePreferLocal } from '../upstream/MusicFreeDesktop/src/renderer/mainWindow/core/trackPlayer/resolveSourcePreferLocal'
import { SourceCache } from '../upstream/MusicFreeDesktop/src/renderer/mainWindow/core/trackPlayer/sourceCache'
import { normalizeMatchText } from '../upstream/MusicFreeDesktop/src/renderer/mainWindow/core/trackPlayer/similarMusic'

const norm=s=>normalizeMatchText(typeof s==='string'?s.normalize('NFKC'):'')
const finite=n=>Number.isFinite(n)&&n>0
export const playable=(value)=>!!value && !value.freeTrialInfo && !value.trialInfo && !value.isTrial &&
  !value.preview && !value.trial && !value.isPreview && !value.drm && !value.encrypted &&
  !value.restricted && value.canPlay!==false && (value.code==null || Number(value.code)===200) &&
  !Object.keys(value.headers||{}).some(k=>/^(cookie|authorization|proxy-authorization)$/i.test(k))

// The upstream fuzzy picker is used only after exact edition and privacy checks.
export function exactRows(track,rows) {
  if(!Array.isArray(rows)||!norm(track.title)||!norm(track.artist)||track.artist==='未知歌手')return []
  const exact=new Map()
  for(const row of rows){
    if(!row || !row.id || !playable(row) || norm(row.title)!==norm(track.title) ||
       norm(row.artist)!==norm(track.artist))continue
    const album=norm(track.album), edition=norm(row.album)
    if(album && edition && album!==edition)continue
    if(finite(track.duration)&&finite(row.duration)){
      if(Math.abs(track.duration-row.duration)>Math.min(3.5,Math.max(.75,track.duration*.03)))continue
    }else if(!album || album!==edition)continue
    exact.set(String(row.id),row)
  }
  return exact.size===1?[...exact.values()]:[]
}
export function durationOk(expected,actual){
  if(!finite(actual))return false
  if(!finite(expected))return true
  return Math.abs(expected-actual)<=Math.max(.75,Math.min(4,expected*.035))
}
function interrupt(task,signal,limit){
  if(signal.aborted)return Promise.reject(new Error('cancelled'))
  return new Promise((resolve,reject)=>{
    let done=false
    const cleanup=(fn,v)=>{
      if(done)return
      done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);fn(v)
    }
    const abort=()=>cleanup(reject,new Error('cancelled'))
    const timer=setTimeout(()=>cleanup(reject,new Error('timeout')),Math.max(1,limit))
    signal.addEventListener('abort',abort,{once:true})
    Promise.resolve(task).then(x=>cleanup(resolve,x),e=>cleanup(reject,e))
  })
}
export function probeAudio(url,signal,ms=4500){
  return new Promise((resolve,reject)=>{
    const a=new Audio()
    let settled=false
    const close=()=>{
      a.pause();a.removeAttribute('src');a.load()
    }
    const cleanup=()=>{
      clearTimeout(clock);signal.removeEventListener('abort',abort)
      a.oncanplay=a.ondurationchange=a.onerror=a.onloadedmetadata=null
    }
    const fail=reason=>{if(settled)return;settled=true;cleanup();close();reject(Error(reason))}
    const abort=()=>fail('cancelled')
    const ready=()=>{
      if(settled || !finite(a.duration) || a.readyState<3)return
      settled=true;cleanup();resolve({audio:a,seconds:a.duration,close})
    }
    const clock=setTimeout(()=>fail('timeout'),ms)
    if(signal.aborted)return abort()
    signal.addEventListener('abort',abort,{once:true})
    a.preload='auto';a.muted=true
    a.onloadedmetadata=ready;a.ondurationchange=ready;a.oncanplay=ready
    a.onerror=()=>fail('decode')
    a.src=url
  })
}
const privateItem=s=>s.scope==='account'||s.scope==='file'
const empty=()=>({data:[]})
const cleanTrack=s=>({id:String(s.id),platform:s.platform,title:s.title,artist:s.artist,album:s.album,duration:s.duration})
const retryable=new Set(['decode','timeout','length','stalled','unavailable'])
export class Player {
  constructor({observe=()=>{},probe=probeAudio,volume=.25,budget=11500}={}){
    this.observe=observe;this.probe=probe;this.volume=volume;this.budget=budget
    this.cache=new SourceCache()
    // Short-lived, bounded, in-memory only. Never persist or log rejected addresses.
    this.recentClips=new Map()
    this.serial=0;this.state='idle';this.pin=null;this.current=null
  }
  notify(type,details={}){
    this.observe({type,serial:this.serial,elapsed:Math.round(performance.now()-(this.startAt||0)),...details})
  }
  setVolume(n){this.volume=Math.max(0,Math.min(1,n));if(this.opened)this.opened.audio.volume=this.volume}
  release(){
    const m=this.opened
    this.opened=null
    if(!m)return
    if(m.watch)clearInterval(m.watch)
    const a=m.audio
    a.onplaying=a.onended=a.ontimeupdate=a.onerror=a.onseeking=a.onseeked=a.ondurationchange=null
    m.close()
    m.release?.()
  }
  stop(){
    this.pending?.abort();this.pending=null;this.cache.clear()
    this.release();this.state='idle'
  }
  pause(){
    if(!this.current)return
    if(this.state==='resolving'){this.pending?.abort();this.cache.clear();this.release()}
    if(this.opened){this.resumeAt=this.opened.audio.currentTime;this.opened.audio.pause()}
    this.state='paused';this.notify('paused')
  }
  async resume(){
    const t=this.current
    if(!t)return false
    const m=this.opened
    if(!m||this.state!=='paused')return this.play(t,this.providers,{at:this.resumeAt||0})
    try{
      await m.audio.play()
      if(m!==this.opened)return false
      m.last=performance.now();this.state='playing';this.notify('resumed');return true
    }catch{if(m===this.opened)this.fail('output');return false}
  }
  seek(seconds){
    const m=this.opened
    if(!m || !Number.isFinite(seconds))return
    m.jumped=true;m.audio.currentTime=Math.max(0,Math.min(m.seconds-.05,seconds))
    this.notify('seek',{position:m.audio.currentTime})
  }
  rememberClip(url,seconds){
    if(!finite(seconds))return
    this.recentClips.delete(url)
    this.recentClips.set(url,{seconds,until:performance.now()+60_000})
    if(this.recentClips.size>32)this.recentClips.delete(this.recentClips.keys().next().value)
  }
  fail(reason){
    this.release();this.state='failed'
    this.notify('failed',{reason})
    return false
  }
  async play(track,providers,{at=0,once=false,choose=null,exclude=[],recovering=false,rescue=null}={}){
    this.stop()
    const control=new AbortController(),signal=control.signal
    this.serial++;this.startAt=performance.now();this.pending=control
    this.current=track;this.providers=providers;this.resumeAt=at;this.state='resolving'
    const pin=choose || (once?null:this.pin)
    this.notify('resolving',{pin})
    const deadline=this.startAt+this.budget
    const left=()=>Math.max(1,Math.floor(deadline-performance.now()))
    const stale=()=>signal.aborted||control!==this.pending
    let reference=finite(track.duration)?track.duration:null
    const fixed=track.scope==='account'
    const used=new Set(exclude)
    const pool=providers.filter(p=>p.enabled===true && p.authorized===true && (!pin||pin===p.key) &&
      (!privateItem(track)||p.key===track.platform || (p.local===true && p.allowLocalMatch===true)))
    const candidates=new Map()
    for(const p of pool)if(!used.has(p.backend)&&!candidates.has(p.backend))candidates.set(p.backend,p)
    const own=pool.find(p=>p.key===track.platform)
    if(own && !used.has(own.backend))candidates.set(own.backend,own)
    const options=[...candidates.values()]
    let lastError='unavailable',terminal=false,prepared=null
    const byKey=key=>options.find(p=>p.key===key)
    const quality=track.quality||'standard'
    const param=(item,p)=>({musicItem:cleanTrack(item),hash:p.key,quality,qualityOrder:[quality],qualityFallbackOrder:'lower'})
    const invalid=new Set()
    for(const [url,bad] of this.recentClips)if(bad.until<=this.startAt)this.recentClips.delete(url)
    const reject=(provider,reason,meta={})=>{
      if(!stale()){
        lastError=reason
        this.notify('rejected',{source:provider.key,reason,...meta})
      }
      return null
    }
    const tryCandidate=async(p,item)=>{
      if(!p||stale()||used.has(p.backend)||terminal||left()<=1)return null
      used.add(p.backend)
      this.notify('attempt',{source:p.key})
      let inspected
      const expected=reference||item.duration
      if(!finite(expected)&&!p.local)return reject(p,'missing')
      const ref={...cleanTrack(item),platform:p.key}
      try{
        const fetch=async()=>{
          const result=await getMediaSourceAdapter(param(ref,p),async({args})=>{
            if(stale()||terminal||left()<=1)return null
            try{
              const candidate=rescue && p===rescue.provider && p.local
                ? await p.recover(rescue.url,signal)
                : await p.resolve(item,args[1],signal)
              if(rescue && candidate){
                if(stale()){p.release?.(candidate.url);return null}
                this.notify('repaired',{source:p.key,missingMs:candidate.missingMs})
                signal.addEventListener('abort',()=>p.release?.(candidate.url),{once:true})
              }
              if(!candidate)return null
              if(candidate.code===-460 || candidate.code===429){lastError='busy';return null}
              if(!playable(candidate)){
                terminal=true;lastError='permission';return null
              }
              return normalizeMediaSource(candidate,args[1])
            }catch(e){
              if(e?.code==='denied'){terminal=true;lastError='permission'}
              else if(e?.code==='busy'){lastError='busy'}
              return null
            }
          },{call:Math.min(rescue?6900:4400,left()),budget:Math.min(rescue?7200:4900,left())})
          if(!result || result.origin!=='plugin' || !p.allows(result.url) || stale())return null
          return {...result,maxAge:0}
        }
        const value=await interrupt(this.cache.resolve(fetch,param(ref,p)),signal,Math.min(rescue?7600:5100,left()))
        if(stale())return null
        if(!value)return reject(p,terminal?'permission':lastError==='busy'?'busy':'unavailable')
        const bad=this.recentClips.get(value.url)
        if(invalid.has(value.url)||(!p.local && bad && bad.until>performance.now()&&!durationOk(expected,bad.seconds))){
          this.cache.invalidate(ref)
          return reject(p,'repeat',{expected,actual:bad?.seconds})
        }
        inspected=await this.probe(value.url,signal,Math.min(left(),4000))
        if(stale()||left()<=1){inspected.close();return null}
        if(!durationOk(expected,inspected.seconds)){
          if(!p.local)this.rememberClip(value.url,inspected.seconds)
          invalid.add(value.url);this.cache.invalidate(ref);inspected.close()
          return reject(p,'length',{expected:expected||0,actual:inspected.seconds})
        }
        prepared={...inspected,key:p.key,backend:p.backend,ref,expect:expected||inspected.seconds}
        if(p.local && p.recover && !rescue)prepared.recovery={provider:p,url:value.url}
        if(rescue)prepared.release=()=>p.release?.(value.url)
        this.notify('verified',{source:p.key,expected:prepared.expect,actual:prepared.seconds})
        return {...value,origin:'plugin',quality}
      }catch(e){
        inspected?.close()
        this.cache.invalidate(ref)
        if(stale())return null
        return reject(p,retryable.has(e?.message)?e.message:'unavailable')
      }
    }
    const find=async p=>{
      if(!p||terminal||stale()||!p.search || (privateItem(track)&&!p.local))return []
      const minimal={title:track.title,artist:track.artist,album:track.album,duration:track.duration}
      const records=await interrupt(p.search(minimal,signal),signal,Math.min(2500,left())).catch(()=>[])
      if(stale())return []
      const valid=exactRows({...track,duration:reference},records)
      if(!valid.length)reject(p,'mismatch')
      return valid
    }
    const pluginFetch=async()=>{
      if(stale()||terminal)return null
      return fetchWithSimilarFallback({musicItem:cleanTrack(track),hash:track.platform,quality,qualityOrder:[quality],qualityFallbackOrder:'lower'},
        {allowSimilarFallback:!fixed&&track.scope!=='file',isStale:()=>stale()||terminal},
        {isEnabled:()=>!terminal,getPlugins:()=>options.filter(p=>!p.local&&!used.has(p.backend)).map(p=>({hash:p.key,platform:p.key})),
         search:async hash=>terminal?empty():({data:await find(byKey(hash))}),
         getOwnSource:()=>own&&!own.local?tryCandidate(own,track):Promise.resolve(null),
         getMediaSource:({hash,musicItem})=>tryCandidate(byKey(hash),musicItem)
        },{search:Math.min(2650,left()),budget:left()})
    }
    try{
      // Never use another platform's first search result to fill an unknown duration.
      if(!reference && own?.search && !own.local && !privateItem(track) && track.id!=null && norm(track.artist) && norm(track.title)){
        const q={title:track.title,artist:track.artist,album:track.album}
        const rows=await interrupt(Promise.resolve().then(()=>own.search(q,signal)),signal,Math.min(2250,left())).catch(()=>[])
        if(stale())return false
        const found=Array.isArray(rows)?rows.filter(r=>r && String(r.id)===String(track.id) &&
          r.platform===own.key && norm(r.title)===norm(track.title) && norm(r.artist)===norm(track.artist) &&
          (!norm(track.album)||norm(r.album)===norm(track.album)) && finite(r.duration) && playable(r)):[]
        if(found.length===1){
          reference=found[0].duration
          this.notify('reference',{source:own.key,expected:reference})
        }
      }
      const result=await interrupt(resolveSourcePreferLocal({
        quality,tryLocal:async()=>{
          for(const p of options.filter(v=>v.local)){
            const item=p.key===track.platform ? track : (await find(p))[0]
            if(!item)continue
            const got=await tryCandidate(p,item)
            if(got)return got
          }
          return null
        },fetchFromPlugin:pluginFetch
      }),signal,left())
      if(stale())return false
      if(!result||!prepared){prepared?.close();control.abort();return this.fail(lastError)}
      const m=prepared
      this.opened=m
      const a=m.audio
      m.jumped=at>.3;m.last=performance.now();m.prev=at;m.acc=0
      const same=()=>!stale()&&m===this.opened
      if(at>0)a.currentTime=Math.min(at,m.seconds-.1)
      a.volume=this.volume
      a.ontimeupdate=()=>{
        if(!same())return
        const sec=a.currentTime,delta=sec-m.prev
        if(delta>0&&delta<1.8&&!a.seeking)m.acc+=delta
        if(sec!==m.prev)m.last=performance.now()
        m.prev=sec
        this.notify('time',{position:sec,actual:m.seconds,decoded:a.webkitAudioDecodedByteCount||0})
      }
      a.onseeking=()=>{m.jumped=true;m.last=performance.now()}
      const recover=reason=>{
        if(!same()||this.state!=='playing')return
        const sec=a.currentTime
        this.cache.invalidate(m.ref)
        this.notify('lost',{reason,source:m.key,position:sec})
        if(m.recovery && !recovering && reason==='decode'){
          void this.play(track,providers,{at:sec,choose:m.key,recovering:true,rescue:m.recovery})
          return
        }
        if(pin||recovering||privateItem(track))return this.fail(reason)
        void this.play(track,providers,{at:sec,once:true,recovering:true,exclude:[...used]})
      }
      const changed=()=>finite(a.duration)&&!durationOk(m.expect,a.duration)
      a.ondurationchange=()=>{
        if(!same()||!changed())return
        a.muted=true
        if(this.state==='paused')return this.fail('length')
        recover('length')
      }
      a.onended=()=>{
        if(!same()||this.state!=='playing')return
        if(changed()||a.currentTime<m.seconds-.2)return recover('length')
        const complete=!m.jumped&&m.acc>m.seconds*.85
        this.state='ended';clearInterval(m.watch)
        this.notify('ended',{source:m.key,complete,seconds:a.currentTime,coverage:m.acc,decoded:a.webkitAudioDecodedByteCount||0})
      }
      a.onerror=()=>recover('decode')
      if(changed())throw Error('length')
      a.muted=false
      await interrupt(a.play(),signal,Math.min(3000,left()))
      if(!same())return false
      if(changed())throw Error('length')
      this.state='playing';m.last=performance.now()
      this.notify('playing',{source:m.key,seconds:m.seconds,position:a.currentTime,alternate:m.key!==track.platform})
      m.watch=setInterval(()=>{if(same()&&this.state==='playing'&&!a.seeking&&performance.now()-m.last>5200)recover('stalled')},650)
      return true
    }catch(e){
      if(stale()){prepared?.close();return false}
      const reason=e?.message==='length'?'length':e?.message==='timeout'?'timeout':e?.name==='NotSupportedError'?'decode':'output'
      if(prepared && reason!=='output' && !pin && !recovering && !privateItem(track) && left()>1){
        this.notify('rejected',{source:prepared.key,reason})
        return this.play(track,providers,{once:true,at,exclude:[...used],recovering:true})
      }
      if(prepared!==this.opened)prepared?.close()
      control.abort()
      return this.fail(reason)
    }
  }
}
