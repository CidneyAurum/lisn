import { AUDIUS,DISK,NAV,CatalogError,nativeCollection } from '../../../shared/collections'
import type { Libraries } from '../collections'
import { routeKey,type VersionChoice } from '../../../shared/playback'
import { NETEASE_ID } from '../../../shared/netease'
import { AccountError, type NeteaseAccount } from '../neteaseAccount'
import { platformId } from '../../../shared/trackIdentity'
import { failureScope, XINGLAN } from '../../../shared/playback'
import { searchKuwo, exactVersion, sameVersion, matchingDuration, consistentDuration } from './catalog'
import { resourceId } from './playbackResolver'
import { interruptible, plan, resolveDeadline, runPlan, type ResolveOptions, type Resolution } from './playbackResolver'
import type { PlaybackReport } from '../../../shared/playback'
import { SourceProvider, Song, SongOrigin, withTimeout } from './spi'
import { HttpGenericProvider, HttpSourceConfig } from './http-generic'
import { LxSourceManager } from './lx-runner/manager'
import { MusicFreeManager } from './musicfree/manager'
import { RequestCache } from './requestCache'
import { lyricHasTimeline, parseSynced } from '../../../shared/lrc'

export class ResolveError extends Error {
  constructor(msg: string, public code: 'all-failed' | 'manual-blocked' = 'all-failed') { super(msg) }
}

export type ResolveResult = Resolution

export interface SearchPage {
  songs: Song[]
  hasMore: boolean
  page: number
}

export const QUALITY_CHAIN: Record<string, string[]> = {
  flac: ['flac', '320k', '128k'],
  '320k': ['320k', '128k'],
  '128k': ['128k', '320k']
}

/** 强归一化:去空白/标点、全角转半角、统一大小写,使不同源的同一首歌合并为一条 */
function normText(s: string): string {
  let out = ''
  for (const ch of String(s ?? '')) {
    const code = ch.codePointAt(0)!
    // 全角 ASCII → 半角
    const c = code >= 0xff01 && code <= 0xff5e ? String.fromCodePoint(code - 0xfee0) : ch
    if (/[\s()（）\[\]【】{}·・\-—–_,.、!！?？'"“”‘’:：;；/\|&+*#~^$@%]/.test(c)) continue
    out += c.toLowerCase()
  }
  return out
}

function normalizeKey(name: string, artist: string): string {
  // 歌手只取第一位(跨源常出现 "A/B" vs "A" 的差异)
  const firstArtist = String(artist ?? '').split(/[/、,&]|feat\.?/i)[0]
  return normText(name) + '|' + normText(firstArtist).slice(0, 8)
}

function mergeSongs(target: Map<string, Song>, list: Song[]): number {
  let added = 0
  // 兼容历史歌单的显示键。短键相同绝不能直接当作同一录音。
  const buckets = new Map<string, Song[]>()
  for (const s of list) {
    if (!s?.name) continue
    const key = normalizeKey(s.name,s.artist)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(s)
  }
  const identity = (o: SongOrigin) => o.platform + ':' + (platformId(o) || o.songId)
  for (const raw of list) {
    const origins = raw.origins.filter(o => o.platform !== 'mg')
    if (!origins.length && raw.origins.length) continue
    const s = origins.length === raw.origins.length ? raw : { ...raw, origins }
    if (!s?.name) continue
    const prefix = normalizeKey(s.name, s.artist)
    const rowKeys = new Set(origins.map(identity))
    const sharedId = (other:Song)=>other.origins.some(o=>rowKeys.has(identity(o)) && !!platformId(o))
    const unique = (x:Song, platform:string) => {
      const matches = buckets.get(prefix)!.filter(other=>sameVersion(x,other))
      return new Set(matches.flatMap(other=>other.origins.filter(o=>o.platform===platform).map(identity))).size===1
    }
    const candidates = [...target.values()].filter(x=>x.key===prefix || x.key.startsWith(prefix+'|'))
    const found = candidates.find(sharedId) ?? candidates.find(x=>sameVersion(x,s) &&
      origins.every(o=>unique(x,o.platform)) && x.origins.every(o=>unique(s,o.platform)))
    let key = prefix
    if (!found && target.has(key)) {
      const tag = origins[0] ? identity(origins[0]) : String(target.size)
      key = prefix+'|'+tag
      if (target.has(key)) key += '|'+target.size
    }
    if (found) {
      for (const o of s.origins) {
        if (!found.origins.some(x => x.providerId === o.providerId && x.platform === o.platform && x.songId === o.songId)) found.origins.push(o)
      }
      if (!found.album && s.album) found.album = s.album
      if (!found.durationMs && s.durationMs) found.durationMs = s.durationMs
      if (!found.picUrl && s.picUrl) found.picUrl = s.picUrl
    } else {
      target.set(key, { ...s, key, origins: [...s.origins] })
      added++
    }
  }
  return added
}

export class SourceRegistry {
  providers: SourceProvider[] = []
  mode: 'auto' | 'manual' = 'auto'
  private picCache = new RequestCache<string | undefined>()
  private lyricCache = new RequestCache<string | undefined>()

  // 脚本缓存只认识地址，不知道该地址是否被播放器判为提醒。只存摘要和到期时间。
  private readonly invalidMedia = new Map<string,number>()
  private readonly recentShort = new Map<string,number>()
  private readonly versionMatches = new RequestCache<SongOrigin | undefined>(180000, 30000, 140)

  constructor(public lx: LxSourceManager, public mf?: MusicFreeManager, private account?:NeteaseAccount,readonly collections?:Libraries) {}

  rebuild(httpTemplates: HttpSourceConfig[] = []): void {
    const list: SourceProvider[] = []
    if(this.collections){
      list.push(this.collections.disk)
      if(this.collections.nav.state().connected)list.push(this.collections.nav.provider)
      if(this.collections.publicEnabled())list.push(this.collections.publicAudio.provider)
    }
    if (this.account?.state().connected) list.push(this.account.provider)
    for (const entry of this.lx.entries) {
      if (!entry.enabled) continue
      const p = this.lx.providerFor(entry)
      if (p) list.push(p)
    }
    for (const entry of this.mf?.entries ?? []) {
      if (!entry.enabled) continue
      const p = this.mf?.providerFor(entry)
      if (p) list.push(p)
    }
    for (const t of httpTemplates) {
      const platforms = t.platforms.filter(p => p !== 'mg')
      if (t.enabled !== false && platforms.length) list.push(new HttpGenericProvider({ ...t, platforms }))
    }
    const order = this.lx.resolveOrder ?? []
    list.sort((a, b) => {
      const ia = order.indexOf(a.id); const ib = order.indexOf(b.id)
      return (ia === -1 ? 9999 : ia) - (ib === -1 ? 9999 : ib)
    })
    for (const p of list) {
      const previous = this.providers.find(old => old.id === p.id)
      if (previous) p.health = previous.health
    }
    this.providers = list
    this.picCache.clear()
    this.lyricCache.clear()
    this.versionMatches.clear()
    this.durations.clear()
    this.metadataRows.clear()
  }

  snapshot() {
    return this.providers.map(p => ({ id: p.id, name: p.name, kind: p.kind, caps: p.caps, health: p.health }))
  }

  /**
   * 聚合分页搜索：
   * - GD（wy/kw）：count=75 × pages=N
   * - MusicFree 插件（kw/kg/tx/wy...）：各平台官方接口原生翻页
   * 每次只合并本页，由调用方累计分页，推荐搜索不会污染搜索页。
   */
  async search(keyword: string, page = 1): Promise<SearchPage> {
    // 私人曲库的读写必须在专属入口进行，公开聚合不把查询发送到个人服务器。
    const searchers = this.providers.filter(p => p.id!==NAV && p.id!==NETEASE_ID && p.search && p.health.status !== 'disabled')
    const jobs = searchers.map(p => withTimeout(p.search!(keyword, page), 8000).catch(() => [] as Song[]))
    if (this.providers.some(p => p.id === 'lx:pack-xinglan'))
      jobs.push(searchKuwo(keyword,page).catch(()=>[]))
    const lists = await Promise.all(jobs)
    const mergedSongs = new Map<string, Song>()
    mergeSongs(mergedSongs, lists.flat())
    const songs = [...mergedSongs.values()]
    const totalThisPage = lists.reduce((n, l) => n + l.length, 0)
    // hasMore：本页任一源还有数据（GD 75/页满页视为还有；插件 isEnd 信息在 provider 内部已消化——返回条数>0 即可能还有）
    const hasMore = totalThisPage >= 20
    return { songs, hasMore, page }
  }

  reportPlayback(report: PlaybackReport): void {
    if(report.providerId===XINGLAN && ['kw','kg','wy','tx'].includes(report.platform)) {
      if(report.status==='playing')this.recentShort.delete(report.platform)
      else if(report.kind==='notice')this.recentShort.set(report.platform,Date.now()+5*60_000)
    }
    if (report.status==='failed' && report.kind==='notice' && report.providerId===XINGLAN &&
        report.resourceId && /^[A-Za-z0-9_-]{43}$/.test(report.resourceId)) {
      if (this.invalidMedia.size>=128) this.invalidMedia.delete(this.invalidMedia.keys().next().value!)
      this.invalidMedia.set(report.resourceId, Date.now()+20*60000)
    }
    const health = this.providers.find(p => p.id === report.providerId)?.health
    if (!health) return
    if (report.status === 'playing') {
      health.lastPlaybackOk = Date.now()
      health.playbackOk = (health.playbackOk ?? 0) + 1
    } else {
      health.lastPlaybackFailure = Date.now()
      health.lastPlaybackFailureKind = report.kind
      health.playbackFailures = (health.playbackFailures ?? 0) + 1
    }
  }

  /** 对已保存的公开曲目补时长，不改收藏和曲目标识，也不查用户的私人曲目。 */
  private readonly durations = new RequestCache<number | undefined>(30*60_000,30_000,256)
  private readonly metadataRows = new RequestCache<Song[]>(180_000,30_000,140)
  private catalogRows(song:Song,p:SourceProvider) {
    const key=JSON.stringify([p.id,song.name,song.artist,song.album])
    return this.metadataRows.get(key,()=>withTimeout(p.search!(song.name.trim()+' '+song.artist.trim(),1),3800))
  }
  /** 客户端入口只在本人点击后查找。无唯一版本时不猜编号，私人曲库不参与公开检索。 */
  async cloudMusicId(song:Song):Promise<string|undefined>{
    if(!song || !Array.isArray(song.origins) || song.key?.startsWith('local:') || nativeCollection(song))return
    const direct=song.origins.find(o=>o.platform==='wy')
    if(direct) {
      const id=platformId(direct)
      return /^[1-9]\d{0,18}$/.test(id)?id:undefined
    }
    if(!song.name || !song.artist || !song.origins.length || (!song.album && !song.durationMs) ||
       song.origins.some(o=>o.providerId===NETEASE_ID || !['kw','tx','kg'].includes(o.platform)))return
    const p=this.providers.find(p=>p.id==='mf:sub-wy'&&p.caps.metadataOnly&&p.search&&p.health.status!=='disabled')
    if(!p)return
    const origin=exactVersion(song,await this.catalogRows(song,p),'wy')
    if(!origin)return
    const id=platformId(origin)
    return /^[1-9]\d{0,18}$/.test(id)?id:undefined
  }

  private async fillMissingDuration(song:Song, opts:ResolveOptions, deadline:number):Promise<number|undefined>{
    if(song.durationMs && song.durationMs>0 && Number.isFinite(song.durationMs))return song.durationMs
    if(!song.origins.length || !song.name || !song.artist || song.artist==='未知歌手' ||
      song.key.startsWith('local:') || song.origins.some(o=>o.providerId===NETEASE_ID || !['kw','tx','wy','kg'].includes(o.platform))) return
    const fromTags=consistentDuration(song.origins.map(o=>{
      const raw=o.extra?.mfItem as Record<string,unknown>|undefined
      return Number(raw?.duration)*1000
    }))
    if(fromTags)return fromTags
    if(!song.album || opts.standby ||
        (opts.pinnedProviderId && opts.pinnedProviderId!==XINGLAN) ||
        !this.providers.some(p=>p.id===XINGLAN && p.health.status!=='disabled')) return
    const lookups=this.providers.filter(p=>p.health.status!=='disabled' && p.caps.metadataOnly && !!p.search &&
      ['mf:sub-wy','mf:sub-tx'].includes(p.id))
    if(!lookups.length)return
    const limit=Math.min(1750,deadline-Date.now()-1800)
    if(limit<=0)return
    const signal=AbortSignal.any([AbortSignal.timeout(limit),...opts.signal?[opts.signal]:[]])
    const ready:number[]=[]
    const pending=this.durations.get(this.metadataKey(song),async()=>{
      await Promise.all(lookups.map(async p=>{
        try {
          const ms=matchingDuration(song,await this.catalogRows(song,p))
          if(ms)ready.push(ms)
        }catch{/* 未完成的目录不能拖住其他已确认的版本。 */}
      }))
      return consistentDuration(ready)
    })
    return interruptible(signal,()=>pending).catch(()=>consistentDuration(ready))
  }

  /** Build a list of distinct recordings, never a list of untested playback URLs. */
  private catalogEligible(song:Song){
    return !song.key.startsWith('local:') && !!song.name && !!song.artist && song.artist!=='未知歌手' &&
      song.origins.length>0 && song.origins.every(o=>o.providerId!==NETEASE_ID && ['kw','tx','wy','kg'].includes(o.platform))
  }

  private async publicVersion(song:Song,p:SourceProvider,platform:string) {
    if(!this.catalogEligible(song) || !p.search || !p.caps.metadataOnly || p.health.status==='disabled' ||
      p.id!=='mf:sub-'+platform || !['wy','tx'].includes(platform) || (!song.durationMs && !song.album))return
    const rows=await this.catalogRows(song,p)
    const origin=exactVersion(song,rows,platform)
    if(!origin || origin.providerId!==p.id)return
    const ids=song.origins.filter(o=>o.platform===platform).map(platformId).filter(Boolean)
    if(ids.length && !ids.includes(platformId(origin)))return
    const row=rows.find(hit=>hit.origins.includes(origin))
    if(!row?.durationMs || row.durationMs<=0 || !Number.isFinite(row.durationMs))return
    return {origin,ms:row.durationMs}
  }

  async choices(song:Song):Promise<VersionChoice[]> {
    const out:VersionChoice[]=[]
    if(!song || !Array.isArray(song.origins) || song.key.startsWith('local:'))return out
    const providers=this.providers.filter(p=>p.health.status!=='disabled')
    const cloud=song.origins.some(o=>o.providerId===NETEASE_ID)
    const native=nativeCollection(song)
    const active=(id:string)=>providers.find(p=>p.id===id)
    const add=(id:string,platform:string,kind:VersionChoice['kind'],matched:boolean)=>{
      const entry=active(id)
      if(!entry || out.some(v=>v.providerId===id&&v.platform===platform))return
      const recentProblem=id===XINGLAN?(this.recentShort.get(platform)??0)>Date.now():
        (entry.health.lastPlaybackFailure??0)>(entry.health.lastPlaybackOk??0)
      out.push({providerId:id,platform,name:entry.name,kind,matched,recentProblem})
    }
    if(this.collections && await interruptible(AbortSignal.timeout(700),()=>this.collections!.local.match(song)).catch(()=>undefined))
      add(DISK,'disk','library',true)
    if(cloud){add(NETEASE_ID,'wy','account',false);return out}
    if(native?.providerId===NAV){add(NAV,'nav','library',false);return out}
    if(native?.providerId===AUDIUS)add(AUDIUS,'audius','library',false)
    if(!this.catalogEligible(song))return out
    const platforms=new Set(song.origins.filter(o=>!!platformId(o)).map(o=>o.platform))
    const versions=await Promise.all(['wy','tx'].map(async platform=>{
      const p=active('mf:sub-'+platform)
      if(!p)return
      const match=await this.publicVersion(song,p,platform).catch(()=>undefined)
      return match && {p,platform}
    }))
    if(platforms.has('wy')||versions.some(v=>v?.platform==='wy'))add(NETEASE_ID,'wy','account',!platforms.has('wy'))
    for(const platform of platforms){
      for(const p of providers)if(!p.caps.metadataOnly && !['catalog','account','musicfree-plugin'].includes(p.kind) &&
        p.caps.platforms.includes(platform as any))add(p.id,platform,'extension',false)
    }
    for(const v of versions){
      if(!v)continue
      const {platform,p}=v
      if(active(XINGLAN)?.caps.platforms.includes(platform as any))add(XINGLAN,platform,'extension',!platforms.has(platform))
      if(this.mf && !(platform==='wy' && this.account?.state().connected))add(p.id,platform,'musicfree',true)
    }
    return out
  }

  /** Explicit, public-only MusicFree request. Credentials, private items and downloads stay out. */
  private async tryPlugin(song:Song,quality:string,opts:ResolveOptions,deadline:number):Promise<Resolution>{
    const key=opts.choice!
    const p=this.providers.find(v=>v.id===key.providerId)
    const refuse=()=>new ResolveError('未获得已授权的完整音频')
    if(!p || !this.mf || opts.download || opts.standby || opts.pinnedProviderId!==p.id ||
      opts.excludeProviders?.includes(p.id) || opts.exclude?.length || opts.resources?.length ||
      !this.catalogEligible(song) || (key.platform==='wy'&&this.account?.state().connected))throw refuse()
    const signal=AbortSignal.any([AbortSignal.timeout(Math.max(1,Math.min(6500,deadline-Date.now()))),...opts.signal?[opts.signal]:[]])
    try{
      const match=await interruptible(signal,()=>this.publicVersion(song,p,key.platform))
      if(!match)throw refuse()
      const url=await interruptible(signal,()=>this.mf!.tryPublicTrack(match.origin,quality))
      if(!url || this.invalidMedia.has(resourceId(url)))throw refuse()
      return {url,providerId:p.id,platform:key.platform,resourceId:resourceId(url),quality,expectedMs:match.ms}
    }catch{opts.signal?.throwIfAborted();throw refuse()}
  }

  async resolveUrl(song: Song, quality: string, opts: ResolveOptions = {}): Promise<ResolveResult> {
    const deadline=resolveDeadline(opts)
    opts.signal?.throwIfAborted()
    if(opts.choice){
      if(!opts.pinnedProviderId || opts.choice.providerId!==opts.pinnedProviderId || opts.choice.platform==='mg' ||
         opts.download || opts.standby)throw new ResolveError('该来源不可用')
      if(opts.choice.providerId.startsWith('mf:sub-'))return this.tryPlugin(song,quality,opts,deadline)
    }
    let expectedMs=await this.fillMissingDuration(song,opts,deadline)
    opts.signal?.throwIfAborted()
    const enriched=expectedMs && song.durationMs!==expectedMs?{...song,durationMs:expectedMs}:song
    const result=await this.resolveCandidate(enriched,quality,opts,deadline)
    // 目录首轮超时后可能在地址解析期间完成。复用相同缓存和进行中的查询，
    // 不重复请求，不延长整次点歌的截止时间，留出首包与解码预算。
    if(!expectedMs && result.providerId===XINGLAN && !opts.standby)
      expectedMs=await this.fillMissingDuration(song,opts,deadline)
    opts.signal?.throwIfAborted()
    return expectedMs && expectedMs!==song.durationMs ? {...result,expectedMs} : result
  }

  private async resolveCandidate(song:Song, quality:string, opts:ResolveOptions, deadline:number):Promise<ResolveResult> {
    for(const [hash,expiry] of this.invalidMedia) if(expiry<=Date.now())this.invalidMedia.delete(hash)
    if(this.invalidMedia.size)opts={...opts,resources:[...opts.resources??[],...this.invalidMedia.keys()]}
    const chain = QUALITY_CHAIN[quality] ?? ['320k', '128k']
    const cloudSong=song.origins.some(o=>o.providerId===NETEASE_ID)
    const native=nativeCollection(song)
    const privateServer=native?.providerId===NAV
    const publicAudio=song.origins.find(o=>o.providerId===AUDIUS && o.platform==='audius')
    const onlyPublic=!!publicAudio&&song.origins.every(o=>o.providerId===AUDIUS)
    const libs=this.collections
    const pin=opts.pinnedProviderId
    const reliable=opts.preferReliable!==false
    const eligible=(id:string)=>!opts.excludeProviders?.includes(id) && (!pin||id===pin)
    const candidate=(r:Resolution)=>!opts.exclude?.includes(routeKey(r)) && !opts.resources?.includes(r.resourceId)
    const left=(ms:number)=>AbortSignal.any([AbortSignal.timeout(Math.max(1,Math.min(ms,deadline-Date.now()))),...opts.signal?[opts.signal]:[]])
    if(opts.download && (privateServer||onlyPublic||pin===NAV||pin===AUDIUS||pin===DISK))throw new CatalogError('streamOnly')
    // The disk index contains only explicit native-dialog selections and the download folder.
    if(libs && !opts.download && !opts.standby && eligible(DISK) && (pin===DISK || reliable&&libs.preferLocal()) &&
        song.name && song.artist && (song.durationMs || song.album)){
      const found=await interruptible(left(450),()=>libs.local.match(song)).catch(()=>undefined)
      opts.signal?.throwIfAborted()
      if(found){
        const r:Resolution={url:'',localFile:found.filePath,providerId:DISK,platform:'disk',quality:found.format||'original',
          resourceId:resourceId('file:'+found.filePath),crossPlatform:true,note:'已匹配本机同版录音',hasAlternative:!pin}
        if(candidate(r))return r
      }
    }
    if(pin===DISK)throw new CatalogError('ambiguous')
    if(privateServer && pin && pin!==NAV)throw new ResolveError('请先切回自动选择，再播放私人曲库','manual-blocked')
    if(privateServer && !eligible(NAV))throw new CatalogError('unavailable')
    const remote=libs?.nav.state()
    const matchNav=remote?.connected && remote.match && !cloudSong && !onlyPublic &&
      song.origins.some(o=>['kw','wy','tx','kg'].includes(o.platform)) && song.name && song.artist &&
      song.artist!=='未知歌手' && !!(song.durationMs || song.album)
    const tryServer=async(strict:boolean)=>{
      if(!remote?.connected || !libs)throw new CatalogError('disconnected')
      if(cloudSong && !privateServer && !remote.matchAccount)throw new CatalogError('notAllowed')
      try {
        const deadlineSignal=left(strict?5800:2300)
        const origin=privateServer?native:exactVersion(song,(await libs.nav.search(song.name+' '+song.artist,1,deadlineSignal)).songs,'nav')
        if(origin){
          const media=await libs.nav.stream(origin,deadlineSignal)
          const r:Resolution={...media,providerId:NAV,platform:'nav',resourceId:resourceId('nav:'+origin.songId+':'+origin.extra?.server),
            crossPlatform:!privateServer,note:privateServer?'私人曲库':'私人曲库同版录音',hasAlternative:!privateServer&&!pin}
          if(candidate(r))return r
        }
        if(strict)throw new CatalogError('ambiguous')
      }catch(e){
        opts.signal?.throwIfAborted()
        if(strict)throw e
      }
    }
    if(libs && !opts.download && eligible(NAV) && (privateServer || pin===NAV || reliable&&matchNav)){
      const result=await tryServer(privateServer||pin===NAV)
      if(result)return result
    }
    if(privateServer||pin===NAV)throw new CatalogError('disconnected')
    if(pin===AUDIUS && !publicAudio)throw new CatalogError('ambiguous')
    if(libs && publicAudio && !cloudSong && !opts.download && eligible(AUDIUS)){
      try{
        const url=await libs.publicAudio.stream(publicAudio,left(onlyPublic?5500:2600))
        const r={url,providerId:AUDIUS,platform:'audius',quality:'mp3',resourceId:resourceId(url),hasAlternative:!onlyPublic&&!pin}
        if(candidate(r))return r
        if(onlyPublic || pin===AUDIUS)throw new CatalogError('audiusOffline')
      }catch(e){
        opts.signal?.throwIfAborted()
        if(onlyPublic||pin===AUDIUS)throw e
      }
    }
    if(onlyPublic && pin && pin!==AUDIUS)throw new ResolveError('请先切回自动选择，再播放 Audius','manual-blocked')
    if(onlyPublic)throw new CatalogError('audiusOffline')
    if(cloudSong && pin && pin!==NETEASE_ID)
      throw new ResolveError('请先切回自动选择，用网易云账号操作云端曲目','manual-blocked')
    if ((cloudSong || pin===NETEASE_ID) && !this.account?.state().connected)
      throw new AccountError('login')
    const account=this.account
    let accountFailure:AccountError|undefined
    const automatic=!pin && !opts.download && reliable
    const canMatchAccount=!!(remote?.connected && remote.matchAccount===true && eligible(NAV) && !!libs &&
      song.name && song.artist && song.artist!=='未知歌手' && (song.durationMs || song.album))
    // 预备、失败恢复和曾经被拒绝的候选均不能再次抢占本轮选择。
    const skipAccount=opts.standby || !eligible(NETEASE_ID) || opts.exclude?.some(key=>
      ['128k','320k','flac'].some(q=>key===routeKey({providerId:NETEASE_ID,platform:'wy',quality:q})))
    if(account?.state().connected && !skipAccount) {
      const direct=song.origins.find(o=>o.platform==='wy')
      const target=direct ?? ((pin===NETEASE_ID || opts.download) ?
        await account.identify(song,left(4200)) : !cloudSong && reliable && !publicAudio ?
          await account.identify(song,left(2300)).catch(()=>undefined) : undefined)
      opts.signal?.throwIfAborted()
      if(target){
        const mayFallBack=automatic && (!cloudSong || canMatchAccount)
        try {
          const signal=left(mayFallBack?4200:8000)
          const media=await interruptible(signal,()=>account.media(target,quality,opts.download?'download':'play',signal))
          const r:Resolution={providerId:NETEASE_ID,platform:'wy',quality:media.quality,resourceId:resourceId(media.url),
            url:media.url,hasAlternative:mayFallBack}
          if(candidate(r))return r
          accountFailure=new AccountError('invalid')
        }catch(e){
          opts.signal?.throwIfAborted()
          const error=e instanceof AccountError?e:
            (e instanceof Error && ['TimeoutError','AbortError'].includes(e.name))?new AccountError('offline'):undefined
          if(!error)throw e
          const transient=['offline','busy','rejected'].includes(error.reason)
          opts.onAccountIssue?.(error.reason,error.serviceCode,mayFallBack&&transient)
          // 只处理服务临时不可用。试听、权限、身份和下载错误原样结束。
          if(!mayFallBack || !transient)throw error
          accountFailure=error
        }
      }else if(cloudSong || pin===NETEASE_ID) throw new AccountError('mismatch')
    }
    if(cloudSong){
      // 账号曲目始终禁止送到社区脚本。仅可使用单独授权的私人服务器匹配。
      if(automatic && canMatchAccount){
        const r=await tryServer(false)
        if(r)return r
      }
      throw accountFailure ?? new AccountError(skipAccount?'noAlternate':'invalid')
    }
    if(accountFailure && !automatic)throw accountFailure
    // 公开聚合条目仍然有独立的其它平台编号。网易云拒绝时不再尝试其同平台线路。
    if(accountFailure || opts.excludeProviders?.includes(NETEASE_ID)){
      opts={...opts,skipPlatform:'wy'}
    }
    const available=this.providers.filter(p=>p.id!==NETEASE_ID && p.kind!=='catalog')
    const groups=plan(available, song, chain, opts)
    const star=available.find(p=>p.id===XINGLAN && p.health.status!=='disabled')
    // 旧歌单可能只有一个平台。只查询用户已启用的检索插件和星澜随附的酷我目录。
    // 先给原平台机会，最多两个工作线程，首选成功时取消尚未完成的同曲补查。
    if (star && opts.preferReliable!==false && !song.key.startsWith('local:') &&
        song.name && song.artist && song.artist!=='未知歌手' && (song.album||song.durationMs) &&
        song.origins.some(o=>['wy','tx','kw','kg'].includes(o.platform))) {
      const key=this.metadataKey(song)
      const keyword=song.name.trim()+' '+song.artist.trim()
      const present=new Set(song.origins.map(o=>o.platform))
      const choices = []
      for(const platform of ['wy','tx','kw']) {
        if(present.has(platform))continue
        const metadata=available.find(p=>p.id==='mf:sub-'+platform && p.caps.metadataOnly &&
          p.health.status!=='disabled' && p.caps.platforms.includes(platform as any) && p.search)
        if(platform!=='kw' && !metadata)continue
        const origin={platform,songId:'',providerId:metadata?.id ?? 'catalog:kw'}
        const extra=plan([star],{...song,origins:[origin]},chain,opts)[0]
        if(!extra)continue
        const match=async (signal:AbortSignal) => this.versionMatches.get(platform+'|'+key,async()=>{
          const hits=platform==='kw'?await searchKuwo(keyword,1,signal):await this.catalogRows(song,metadata!)
          signal.throwIfAborted()
          return exactVersion(song,hits,platform)
        })
        choices.push(extra.map(item=>({...item,match})))
      }
      // 已经随歌单保存的其他平台编号优先于补查。
      groups.push(...choices)
    }
    // 短片段只影响对应的平台。在其他平台还有同版候选时先试其他线路，保留手动顺序。
    if(automatic && this.recentShort.size){
      const now=Date.now()
      const penalty=(r:{providerId:string;platform:string})=>Number(r.providerId===XINGLAN && (this.recentShort.get(r.platform)??0)>now)
      groups.sort((a,b)=>penalty(a[0].route)-penalty(b[0].route))
    }
    const candidates = new Set(groups.map(g=>failureScope(g[0].route))).size
    const result = await runPlan(groups, opts, deadline)
    if (result) {
      if (candidates > 1 && !opts.pinnedProviderId && opts.preferReliable !== false) result.hasAlternative = true
      return result
    }
    if(accountFailure)throw accountFailure
    if(opts.standby) throw new ResolveError('无备用候选')
    if (opts.pinnedProviderId) throw new ResolveError('锁定音源解析失败', 'manual-blocked')
    opts.signal?.throwIfAborted()
    // 兼容旧歌单，只匹配同名、同主唱且时长相近的版本，不能用同名翻唱顶替。
    const gd = available.find(p => p.id === 'gd' && p.health.status !== 'disabled')
    if (gd?.search && !opts.excludeProviders?.includes(gd.id) && song.artist && song.artist !== '未知歌手' && Date.now() < deadline) {
      const time = AbortSignal.timeout(Math.max(1, deadline - Date.now()))
      const signal = opts.signal ? AbortSignal.any([opts.signal, time]) : time
      const hits = await interruptible(signal, () => gd.search!(song.name.trim() + ' ' + song.artist.trim(), 1))
        .catch(() => [] as Song[])
      opts.signal?.throwIfAborted()
      const artist = (s: Song) => normText(s.artist.split(/[/、,&]|feat\.?/i)[0])
      const hit = hits.find(h => normText(h.name) === normText(song.name) && artist(h) === artist(song) &&
        (!h.durationMs || !song.durationMs || Math.abs(h.durationMs - song.durationMs) <= 4000))
      if (hit) {
        const r = await runPlan(plan([gd], hit, chain, opts), opts, deadline)
        if (r) return { ...r, crossPlatform: true, note: '同曲匹配' }
      }
    }
    throw new ResolveError(Date.now() >= deadline ? '解析超时' : '所有音源均无法解析')
  }

  async getPic(song: Song): Promise<string | undefined> {
    if (song.origins.length && song.origins.every(o => o.platform === 'mg')) return undefined
    const own=nativeCollection(song)
    if(own?.providerId===NAV && this.collections){
      return this.picCache.get(this.metadataKey(song),()=>this.collections!.nav.picture(own).catch(()=>undefined))
    }
    if (song.picUrl) return song.picUrl
    if(own?.providerId===AUDIUS)return
    if (song.origins.some(o=>o.providerId===NETEASE_ID)) return
    return this.picCache.get(this.metadataKey(song), () => this.loadPic(song))
  }

  private async loadPic(song: Song): Promise<string | undefined> {
    for (const o of song.origins) {
      if (o.platform === 'mg') continue
      for (const p of this.providers) {
        if (!p.getPic || !p.caps.platforms.includes(o.platform as any) || p.health.status === 'disabled') continue
        try {
          const url = await withTimeout(p.getPic(o, song), 4200)
          if (url) return url
        } catch { /* next */ }
      }
    }
    return undefined
  }

  async getLyric(song: Song): Promise<string | undefined> {
    return this.lyricCache.get(this.metadataKey(song), () => this.loadLyric(song))
  }

  private metadataKey(song: Song): string {
    return JSON.stringify([song.key, song.durationMs, song.album, song.origins.map(o => [o.providerId, o.platform, o.songId])])
  }

  private async loadLyric(song: Song): Promise<string | undefined> {
    if (song.key.startsWith('local:')) return
    const own=nativeCollection(song)
    if(own?.providerId===NAV)return this.collections?.nav.lyric(own).catch(()=>undefined)
    if(own?.providerId===AUDIUS && song.origins.every(o=>o.providerId===AUDIUS))return
    const origins = song.origins.filter(o => o.platform !== 'mg')
    const fromAccount = origins.some(o=>o.providerId===NETEASE_ID)
    const sources = this.providers.filter(p => p.getLyric && p.health.status !== 'disabled' &&
      (!fromAccount || p.id===NETEASE_ID))
    // 歌词取用独立于播放。只向网易云传它自己的曲目编号。
    const native=origins.find(o=>o.platform==='wy')
    if(fromAccount && !this.account?.state().connected) return
    if(native && this.account && !sources.some(p=>p.id===NETEASE_ID))sources.unshift(this.account.provider)
    const tasks: { provider: SourceProvider; origin: SongOrigin; priority: number }[] = []
    for (const p of sources) {
      const compatible = origins.filter(o => p.caps.platforms.some(platform => platform === o.platform))
      const own = compatible.find(o => o.providerId === p.id)
      if (own) tasks.push({provider:p, origin:own, priority:0})
      if (p.caps.metadataOnly) {
        if (own) continue
        // 跨平台不复用编号，只允许唯一且专辑或时长吻合的同名同歌手记录。
        if (compatible[0]) tasks.push({provider:p, origin:compatible[0], priority:1})
        else if (origins.length && (song.album || song.durationMs) && p.caps.platforms[0]) {
          tasks.push({provider:p, origin:{providerId:'lookup',platform:p.caps.platforms[0],songId:''}, priority:2})
        }
      } else {
        for (const o of compatible) if (o !== own) tasks.push({provider:p,origin:o,priority:1})
      }
    }
    if (!tasks.length) return
    tasks.sort((a,b)=>Number(b.provider.id===NETEASE_ID)-Number(a.provider.id===NETEASE_ID) || a.priority-b.priority)
    const gate = new AbortController()
    const timeout = setTimeout(() => gate.abort(), 10_000)
    let plain: string | undefined
    let accept!: (text:string)=>void
    let timer: ReturnType<typeof setTimeout> | undefined
    const fallback = new Promise<string>(resolve=>{accept=resolve})
    const worker = async (lag: number) => {
      if (lag) await new Promise<void>(resolve => setTimeout(resolve, lag))
      while (tasks.length && !gate.signal.aborted) {
        const {provider, origin} = tasks.shift()!
        try {
          const text = await interruptible(gate.signal, () => withTimeout(provider.getLyric!(origin,song), 6500))
          if (!text || !lyricHasTimeline(text) || !this.lyricMatchesSong(text, song)) continue
          // 给另一条线路很短的补译窗口，避免原文先返回时丢掉现成的译文。
          if (!native || parseSynced(text).some(l=>l.translation) || provider.id===NETEASE_ID && !tasks.length && !plain) return text
          if (!plain) {
            plain=text
            timer=setTimeout(()=>accept(text),650)
          }
        } catch { /* 下一份匹配记录 */ }
      }
      throw new Error('没有同步歌词')
    }
    const jobs=tasks.length>1 ? [worker(0),worker(280)] : [worker(0)]
    try { return await Promise.race([Promise.any(jobs).catch(()=>plain),fallback]) }
    finally { clearTimeout(timer); clearTimeout(timeout); gate.abort() }
  }

  /** 歌词质量门:歌名非现场版但歌词头部标注 现场/Live → 视为错版,换源 */
  private lyricMatchesSong(raw: string, song: Song): boolean {
    const n = song.name
    if (/现场|演唱会|live/i.test(n)) return true
    const head = raw.split('\n').slice(0, 6).join('\n')
    // 普通英文歌词里的 live 不是现场版标记。
    return !/(?:现场版|演唱会|[\[(（【]\s*live(?:\s+version)?\s*[\])）】])/i.test(head)
  }

}
