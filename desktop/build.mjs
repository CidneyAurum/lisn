import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import {buildSync} from 'esbuild'

const root=fileURLToPath(new URL('.',import.meta.url))
const req=createRequire(import.meta.url)
const version=req('./package.json').version
process.chdir(root)
const to='dist/app'
fs.mkdirSync(to+'/flac',{recursive:true})
const dest=name=>path.join(to,name)
const write=(name,body)=>fs.writeFileSync(dest(name),body)
const copy=(src,name)=>fs.copyFileSync(src,dest(name))
for(const [name,manifest] of [['MusicFreeDesktop','manifest'],['NuclearBandcamp','bandcamp']]){
 const spec=req('./upstream/'+manifest+'.json')
 for(const [file,sum] of Object.entries(spec.files)){
  const data=fs.readFileSync('upstream/'+name+'/'+file)
  if(createHash('sha256').update(data).digest('hex')!==sum)throw Error('Upstream checksum mismatch: '+file)
 }
}
const browser={bundle:true,platform:'browser',format:'iife',target:'chrome140',charset:'utf8',legalComments:'inline'}
const server={bundle:true,platform:'node',format:'cjs',target:'node22',charset:'utf8',legalComments:'inline',external:['electron']}
const core=buildSync({...browser,entryPoints:['src/engine.js'],alias:{'@common':path.resolve('upstream/MusicFreeDesktop/src/common')},
 globalName:'LisnProof',write:false}).outputFiles[0].text
write('core.js',core)
write('core.cjs',core+'\nmodule.exports=LisnProof;\n')
const input=contents=>({contents,resolveDir:root})
buildSync({...server,stdin:input("export {searchTracks} from './upstream/NuclearBandcamp/src/search';export {extractDataTralbum} from './upstream/NuclearBandcamp/src/html'"),outfile:dest('bandcamp.cjs')})
buildSync({...browser,stdin:input("export * from '../shared/lrc';export * from '../shared/lyricMotion';export * from '../shared/lyricLayout'"),
 globalName:'Timeline',outfile:dest('timeline.js')})
const result=buildSync({...server,stdin:input([
 "export {parseFile} from 'music-metadata'",
 "export {LocalLibrary,formats,siblingArt,siblingText} from '../electron/main/localLibrary'",
 "export {rescueFlac} from '../electron/main/localFlac'",
 "export {readState,writeState,replaceText} from '../electron/main/stateFiles'",
 "export {NeteaseAccount,AccountError} from '../electron/main/neteaseAccount'",
 "export {neteaseMessages} from '../shared/netease'",
 "export {parseSynced,withTranslation} from '../shared/lrc'"
].join('\n')),outfile:dest('services.cjs'),metafile:true})
const plugin=req('../tools/notices.cjs')()
plugin.generateBundle.call({emitFile:f=>write(f.fileName,f.source)},null,{entry:{type:'chunk',
 modules:Object.fromEntries(Object.keys(result.metafile.inputs).map(f=>[path.resolve(f),{}]))}})
const {code,notices}=req('../tools/netease/build.cjs').buildClient()
write('netease-api.cjs',code)
write('NETEASE-NOTICES.txt',notices)
for(const f of ['worker.cjs','flac-license.txt','ogg-license.txt','libflac.min.wasm.js','libflac.min.wasm.wasm','LICENSE']){
 const dir=f==='LICENSE'?'../node_modules/libflacjs/':f.startsWith('libflac.')?'../node_modules/libflacjs/dist/':'../tools/flac/'
 copy(dir+f,'flac/'+f)
}
for(const f of fs.readdirSync('online')){
 if(!/^[a-zA-Z0-9-]+\.(js|cjs|html|css)$/.test(f))throw Error('Unexpected build input: '+f)
 copy('online/'+f,f)
}
buildSync({...server,stdin:input("export {Converter} from 'opencc-js'"),minify:true,outfile:dest('opencc.cjs')})
copy('node_modules/opencc-js/LICENSE','OPENCC-LICENSE.txt')
copy('node_modules/opencc-js/LICENSES/Apache-2.0.txt','OPENCC-APACHE.txt')
copy('node_modules/opencc-js/THIRD_PARTY_LICENSES.md','OPENCC-THIRD-PARTY.md')
copy('node_modules/hls.js/dist/hls.light.min.js','hls.js')
copy('node_modules/hls.js/LICENSE','HLS-LICENSE.txt')
for(const file of ['NOTICE.md','LICENSE'])copy(file,file)
for(const file of ['icon.ico','icon.png'])copy('../build/'+file,file)
write('package.json',JSON.stringify({name:'lisn',productName:'LISN',version,main:'main.cjs',description:'聆 LISN · 在线音乐、本地曲库与桌面歌词',author:'LISN',license:'AGPL-3.0-only'}))
console.log('聆 LISN '+version+' 已构建')
