import type { Song, SongOrigin } from './spi'
import {platformId} from '../../../shared/trackIdentity'
import { networkSignal } from './playbackResolver'

const string = (s:unknown) => typeof s === 'string' || typeof s === 'number' ? String(s).trim() : ''
function decode(raw:unknown) {
  return string(raw).replace(/&amp;/g,'&').replace(/&apos;|&#39;/g,"'").replace(/&quot;/g,'"')
    .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').trim()
}
export function kuwoItem(data:Record<string,unknown>): Song | undefined {
  const id=string(data.MUSICRID ?? data.rid).replace(/^MUSIC_/i,'')
  const name=decode(data.SONGNAME || data.NAME || data.name)
  const artist=decode(data.ARTIST || data.artist)
  if (!/^[1-9]\d{0,18}$/.test(id) || !name || !artist) return
  const seconds=Number(data.DURATION ?? data.duration)
  const cover=string(data.web_albumpic_short)
  const picUrl=/^\d+\/[\w/-]+\.(?:jpg|png|webp|jpeg)$/i.test(cover)
    ? 'https://img4.kuwo.cn/star/albumcover/'+cover.replace(/^\d+\//,'500/') : undefined
  const album=decode(data.ALBUM || data.album)
  const formats=string(data.FORMATS).split('|')
  const offered = [formats.includes('MP3128')?'128k':'',formats.includes('MP3H')||formats.includes('MP3320')?'320k':'',
    formats.includes('ALFLAC')||formats.includes('FLAC')?'flac':''].filter(Boolean)
  return {
    name,artist,album,key:(name+'|'+artist).toLowerCase(),picUrl,
    durationMs: Number.isFinite(seconds) && seconds>0 ? Math.round(seconds*1000) : undefined,
    origins:[{providerId:'catalog:kw',platform:'kw',songId:id,extra:{albumId:string(data.ALBUMID),offered}}]
  }
}

/** 仅查询公开曲目元数据，绝不把其他平台的编号当作酷我 RID。 */
export async function searchKuwo(query:string,page:number,signal?:AbortSignal) {
  const params=new URLSearchParams({ft:'music',all:query.trim().slice(0,160),pn:String(page-1),rn:'25',
    rformat:'json',encoding:'utf8',pcjson:'1'})
  const res=await fetch('https://search.kuwo.cn/r.s?'+params, {
    signal:networkSignal(AbortSignal.any([AbortSignal.timeout(3900),...(signal?[signal]:[])])),
    redirect:'error',headers:{Accept:'application/json','User-Agent':'LISN metadata-check (github.com/CidneyAurum/lisn)'}
  })
  if (!res.ok || Number(res.headers.get('content-length'))>2000000) throw Error('曲库检索未完成')
  const data=await res.json() as { abslist?: Record<string,unknown>[] }
  if (!Array.isArray(data.abslist)) return []
  return data.abslist.slice(0,25).map(kuwoItem).filter((s):s is Song => !!s)
}

const norm=(s?:string)=>s?.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,'') ?? ''
export function sameVersion(target:Song, other:Song) {
  if (!norm(target.name) || !norm(target.artist) || target.artist==='未知歌手') return false
  if (norm(other.name)!==norm(target.name) || norm(other.artist)!==norm(target.artist)) return false
  const album=norm(target.album)
  if (album && norm(other.album) && album!==norm(other.album)) return false
  if ((target.durationMs ?? 0)>0 && (other.durationMs ?? 0)>0)
    return Math.abs(other.durationMs! - target.durationMs!)<=3500
  return !!album && norm(other.album)===album
}
/** 只有无冲突的时长才能用于拦截片段。不同平台将秒数取整允许小幅误差。 */
export function consistentDuration(values:(number|undefined)[]) {
  const times=values.filter((v):v is number=>Number.isFinite(v) && v!>0 && v!<86_400_000)
  if(!times.length || Math.max(...times)-Math.min(...times)>3500)return
  return Math.round(Math.min(...times))
}

/** 旧收藏常只有曲名、歌手、专辑和原始编号。相同平台存在其他版本时不得猜测。 */
export function matchingDuration(target:Song,rows:Song[]) {
  if(!norm(target.album) || !norm(target.artist) || !norm(target.name))return
  const matches=rows.filter(t=>sameVersion(target,t) && t.origins.length>0)
  const native=new Set(target.origins.map(o=>o.platform+':'+platformId(o)))
  const exact=matches.filter(t=>t.origins.some(o=>native.has(o.platform+':'+platformId(o))))
  const accepted=exact.length?exact:matches.filter(t=>t.origins.every(o=>!target.origins.some(old=>old.platform===o.platform)))
  if(new Set(accepted.flatMap(t=>t.origins.map(o=>o.platform+':'+platformId(o)))).size!==1)return
  return consistentDuration(accepted.map(t=>t.durationMs))
}

export function exactVersion(target:Song, others:Song[], platform:string): SongOrigin | undefined {
  if(!norm(target.name) || !norm(target.artist) || target.artist==='未知歌手' || target.key.startsWith('local:'))return
  const matches = new Map<string,SongOrigin>()
  for (const other of others) {
    if (!sameVersion(target,other)) continue
    for (const o of other.origins) if (o.platform===platform && !!o.songId) matches.set(o.songId,o)
  }
  return matches.size===1 ? matches.values().next().value : undefined
}
