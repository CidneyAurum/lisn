// Only the account operations below are built. No upstream web server, upload,
// proxy, configuration file credentials or shared anonymous token is shipped.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const spec = require('./upstream.json')
const base = path.resolve(__dirname, '../..')
const esbuild = require('node:module').createRequire(require.resolve('tsx', { paths:[base] }))('esbuild')
const cache = path.join(__dirname, 'node_modules/.cache/lisn-api', spec.revision)
const bundleDir = path.join(cache, 'selected')

function verifiedSource(file) {
  if (!/^(?:(?:module|util)\/[a-z0-9_]+\.(?:js|json)|NOTICE\.md|LICENSE)$/.test(file)) throw Error('Unexpected upstream path')
  const local = path.join(process.env.LISN_NCM_SRC || path.join(cache,'raw'), file)
  const data = fs.existsSync(local) ? fs.readFileSync(local) :
    execFileSync(process.platform === 'win32' ? 'curl.exe' : 'curl',
      ['-q','-fsS','--proto','=https','--retry','2','--max-time','35','--max-filesize','524288',
       'https://raw.githubusercontent.com/' + spec.repo + '/' + spec.revision + '/' + file], {windowsHide:true})
  if (createHash('sha256').update(data).digest('hex') !== spec.files[file]) throw Error('Upstream checksum mismatch: '+file)
  if (!fs.existsSync(local) && !process.env.LISN_NCM_SRC) {
    fs.mkdirSync(path.dirname(local), {recursive:true})
    fs.writeFileSync(local,data,{flag:'wx'})
  }
  return data.toString('utf8')
}

function replaceOnly(source,re,next) {
  const text = source.replace(re,next)
  if (text === source) throw Error('Upstream adapter needs review')
  return text
}

function buildClient() {
  if (spec.repo !== 'CidneyAurum/NeteaseCloudMusicApi-Restored' || !/^[a-f0-9]{40}$/.test(spec.revision))
    throw Error('Unexpected upstream')
  fs.mkdirSync(bundleDir,{recursive:true})
  let notices = ''
  const modules = []
  for (const file of Object.keys(spec.files)) {
    let text = verifiedSource(file)
    if (file==='LICENSE'||file==='NOTICE.md') { notices+='\n'+text;continue }
    if (file==='util/config.json') {
      const {apiDomain,domain,encrypt,encryptResponse}=JSON.parse(text).APP_CONF
      if(apiDomain!=='https://interface.music.163.com'||domain!=='https://music.163.com')throw Error('Unexpected host')
      text=JSON.stringify({APP_CONF:{apiDomain,domain,encrypt,encryptResponse}})
    }
    if (file==='util/request.js') {
      text=replaceOnly(text,/const \{ default: axios \} = require\('axios'\)/,"const { axios } = require('../transport.cjs')")
      text=replaceOnly(text,/const anonymous_token = fs\.readFileSync\([\s\S]*?\n\)/,"const anonymous_token = ''")
      text=replaceOnly(text,/const \{ PacProxyAgent \} = require\('pac-proxy-agent'\)/,"const PacProxyAgent = null")
      text=replaceOnly(text,/const tunnel = require\('tunnel'\)/,"const tunnel = null")
      text=replaceOnly(text,/if \(options.proxy\) \{[\s\S]*?\n    \/\/ console\.log\(settings\.headers\);/,"if (options.proxy) throw Error('Proxy not supported')")
      // The transport uses fetch with its own connection pool.
      text=text.replace(/^\s*(?:httpAgent|httpsAgent): createHttps?Agent\(\),?$/gm,'')
    }
    if (file==='module/login_qr_check.js') {
      text=replaceOnly(text,/catch \(error\) \{[\s\S]*?\n  \}\s*$/m,"catch (error) { return { status: 502, body: { code: 502 }, cookie: [] } }")
    }
    if(file.startsWith('module/'))modules.push(path.basename(file,'.js'))
    const output=path.join(bundleDir,file)
    fs.mkdirSync(path.dirname(output),{recursive:true})
    fs.writeFileSync(output,text)
  }
  fs.copyFileSync(path.join(__dirname,'transport.cjs'),path.join(bundleDir,'transport.cjs'))
  const entry=[
    "const { scope } = require('./transport.cjs')",
    "const request = require('./util/request')",
    "const methods = Object.create(null)",
    ...modules.map(name=>"methods."+name+"=require('./module/"+name+".js')"),
    "module.exports=(name,params,options)=>{if (!methods[name]) throw Error('Unsupported method');return scope.run(options,()=>methods[name](params,request))}",
  ].join('\n')
  const result=esbuild.buildSync({stdin:{contents:entry,resolveDir:bundleDir},bundle:true,platform:'node',target:'node20',
    format:'cjs',drop:['console'],legalComments:'inline',metafile:true,write:false})
  const used=new Set()
  for(const file of Object.keys(result.metafile.inputs)){
    let at=path.dirname(path.resolve(file))
    while(at.includes('node_modules') && !at.includes('.cache')){
      if(fs.existsSync(path.join(at,'package.json'))){
        const pkg=JSON.parse(fs.readFileSync(path.join(at,'package.json'),'utf8'))
        if(!used.has(at)){
          used.add(at)
          notices+='\n\n'+pkg.name+' '+pkg.version+' · '+String(pkg.license||'')+'\n'
          const license=fs.readdirSync(at).find(name=>/^LICEN[CS]E(\.txt|\.md)?$/i.test(name))
          if(license)notices+=fs.readFileSync(path.join(at,license),'utf8')
        }
        break
      }
      at=path.dirname(at)
    }
  }
  return { code:result.outputFiles[0].text, notices }
}
module.exports = { buildClient }
if (require.main===module) {
  const files=buildClient()
  console.log('Netease client verified',spec.revision,files.code.length)
}
