// A read-only probe of anonymous search metadata. Opt in via --live.
// The plugin cannot choose the remote inputs, and no playback API is called.
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
require('tsx/cjs')
const { MusicFreeHost } = require('../electron/main/sources/musicfree/host.ts')
const { trackId, matchSong } = require('../electron/main/sources/musicfree/subscription.ts')
const catalog = require('../shared/musicfree-subscription.json')

const term = '左右声道测试'
const count = 3
const net = globalThis.fetch
const routes = {
  'sub-wy': ['https://music.163.com/api/cloudsearch/pc', { s:term, type:1, limit:count, offset:0 }],
  'sub-tx': ['https://u.y.qq.com/cgi-bin/musicu.fcg', null, {
    comm:{ct:'24', cv:'0'}, req:{module:'music.adaptor.SearchAdaptor', method:'do_search_v2',
      param:{query:term, search_type:0, page_num:1, num_per_page:count}}
  }],
  'sub-kg': ['https://songsearch.kugou.com/song_search_v2', { keyword:term, page:1, pagesize:count, userid:0, platform:'WebFilter' }],
  'sub-kw': ['https://www.kuwo.cn/search/searchMusicBykeyWord', { all:term, pn:0, rn:count, ft:'music', encoding:'utf8', rformat:'json' }],
  'sub-mg': ['https://pd.musicapp.migu.cn/MIGUM2.0/v1.0/content/search_all.do', {text:term, pageNo:1, pageSize:count, searchSwitch:'111111'}],
  'extra-streetvoice': ['https://www.streetvoice.cn/api/v5/search/', {q:term, type:'song', limit:count, offset:0}],
  'extra-1ting': ['https://so.1ting.com/song/json', {q:term,page:1,size:count}],
  'extra-hwmusic': ['https://api-drcn.music.dbankcloud.cn/music-search-service/v10/service/fuzzysearch', null,
    {contentType:'1',correct:'1',limit:String(count),queryWord:term,start:'0'}],
  'extra-audius': ['https://api.audius.co/v1/tracks/search', {query:term, limit:count, offset:0, app_name:'LISN'}],
  'extra-5sing': ['https://search.5sing.kugou.com/home/json', {keyword:term,sort:1,page:1,filter:0,type:0}]
}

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

async function inspect(row) {
  const [endpoint,query,payload] = routes[row.id]
  const result = {id:row.id, http:null, json:false, rows:0, valid:0, identified:0, matched:0}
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
  for (const row of catalog.plugins) {
    if (Object.hasOwn(routes,row.id)) {
      const res = await inspect(row)
      process.stdout.write(JSON.stringify(res)+'\n')
    }
  }
}
main().catch(()=>{ console.error('Search probe unavailable. Pass --live to opt in.'); process.exitCode=1 })
