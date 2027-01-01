// 比对原脚本的 LX 事件、已发布 0.1.11 和当前适配层。所有请求在内存里拦截。
// 已校验脚本通过 stdin 送进 Node 权限受限的独立进程。无 Cookie、无外网、无真实曲目。
'use strict'
const { execFileSync,spawnSync }=require('node:child_process')
const { createHash }=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const {createRequire}=require('node:module')
const root=path.resolve(__dirname,'..')
const base='8808278bd1d81e81ea39fa519cea3a9ab647ada9'
const spec=require('../shared/lx-catalog.json').find(r=>r.id==='pack-xinglan')
const src=fs.readFileSync(path.join(process.env.LISN_QA_SUB_CACHE||'', 'bundle-lx-xinglan.js.src'),'utf8')
if (createHash('sha256').update(src).digest('hex')!==spec.sha256) throw Error('请用当前目录中已审核的星澜文件')
const esbuild=createRequire(require.resolve('tsx'))('esbuild')
async function build(old) {
  const input=[
    "module.exports={...require('./electron/main/sources/lx-runner/host'),",
    "...require('./electron/main/sources/lx-runner/manager'),",
    "...require('./electron/main/sources/registry'),...require('./shared/playback')}"
  ].join('')
  const {outputFiles}=await esbuild.build({stdin:{contents:input,resolveDir:root},platform:'node',
    format:'cjs',write:false,bundle:true,logLevel:'silent',plugins:old?[{name:'published',setup(b){
      b.onLoad({filter:/\.(ts|json)$/},a=>{
        const f=path.relative(root,a.path).replaceAll('\\','/')
        if(!/^(?:electron|shared|src)\//.test(f))throw Error('outside LISN')
        return {contents:execFileSync('git',['show',base+':'+f],{cwd:root,encoding:'utf8'}),loader:f.endsWith('ts')?'ts':'json'}
      })
    }}]:[]})
  return "(function(module){"+outputFiles[0].text+"\nreturn module.exports})({exports:{}})"
}

async function compare(old,now,script){
  const assert=require('node:assert/strict')
  const vm=require('node:vm')
  const crypto=require('node:crypto')
  const {setTimeout:wait}=require('node:timers/promises')
  const sink='http://127.0.0.1:19876/test.flac'
  const star='lx:pack-xinglan'
  const primary='001SampleABCD7'
  const expected={kw:'998700341',tx:primary,wy:'9987003456',kg:'AB'.repeat(16)}
  const observed={kw:{songId:'MUSIC_'+expected.kw},
    tx:{songId:'912345678',extra:{mfItem:{id:'912345678',songmid:primary,strMediaMid:'001TESTMEDIA34'}}},
    wy:{songId:'netease_'+expected.wy,extra:{mfItem:{id:'netease_'+expected.wy,_src:{netease:{id:expected.wy}}}}},
    kg:{songId:'CD'.repeat(16),hash:'CD'.repeat(16),
      extra:{mfItem:{SQFileHash:expected.kg,HQFileHash:'EF'.repeat(16),FileHash:'CD'.repeat(16)}}}}
  const song=(key)=>({name:'LISN-QA',artist:'Signal',album:'Samples',durationMs:40000,key,origins:
    [{providerId:'test',platform:key,...observed[key]}]})
  const ok={code:200,status:200,success:true,url:sink,data:{url:sink,title:'LISN-QA',name:'LISN-QA',artist:'Signal',singer:'Signal'}}
  const no={code:404,status:404,data:null}
  const catalog={MUSICRID:'MUSIC_'+expected.kw,SONGNAME:'LISN-QA',ARTIST:'Signal',DURATION:40,ALBUM:'Samples'}
  let mode='ok', wanted='',requests=0,lookups=0,kw=0
  const answer=(addr,opts)=>{
    const u=new URL(addr)
    if(u.hostname==='search.kuwo.cn'){
      lookups++
      return {abslist:mode==='conflict'?[catalog,{...catalog,MUSICRID:'MUSIC_99110023'}] : [catalog]}
    }
    requests++
    let content=String(addr)+' '+String(typeof opts.body==='string'?opts.body:JSON.stringify(opts.body))
    try{content=decodeURIComponent(content)}catch{}
    const exact=content.includes(wanted) && !content.includes('MUSIC_'+wanted)
    if (wanted===expected.kw && exact)kw++
    return exact && mode!=='down' ? ok:no
  }
  globalThis.fetch=async(addr,opts={})=>{
    opts.signal?.throwIfAborted()
    const body=answer(addr,opts)
    if (mode==='lag' && body===no)await wait(6000,null,{signal:opts.signal})
    return new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}})
  }
  // 仅实现上游的事件调用约定，不使用 LISN 的曲目转换、缓存或路由代码。
  function direct(){
    let request
    const lx={env:'desktop',version:'2.0.0',EVENT_NAMES:{request:'request',inited:'inited'},currentScriptInfo:{name:'QA'},
      request:(url,opts,cb)=>{const body=answer(url,opts);queueMicrotask(()=>cb(null,{statusCode:200,body,headers:{}},body));return ()=>{}},
      on:(e,cb)=>{if(e==='request')request=cb}, send:()=>{},
      utils:{buffer:{from:(s,enc)=>Buffer.from(s,enc),bufToString:(b,enc)=>Buffer.from(b).toString(enc)},
      crypto:{md5:data=>crypto.createHash('md5').update(data).digest('hex'),
        aesEncrypt:(data,algorithm,key,iv)=>{const c=crypto.createCipheriv(algorithm,key,iv);return Buffer.concat([c.update(data),c.final()])}}}}
    vm.runInNewContext(script,{lx,URL,URLSearchParams,Buffer,setTimeout,clearTimeout,TextEncoder,TextDecoder},{timeout:3000,contextCodeGeneration:{strings:false,wasm:false}})
    return {run:(platform,q,mi)=>request({source:platform,action:'musicUrl',info:{musicInfo:mi,type:q}}),dispose(){}}
  }
  function bridge(code) {
    if(!code)return direct()
    const h=new code.LxScriptHost({id:'pack-xinglan',name:'QA'})
    h.run(script)
    return {run:(platform,q,mi)=>h.resolveMusicUrl(platform,q,mi),dispose:()=>h.dispose()}
  }
  const record={}
  for(const [label,code] of [['reference',null],['v0.1.11',old],['working',now]]){
    const tests=[]
    for (const platform of Object.keys(expected)){
      const h=bridge(code)
      const data=song(platform)
      for(const quality of ['flac','320k','128k']){
        wanted=platform==='kg'?({flac:expected.kg,'320k':'EF'.repeat(16),'128k':'CD'.repeat(16)})[quality]:expected[platform]
        const info=code?code.buildMusicInfo(data.origins[0],data,quality):{
          songmid:wanted,source:platform,name:data.name,singer:data.artist,
          ...(platform==='kg'?{hash:wanted}:{}),...(platform==='kw'?{rid:wanted}:{})}
        requests=0
        const result=await h.run(platform,quality,info).catch(()=>null)
        tests.push({platform,quality,passed:result===sink,calls:requests})
      }
      h.dispose()
    }
    const h=bridge(code)
    wanted=expected.kw
    mode='ok';requests=0
    const info={songmid:wanted,source:'kw',rid:wanted}
    const first=await h.run('kw','flac',info).catch(()=>null)
    mode='down';requests=0
    const next=await h.run('kw','flac',info).catch(()=>null)
    const cached=(first===sink && next===first && !requests)
    h.dispose();mode='ok'
    record[label]={passed:tests.filter(x=>x.passed).length,failed:tests.filter(x=>!x.passed).map(x=>x.platform+':'+x.quality),cached}
  }
  // 同平台无可用结果、慢请求、返回歧义。对照旧版和新版，使用同一份脚本和服务响应。
  for(const [label,code] of [['v0.1.11',old],['working',now]]){
    record[label].routes=[]
    for (const platform of ['wy','tx'])for(const scenario of ['no-result','conflict','lag']){
      mode=scenario;wanted=expected.kw;requests=0;lookups=0;kw=0
      const h=bridge(code)
      const p={id:star,kind:'lx-script',caps:{platforms:['wy','tx','kw'],qualities:['flac','320k','128k']},health:{status:'ok'},
        resolveUrl:async(o,q,s)=>h.run(o.platform,q,code.buildMusicInfo(o,s,q))}
      const reg=new code.SourceRegistry({entries:[]})
      reg.providers=[p]
      const started=Date.now()
      const value=await reg.resolveUrl(song(platform),'flac',{hedgeMs:120,perAttemptMs:1000,remainingMs:2200}).catch(()=>null)
      record[label].routes.push({platform,scenario,matched:value?.platform==='kw' && value?.url===sink,
        lookups,kw,ms:Date.now()-started})
      h.dispose()
    }
  }
  process.stdout.write(JSON.stringify(record))
  assert.equal(record.working.passed,12)
  assert.equal(record.reference.passed,12)
  assert(record.working.routes.every(x=>x.scenario==='conflict'? !x.matched && !x.kw : x.matched))
  assert(record['v0.1.11'].routes.every(x=>!x.matched))
}
;(async()=>{
 const code='const c=(async()=>{const old='+await build(true)+';const next='+await build(false)+';await ('+compare.toString()+')(old,next,'+JSON.stringify(src)+')})();c.then(()=>process.exit(0),e=>{console.error(e.name+":"+e.stack?.split("\\n")[1]);process.exit(1)})'
 const result=spawnSync(process.execPath,['--permission','-'],{input:code,encoding:'utf8',timeout:45000,env:{}})
 if(result.stdout)console.log(result.stdout)
 if(result.status!==0)throw Error('比对未通过 '+String(result.stderr).slice(0,190))
})().catch(e=>{console.error(e.message);process.exitCode=1})
