// A read-only probe of anonymous search metadata. Opt in via --live.
// The plugin cannot choose the remote inputs, and no playback API is called.
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
require('tsx/cjs')
const { MusicFreeHost } = require('../electron/main/sources/musicfree/host.ts')
const { trackId, matchSong } = require('../electron/main/sources/musicfree/subscription.ts')
const catalog = require('../shared/musicfree-subscription.json')

// 固定公开曲目名称只查文本元数据，不使用本机歌单，不发起任何音频或歌词请求。
const terms = process.argv.includes('--catalog') ?
  ['City Blue Mili','Lemon 米津玄師','十年 陈奕迅','江南 林俊杰','七里香 周杰伦','晴天 周杰伦','Hello Adele','夜空中最亮的星 逃跑计划'] :
  process.argv.includes('--matrix') ? ['左右声道测试','声道测试','正弦波','粉红噪声','白噪音','频率测试'] : ['左右声道测试']
const count = terms.length===1 ? 3 : 10
const net = globalThis.fetch
const makeRoutes = (term) => ({
  'sub-wy': ['https://music.163.com/api/cloudsearch/pc', { s:term, type:1, limit:count, offset:0 }],
  'sub-tx': ['https://u.y.qq.com/cgi-bin/musicu.fcg', null, {
    comm:{ct:'24', cv:'0'}, req:{module:'music.adaptor.SearchAdaptor', method:'do_search_v2',
      param:{query:term, search_type:0, page_num:1, num_per_page:count}}
  }]
})

async function readBounded(response, maxBytes) {
  const reader = response.body.getReader()
  const bytes = []
  let n = 0
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) return Buffer.concat(bytes).toString('utf8')
      n += value.byteLength
      if (n > maxBytes) throw Error('too-large')
      bytes.push(value)
    }
  } finally { await reader.cancel().catch(()=>{}) }
}

async function loadScript(row) {
  const cache = process.env.LISN_QA_SUB_CACHE
  let code
  if (cache) {
    const file = 'bundle-hub-' + path.basename(row.file).replace('-source.plugin.js','') + '.js.src'
    code = fs.readFileSync(path.join(cache, file), 'utf8')
  } else {
    const url = 'https://raw.githubusercontent.com/' + catalog.repo + '/' + catalog.revision + '/' + row.file
    const response = await net(url,{ redirect:'error', signal:AbortSignal.timeout(18000) })
    if (response.status !== 200) throw Error('script-unavailable')
    code = await readBounded(response, 4 * 1024 * 1024)
  }
  if (createHash('sha256').update(code).digest('hex') !== row.sha256) throw Error('digest')
  return code
}

async function inspect(row,term,songs) {
  const routes = makeRoutes(term)
  const [endpoint,query,payload] = routes[row.id]
  const result = {id:row.id, http:null, json:false, rows:0, valid:0, identified:0, matched:0, officialIds:0}
  const host = new MusicFreeHost({id:row.id,name:'metadata-check'})
  let tried = false
  globalThis.fetch = async (input,options={}) => {
    const url = new URL(String(input))
    const expected = new URL(endpoint)
    if (tried || url.hostname !== expected.hostname || url.pathname !== expected.pathname ||
        (options.method||'GET').toUpperCase() !== (payload ? 'POST' : 'GET')) throw Error('blocked')
    tried = true
    // Reconstruct the exact public search payload without proxying headers or the original query.
    if (query) expected.search = new URLSearchParams(query)
    const response = await net(expected, {method:payload?'POST':'GET',redirect:'manual',
      headers:{Accept:'application/json','User-Agent':'LISN metadata-check (github.com/CidneyAurum/lisn)',
        ...(payload?{'Content-Type':'application/json'}:{})},
      body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(12000)})
    result.http = response.status
    const mime = response.headers.get('content-type') || ''
    if (response.status!==200 || !/^(?:application\/(?:json|[a-z.+-]+\+json)|text\/(?:plain|json))(?:;|$)/i.test(mime)) {
      await response.body?.cancel()
      throw Error('non-json')
    }
    const body=await readBounded(response,800000)
    JSON.parse(body)
    result.json=true
    return new Response(body,{headers:{'Content-Type':'application/json'}})
  }
  try {
    host.load(await loadScript(row))
    const {items} = await host.searchMusic(term,1,row.platform)
    result.rows = items.length
    for (const i of items) {
      const id = trackId(i, row.platform)
      const name = i.title || i.name
      if (!id || !name) continue
      result.valid++
      if (i._src) result.identified++
      const origin = {platform:row.platform,songId:id}
      const song = {name,artist:i.artist,durationMs:Number(i.duration)*1000||null}
      if (matchSong(items,origin,song)) result.matched++
      if (songs) songs.push({...song,key:'test',origins:[origin],album:typeof i.album==='string'?i.album:''})
      const link = require('../shared/official.ts').officialTrack({key:'metadata',origins:[{...origin,extra:{mfItem:i}}]})
      if (link && link.id===id) result.officialIds++
    }
  } catch (e) {
    result.failure = ['script-unavailable','digest','too-large'].includes(e?.message) ? e.message :
      !tried ? 'no-query' : !result.http ? 'transport' : !result.json ? 'response' : 'plugin'
  } finally {
    host.dispose()
    globalThis.fetch=net
  }
  return result
}

async function main() {
  if (!process.argv.includes('--live')) throw Error('Pass --live to query the public metadata endpoints')
  const {searchKuwo,exactVersion,sameVersion}=require('../electron/main/sources/catalog.ts')
  for (const term of terms) {
    const rows={}
    for (const row of catalog.plugins) {
      if (!Object.hasOwn(makeRoutes(term),row.id)) continue
      const entries=[]
      const res = await inspect(row,term,entries)
      rows[row.id]=entries
      process.stdout.write(JSON.stringify({term,...res})+'\n')
    }
    if (terms.length===1)continue
    // 固定测试词，禁止查询真实歌单。只统计完整元数据和唯一可配对的版本。
    const kw=await searchKuwo(term,1).catch(()=>null)
    const titles=Object.values(rows).flat()
    const n=titles.filter(x=>kw && exactVersion(x,kw,'kw')).length
    const first=Object.values(rows).filter(r=>r.length && kw && exactVersion(r[0],kw,'kw')).length
    const left=Object.values(rows).map(r=>r[0]).filter(Boolean)
    const wy=rows['sub-wy']||[],tx=rows['sub-tx']||[]
    const toQQ=wy[0] && exactVersion(wy[0],tx,'tx')?1:0
    const toNetease=tx[0] && exactVersion(tx[0],wy,'wy')?1:0
    const stats={toQQ,toNetease,sameName:0,artist:0,time:0,album:0,ambiguous:0}
    const norm=x=>String(x||'').normalize('NFKC').toLowerCase().replace(/\s+/gu,'')
    for(const x of left) {
      const named=kw?.filter(y=>norm(y.name)===norm(x.name))??[]
      if(named.length)stats.sameName++
      const who=named.filter(y=>norm(y.artist)===norm(x.artist))
      if(who.length)stats.artist++
      if(who.some(y=>y.durationMs && x.durationMs && Math.abs(x.durationMs-y.durationMs)<=3500))stats.time++
      if(who.some(y=>y.album&&x.album&&norm(x.album)===norm(y.album)))stats.album++
      if(who.filter(y=>sameVersion(x,y)).length>1)stats.ambiguous++
    }
    process.stdout.write(JSON.stringify({term,id:'catalog:kw',rows:kw?.length??null,cross:n,first,...stats})+'\n')
    await new Promise(r=>setTimeout(r,500))
  }
}
main().catch(()=>{ console.error('Search probe unavailable. Pass --live to opt in.'); process.exitCode=1 })
