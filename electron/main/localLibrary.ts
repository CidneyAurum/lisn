import { promises as io, realpathSync, statSync, lstatSync } from 'node:fs'
import path from 'node:path'
import { readState, replaceText } from './stateFiles'
import type { LibraryFile } from '../../src/types'

export const formats = ['mp3','flac','wav','m4a','ogg','opus','aac']
const audio = (file:string)=>formats.includes(path.extname(file).toLowerCase().slice(1))
const inside = (root:string,file:string) => {
  const rel=path.relative(root,file)
  return rel!=='' && !rel.startsWith('..'+path.sep) && rel!=='..' && !path.isAbsolute(rel)
}
type Sources={folders:string[];files:string[]}
export class LocalLibrary {
  private refs:Sources
  constructor(private stateFile:string,private download:()=>string) {
    const saved=readState<Sources>(stateFile)
    const valid=(xs?:string[])=>Array.isArray(xs)?xs.filter(x=>typeof x==='string'&&path.isAbsolute(x)):[]
    this.refs={folders:valid(saved?.folders),files:valid(saved?.files)}
  }
  private save(next:Sources){
    replaceText(this.stateFile,JSON.stringify({schemaVersion:1,...next}))
    this.refs=next
  }
  // Only the native file dialog can add paths. Playlists cannot grant access.
  add(chosen:string[],directory:boolean) {
    const accepted:string[]=[]
    for(const file of chosen){
      try {
        const resolved=realpathSync.native(file)
        const st=statSync(resolved)
        if(directory? st.isDirectory() : st.isFile() && audio(resolved) && st.size>0) accepted.push(resolved)
      }catch{/* File disappeared after selection. */}
    }
    if(accepted.length) {
      const key=directory?'folders':'files'
      this.save({...this.refs,[key]:Array.from(new Set([...this.refs[key],...accepted]))})
    }
    return accepted
  }
  forget(ref:string) {
    this.save({folders:this.refs.folders.filter(x=>x!==ref),files:this.refs.files.filter(x=>x!==ref)})
  }
  resolve(candidate:string) {
    if(!path.isAbsolute(candidate)||!audio(candidate)||lstatSync(candidate).isSymbolicLink())throw Error('请重新选择音频文件')
    const actual=realpathSync.native(candidate)
    const dirs=[this.download(),...this.refs.folders]
    const permitted=this.refs.files.includes(actual)||dirs.some((root,i)=>{
      try {
        const folder=realpathSync.native(root)
        if(i && folder!==root)return false
        return i===0 ? path.dirname(actual)===folder : inside(folder,actual)
      }catch{return false}
    })
    if(!permitted || !audio(actual) || !statSync(actual).isFile())throw Error('文件未加入音乐库')
    return actual
  }
  async scan() {
    const refs=this.refs,dir=this.download()
    const files=new Map<string,LibraryFile>()
    let unavailable=0,limited=false
    const add=async(filePath:string)=>{
      if(files.has(filePath)||!audio(filePath))return
      if(files.size>=20000){limited=true;return}
      try{
        const st=await io.lstat(filePath)
        if(!st.isFile()||!st.size)return
        const ext=path.extname(filePath)
        const title=path.basename(filePath,ext)
        const sep=title.indexOf(' - ')
        const format=ext.slice(1).toLowerCase()
        files.set(filePath,{filePath,name:sep<0?title:title.slice(sep+3),artist:sep<0?'未知歌手':title.slice(0,sep),
          isFlac:format==='flac',format,size:st.size,mtime:st.mtimeMs})
      }catch{unavailable++}
    }
    const visit=async(folder:string,depth:number,recursive:boolean):Promise<void>=>{
      if(depth>20 || limited){ limited=true;return }
      try{
        const entries=await io.readdir(folder,{withFileTypes:true})
        for(const entry of entries){
          if(limited)break
          if(entry.isSymbolicLink()||entry.name.startsWith('.'))continue
          const file=path.join(folder,entry.name)
          if(entry.isFile())await add(file)
          else if(recursive && entry.isDirectory())await visit(file,depth+1,true)
        }
      }catch{if(recursive)unavailable++}
    }
    for(const file of refs.files)await add(file)
    for(const folder of refs.folders) {
      try { if(await io.realpath(folder)!==folder){unavailable++;continue} }catch{unavailable++;continue}
      await visit(folder,0,true)
    }
    await visit(dir,0,false)
    return {dir,folders:refs.folders,singles:refs.files,files:[...files.values()].sort((a,b)=>b.mtime-a.mtime),unavailable,limited}
  }
}

export async function siblingText(file:string,suffix:'.lrc'|'.zh.lrc') {
  const side=file.slice(0,-path.extname(file).length)+suffix
  try{
    const st=await io.lstat(side)
    if (!st.isFile()||st.size>2_000_000||!st.size)return
    const bytes=await io.readFile(side)
    try{return new TextDecoder(bytes[0]===255 && bytes[1]===254?'utf-16le':'utf-8',{fatal:true}).decode(bytes)}
    catch{return new TextDecoder('gb18030').decode(bytes)}
  }catch{return}
}

export async function siblingArt(file:string) {
  const dir=path.dirname(file)
  for(const base of [path.basename(file,path.extname(file)),'cover','folder']){
    for(const ext of ['jpg','png','jpeg','webp']){
      try {
        const pic=path.join(dir,base+'.'+ext)
        const st=await io.lstat(pic)
        if(!st.isFile()||st.size>4_000_000)continue
        const bytes=await io.readFile(pic)
        const mime=bytes[0]===255 && bytes[1]===216 ? 'jpeg' :
          bytes.readUInt32BE(0)===0x89504e47?'png':bytes.toString('ascii',8,12)==='WEBP'?'webp':''
        if(mime)return 'data:image/'+mime+';base64,'+bytes.toString('base64')
      }catch{/* check next sidecar */}
    }
  }
}
