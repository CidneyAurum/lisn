import {AUDIUS,DISK,NAV} from '../../shared/collections'
import {NETEASE_ID} from '../../shared/netease'
import { useState } from 'react'
import { Cloud, ChevronRight, Folder, Loader2, Pin, Plus, Radio, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react'
import { PageHeading } from './Library'
import { useStore } from '../stores/store'
import type { Settings } from '../types'
import { OfficialButton } from '../components/OfficialAccounts'
import catalog from '../../shared/lx-catalog.json'
import subscription from '../../shared/musicfree-subscription.json'

export function Preferences({sourcesOnly=false}:{sourcesOnly?:boolean}){
  const settings=useStore(s=>s.settings)
  const snapshot=useStore(s=>s.sources)
  const [busy,changeBusy]=useState('')
  const [note,info]=useState('')
  const [custom,adding]=useState(false)
  const [name,setName]=useState('')
  const [url,setURL]=useState('')
  const s=useStore()
  const api=window.glass
  async function job(label:string,run:()=>Promise<unknown>){
    if(busy)return
    changeBusy(label);info('')
    try{
      await run()
      await s.refreshSources()
      await s.refreshSettings()
      const cur=useStore.getState().sources
      if(label==='lx'||label==='mf'){
        const active=label==='lx'?cur?.lxEntries:cur?.mfEntries
        const keys=label==='lx'?catalog:subscription.plugins
        const n=keys.filter(v=>active?.some(x=>x.id===v.id&&x.enabled&&x.loaded)).length
        info('已加载 '+n+' / '+keys.length+(n===keys.length?'。请在播放时确认曲目权限。':'，稍后可重试。'))
      }
    }catch{info('本次操作未完成，请检查网络或目录权限。')}
    finally{changeBusy('')}
  }
  const patch=(data:Partial<Settings>)=>job('保存设置',()=>api.patchSettings(data))
  if(!settings||!snapshot)return <div className="empty">正在载入设置…</div>
  const scripts=[
    ...snapshot.lxEntries.map(x=>({...x,family:'lx',key:'lx:'+x.id})),
    ...snapshot.mfEntries.map(x=>({...x,family:'mf',key:'mf:'+x.id})),
    ...snapshot.templates.map(x=>({...x,enabled:x.enabled!==false,loaded:true,canRollback:false,family:'http',key:x.id}))
  ]
  const enabled=(key:string,group:'lx'|'mf')=>scripts.some(x=>x.id===key && x.family===group && x.loaded&&x.enabled)
  const hasLX=catalog.every(x=>enabled(x.id,'lx'))
  const hasMF=subscription.plugins.every(x=>enabled(x.id,'mf'))
  const install=(group:'lx'|'mf')=>job(group,async()=>{
    for(const row of group==='lx'?catalog:subscription.plugins){
      if(!enabled(row.id,group))await (group==='lx'?api.setLxEnabled:api.setMfEnabled)(row.id,true)
    }
  })
  const pinned=s.pinnedSourceId
  const choose=async(key:string|null)=>{
    const previous=s.current
    if(await s.setPinnedSource(key)){
      const updated=useStore.getState()
      if(updated.stage==='failed' && updated.current===previous && !previous?.key.startsWith('local:'))updated.retryPlayback()
    }
  }
  if(!sourcesOnly)return <section className="page">
    <PageHeading kicker="PREFERENCES" title="设置"/>
    <div className="prefs-block">
      <div className="setting"><div><b>首选音质</b><p>在线资源按平台实际返回的音质播放</p></div>
        <div className="segments">{(['128k','320k','flac'] as const).map(v=>
          <button key={v} aria-pressed={s.quality===v} onClick={()=>s.setQuality(v)}>{v.toUpperCase()}</button>)}</div></div>
      <div className="setting"><div><b>优先使用本地文件</b><p>只有曲名、歌手和录音版本唯一吻合才优先播放本机文件</p></div>
        <button className="switch" role="switch" aria-label="优先本地文件" aria-checked={settings.preferLibrary!==false} onClick={()=>void patch({preferLibrary:settings.preferLibrary===false})}/></div>
      <div className="setting"><div><b>同曲恢复</b><p>超时或内容异常时，只查找同一版本的其他可用地址</p></div>
        <button className="switch" role="switch" aria-label="同曲恢复" aria-checked={settings.reliablePlayback!==false} onClick={()=>void patch({reliablePlayback:settings.reliablePlayback===false})}/></div>
      <div className="setting"><div><b>下载目录</b><p title={settings.downloadDir}>{settings.downloadDir}</p></div>
        <button className="mini-btn" onClick={async()=>{const dir=await api.pickFolder();if(dir){await patch({downloadDir:dir});await s.refreshLibrary()}}}><Folder size={15}/>更改位置</button></div>
      <div className="setting"><div><b>睡眠定时</b><p>{s.sleepTimerAt?'将在 '+new Date(s.sleepTimerAt).toLocaleTimeString()+' 暂停播放':'到时仅暂停播放器'}</p></div>
        <select aria-label="睡眠定时" defaultValue="" onChange={e=>{const n=+e.target.value;s.setSleepTimer(n);e.currentTarget.value='';s.showToast(n?'已启用定时':'定时已关闭')}}>
          <option value="" disabled>选择时间</option>{[15,30,45,60,90].map(n=><option value={n} key={n}>{n} 分钟</option>)}<option value="0">关闭</option>
        </select></div>
    </div>
    <button className="jump-row" onClick={()=>s.setView('lyrics')}>桌面歌词与演出 <ChevronRight size={17}/></button>
    <button className="jump-row" onClick={()=>s.setView('sources')}>音源与账号 <ChevronRight size={17}/></button>
    <p className="hint">{note||'聆 LISN · Windows '+__APP_VERSION__+'　　空格 播放 / 暂停　　← → 快进退　　Ctrl K 搜索'}</p>
  </section>
  return <section className="page">
    <PageHeading kicker="SOURCES" title="音源与账号"><button className="mini-btn" disabled={!!busy} onClick={()=>void job('刷新',s.refreshSources)}><RefreshCw size={15}/>刷新</button></PageHeading>
    <div className="service-grid">
      <div className="service-block ncm"><h3><Cloud size={19}/>网易云音乐</h3>
        <p>使用你自己的账号，歌单、云盘和串流权限分别核验。</p>
        <button className="mini-btn" onClick={()=>s.setView('netease')}>{snapshot.providers.some(p=>p.id===NETEASE_ID)?'核验账号与查看歌单':'扫码连接'}</button>
      </div>
      <div className="service-block"><h3><Radio size={19}/>Audius</h3>
        <p>官方公开目录，曲目开放完整串流时才播放。</p>
        <div><button disabled={settings.audius===false} className="mini-btn" onClick={()=>{
          useStore.setState({scope:'audius',searched:false,results:[],keyword:''});s.setView('search')
        }}>搜索曲库</button><button role="switch" aria-label="启用 Audius" aria-checked={settings.audius!==false} className="switch" onClick={()=>void job('Audius',()=>api.collections.audiusEnabled(settings.audius===false))}/></div>
      </div>
      <div className="service-block"><h3><Folder size={19}/>Navidrome</h3><p>从你的私人服务器读取歌曲和歌单，按需启用同曲匹配。</p>
        <button className="mini-btn" onClick={()=>s.setView('server')}>{snapshot.providers.some(p=>p.id===NAV)?'浏览私人曲库':'连接服务器'}</button></div>
    </div>
        <h3 className="section-title">播放选择</h3>
    <div className="prefs-block">
      <button className={'provider'+(!pinned?' selected':'')} onClick={()=>void choose(null)}>
        <Radio size={21}/><span><b>自动选择</b><small>优先同版本地文件与已授权曲库，失败时保留当前歌曲</small></span><i/></button>
      {snapshot.providers.filter(p=>!p.caps.metadataOnly && p.id!==DISK).map(p=><button key={p.id} className={'provider'+(pinned===p.id?' selected':'')} onClick={()=>void choose(p.id)}>
        <Pin size={19}/><span><b>{p.name}</b><small>{p.health.lastPlaybackOk && p.health.lastPlaybackOk>(p.health.lastPlaybackFailure??0)?'本次会话有播放记录':
          p.health.lastPlaybackFailure?'上次起播失败':'尚无播放记录'}</small></span><i/></button>)}
    </div>
    <p className="hint">点播放台的「本曲来源」可单独选版。星澜的各平台共享一个扩展。MusicFree 默认用于检索，单曲授权检查需手动确认。</p>
    <div className="official-actions"><OfficialButton target={{site:'wy'}}/><OfficialButton target={{site:'tx'}}/></div>
    <h3 className="section-title"><ShieldCheck size={17}/>扩展与检索</h3>
    <p className="hint">启用后下载固定版本、核对摘要并运行第三方脚本。检索命中不代表可以播放，仅使用你有权访问的服务。</p>
    <div className="source-intro">
      {!hasMF&&<div className="subscription-panel"><button className="mini-btn" disabled={!!busy} onClick={()=>void install('mf')}>启用网易云与 QQ 检索</button></div>}
      {!hasLX&&<div className="lx-bundle"><button className="mini-btn" disabled={!!busy} onClick={()=>void install('lx')}>启用星澜</button></div>}
      <button className="mini-btn" onClick={()=>adding(!custom)}><Plus size={15}/>添加 LX 脚本</button>
    </div>
    {custom&&<form className="inline-form" onSubmit={e=>{e.preventDefault();void job('添加',async()=>{
      if(!/^https:\/\/[^/]+\//i.test(url)){info('仅支持 HTTPS 地址');return}
      const result=await api.addScriptSource(name.trim(),url.trim())
      if(result.ok){adding(false);setURL('');setName('');info('已添加脚本')}else info('未能注册此脚本')
    })}}><input required value={name} onChange={e=>setName(e.target.value)} placeholder="名称"/><input required type="url" value={url} onChange={e=>setURL(e.target.value)} placeholder="可信脚本的 HTTPS 地址"/>
      <button className="mini-btn primary" disabled={!!busy}>添加</button></form>}
    {busy?<div className="hint"><Loader2 className="spin" size={16}/>正在处理…</div>:note&&<p role="status" className="hint">{note}</p>}
    <div className="prefs-block">
    {scripts.map(row=><div className="setting" key={row.key}><div><b>{row.name}</b>
      <p>{row.family==='mf'?'MusicFree · 默认检索和歌词':row.family.toUpperCase()+' · 播放'} · {!row.enabled?'已关闭':row.loaded?'已加载':'加载失败'}</p></div>
      {'canRollback' in row&&row.canRollback&&<button className="icon-btn" title="回退" disabled={!!busy} onClick={()=>void job('回退',()=>api.rollbackSource(row.key))}><RotateCcw/></button>}
      <button className="switch" role="switch" aria-label={'启用'+row.name} aria-checked={!!row.enabled} disabled={!!busy}
        onClick={()=>void job(row.key,async()=>{await (row.family==='lx'?api.setLxEnabled:row.family==='mf'?api.setMfEnabled:api.setHttpEnabled)(row.id,!row.enabled)})}/>
    </div>)}</div>
  </section>
}
