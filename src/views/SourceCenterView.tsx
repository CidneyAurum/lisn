import { OfficialAccounts } from '../components/OfficialAccounts'
import { useEffect, useState } from 'react'
import { Radio, ListMusic, RefreshCw, ArrowUp, ArrowDown, Plus, ChevronDown, Zap, TestTube, RotateCcw, Loader2, Pin, Activity } from 'lucide-react'
import { useStore } from '../stores/store'
import type { ProviderSnapshot, SourcesSnapshot } from '../types'
import { motion, AnimatePresence } from 'framer-motion'
import { retired, metadataPreset } from '../../shared/sourcePolicy'
import lxCatalog from '../../shared/lx-catalog.json'
import musicCatalog from '../../shared/musicfree-subscription.json'

type Source = {
  id: string; name: string; enabled: boolean
  family: 'LX' | 'MusicFree' | 'HTTP' | 'GD' | '账号'
  version?: string; canRollback?: boolean; loadFailed?: boolean; date?: string; repo?: string
  provider?: ProviderSnapshot
}
function sourceRows(s: SourcesSnapshot): Source[] {
  const rows: Source[] = [
    ...s.lxEntries.map(e => ({ ...e, id: 'lx:' + e.id, family: 'LX' as const, version: e.localVersion, date: e.remoteDate })),
    ...s.mfEntries.map(e => ({ ...e, id: 'mf:' + e.id, family: 'MusicFree' as const, date: e.remoteDate })),
    ...s.templates.map(e => ({ ...e, enabled: e.enabled !== false, family: 'HTTP' as const }))
  ]
  const map = new Map(rows.map(row => [row.id, row]))
  // 注册表只包含可用实例，单独合并配置才能重新开启被关闭的脚本。
  const loaded = s.providers.map(p => ({
    ...(map.get(p.id) ?? { id: p.id, name: p.name, enabled: true, family: p.kind==='account' ? '账号' as const : 'GD' as const }), provider: p
  }))
  return [...loaded, ...rows.filter(row => !loaded.some(p => p.id === row.id))]
}

function status(row: Source) {
  const h = row.provider?.health
  if (retired.has(row.id)) return ['disabled', row.id === 'lx:lx' ? '安全下架' : '上游已归档']
  if (!row.enabled) return ['disabled', '已停用']
  if (row.loadFailed) return ['error', '加载失败']
  if (!h) return ['waiting', '等待加载']
  if (row.provider?.caps.metadataOnly) return h.status === 'error' ? ['error', '检索失败'] : ['unknown', '仅检索和歌词']
  if ((h.lastPlaybackFailure ?? 0) > (h.lastPlaybackOk ?? 0)) return ['error', '上次播放失败']
  if (h.lastPlaybackOk) return ['ok', '播放已验证']
  return ['unknown', '尚未播放']
}

export function SourceCenterView(): JSX.Element {
  const snapshot = useStore(s => s.sources)
  const pinned = useStore(s => s.pinnedSourceId)
  const stage = useStore(s => s.stage)
  const current = useStore(s => s.current)
  const pin = useStore(s => s.setPinnedSource)
  const showToast = useStore(s => s.showToast)
  const refreshSources = useStore(s => s.refreshSources)
  const [busy, setBusy] = useState('')
  const [filter, setFilter] = useState<'all' | 'ready' | 'issue'>('ready')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [tests, setTests] = useState<Record<string, string>>({})
  const [showAdd, setShowAdd] = useState(false)
  useEffect(() => { void refreshSources() }, [refreshSources])
  if (!snapshot) return <div className="empty-state">读取音源配置…</div>

  const rows = sourceRows(snapshot)
  const ready = rows.filter(r => !!r.provider)
  const subscription = snapshot.mfEntries.filter(e=>e.id.startsWith('sub-'))
  const subscriptionReady = subscription.filter(e=>e.loaded)
  const packs = snapshot.lxEntries.filter(e=>e.id.startsWith('pack-'))
  const playback = ready.filter(row => !row.provider?.caps.metadataOnly)
  const lxReady = packs.filter(e=>e.loaded).length
  const confirmed = playback.filter(r => status(r)[0] === 'ok')
  const issues = rows.filter(r => status(r)[0] === 'error')
  const visible = filter === 'all' ? rows : filter === 'ready' ? ready : issues
  const work = async (id: string, action: () => Promise<void>) => {
    if (busy) return
    setBusy(id)
    try { await action(); await refreshSources() }
    catch { showToast('操作未完成，请检查音源或网络后再试') }
    finally { setBusy('') }
  }
  const test = async (row: Source) => {
    const r = await window.glass.testSource(row.id)
    const text = (row.family === 'LX' ? '脚本接口' : row.family === 'HTTP' ? '解析记录' : '搜索接口') +
      (r.ok ? '正常' : '未通过') + ' · 播放状态以实际播放为准'
    setTests(prev => ({ ...prev, [row.id]: text }))
    return r.ok
  }
  const checkAll = async () => {
    let passed = 0
    for (const row of ready) {
      try { if (await test(row)) passed++ } catch { setTests(prev => ({ ...prev, [row.id]: '接口检测失败' })) }
    }
    showToast('接口检测完成，' + passed + ' / ' + ready.length + ' 项通过')
  }
  const toggle = async (row: Source) => {
    const enable = !row.enabled || !!row.loadFailed
    if (!enable && pinned === row.id && !await pin(null)) return
    if (row.family === 'LX') await window.glass.setLxEnabled(row.id.slice(3), enable)
    else if (row.family === 'MusicFree') await window.glass.setMfEnabled(row.id.slice(3), enable)
    else await window.glass.setHttpEnabled(row.id, enable)
  }
  const reorder = async (from: number, by: number) => {
    const order = playback.map(p => p.id)
    const to = from + by
    if (from < 0 || to < 0 || to >= order.length) return
    ;[order[from], order[to]] = [order[to], order[from]]
    await window.glass.reorderSources([...order, ...snapshot.resolveOrder.filter(id => !order.includes(id))])
  }
  const select = async (id: string | null) => {
    if (await pin(id) && stage === 'failed' && useStore.getState().stage === 'failed' &&
        !current?.key.startsWith('local:') && current?.key === useStore.getState().current?.key) {
      useStore.getState().retryPlayback()
    }
  }
  const installGroup = async (kind: 'lx'|'mf') => {
    const pending=(kind==='lx'?packs:subscription).filter(item=>!item.loaded)
    while(pending.length) {
      const batch=pending.splice(0,2)
      await Promise.all(batch.map(item=>kind==='lx'?window.glass.setLxEnabled(item.id,true):window.glass.setMfEnabled(item.id,true)))
    }
    const last=await window.glass.sources()
    const num=kind==='lx'?last.lxEntries.filter(x=>x.id.startsWith('pack-')&&x.loaded).length:
      last.mfEntries.filter(x=>x.id.startsWith('sub-')&&x.loaded).length
    setFilter('ready')
    showToast((kind==='lx'?'播放脚本':'检索插件')+'已加载 '+num+' / '+(kind==='lx'?packs.length:subscription.length))
  }
  const actionLabel = pinned ? '已锁定 ' + (rows.find(r => r.id === pinned)?.name ?? '不可用音源') : '自动选择'
  return <div className="source-page">
    <div className="source-heading">
      <div><h1>音源中心</h1><p>播放源 {playback.length} · 本次已播放 {confirmed.length} · 检索与歌词 {ready.length - playback.length}</p></div>
      <div className="spacer" />
      <button className="mini-btn" disabled={!!busy || !ready.length} onClick={() => void work('test', checkAll)}>
        {busy === 'test' ? <Loader2 size={14} className="spin" /> : <TestTube size={14} />}检测接口
      </button>
      <button className="mini-btn" disabled={!!busy} onClick={() => void work('update', async () => {
        await window.glass.checkUpdates()
        showToast('已检查版本信息，脚本不会自动替换')
      })}><RefreshCw size={14} className={busy === 'update' ? 'spin' : ''} />检查更新</button>
      <button className="mini-btn primary" onClick={() => setShowAdd(!showAdd)}><Plus size={15} />添加音源</button>
    </div>
    <AnimatePresence>{showAdd && <AddSourcePanel onDone={() => setShowAdd(false)} />}</AnimatePresence>
    <OfficialAccounts />
    <div className="selection-mode">
      <span className="shelf-icon">{pinned ? <Pin /> : <Radio />}</span>
      <div><strong>{actionLabel}</strong>
        <p>{pinned ? '仅使用选定音源。遇到故障时可切回自动选择。' : '优先使用近期播放成功的来源。接口检测仅验证连接或脚本。'}</p>
      </div>
      {pinned && <button className="mini-btn primary unlock-source" onClick={() => void select(null)}>切回自动</button>}
    </div>
    {subscriptionReady.length < subscription.length && <div className="selection-mode subscription-panel">
      <span className="shelf-icon"><ListMusic size={18}/></span>
      <div><strong>检索与歌词 · {subscriptionReady.length} / {subscription.length} 已加载</strong>
        <p>用网易云和 QQ 音乐查找歌曲、封面与同步歌词。</p></div>
      <button className="mini-btn" disabled={!!busy || subscriptionReady.length===subscription.length}
        onClick={()=>void work('subscription',()=>installGroup('mf'))}>{busy==='subscription'?'正在校验…':'启用检索插件'}</button>
    </div>}
    {lxReady < packs.length && <div className="selection-mode lx-bundle">
      <span className="shelf-icon"><Radio size={18}/></span>
      <div><strong>在线播放 · {lxCatalog.map(e=>e.name).join('、')}</strong>
        <p>按同曲的平台记录选择线路，检索时补充酷我元数据。只播放你有权收听的内容。</p></div>
      <button className="mini-btn primary" disabled={!!busy||lxReady===packs.length} onClick={()=>void work('lx-pack',()=>installGroup('lx'))}>
        {busy==='lx-pack'?'正在校验…':'启用星澜'}</button>
    </div>}
    <div className="source-tabs">
      {([['ready', '已加载', ready.length], ['all', '插件管理', rows.length], ['issue', '需处理', issues.length]] as const).map(([id, title, count]) =>
        <button key={id} className={filter === id ? 'selected' : ''} aria-pressed={filter === id} onClick={() => setFilter(id)}>{title} <span>{count}</span></button>)}
    </div>
    {visible.map(row => {
      const p = row.provider
      const h = p?.health
      const metadata = metadataPreset(row.id) || p?.caps.metadataOnly
      const index = playback.findIndex(v => v.id === row.id)
      const [state, label] = status(row)
      const open = expanded === row.id
      const script = row.family === 'LX' || row.family === 'MusicFree'
      return <section key={row.id} className={'source-row' + (pinned === row.id ? ' locked' : '')}>
        <div className="source-line">
          <button className="source-name" aria-expanded={open} onClick={() => setExpanded(open ? null : row.id)}>
            <span className="order-index">{index < 0 ? '—' : String(index + 1).padStart(2, '0')}</span>
            <span className="provider-name"><strong>{row.name}</strong>
              <small>{row.family}{row.version ? '  v' + row.version.replace(/^v/i,'') : ''}{p && !metadata ? '  ·  ' + p.caps.qualities.filter(q=>['flac','128k','320k'].includes(q)).map(q => q.toUpperCase()).join(' / ') : ''}</small>
            </span>
          </button>
          <span className={'provider-health ' + state}><i />{label}</span>
          <div className="source-controls">
            {busy === row.id && <Loader2 size={15} className="spin" />}
            {p && !metadata && <button className={'mini-btn' + (pinned === row.id ? ' primary' : '')} disabled={!!busy}
              onClick={() => void work(row.id, () => select(pinned === row.id ? null : row.id))}>
              <Pin size={13} />{pinned === row.id ? '解锁' : stage === 'failed' ? '锁定并重试' : '锁定'}
            </button>}
            {!p && row.loadFailed && <button className="mini-btn" disabled={!!busy} onClick={() => void work(row.id, () => toggle(row))}>重载</button>}
            {row.family !== 'GD' && row.family !== '账号' ? <button role="switch" aria-checked={row.enabled} aria-label={'启用' + row.name} disabled={!!busy || retired.has(row.id)}
              className={'switch' + (row.enabled ? ' on' : '')} onClick={() => void work(row.id, () => toggle({ ...row, loadFailed: false }))} />
              : <span className="built-in">内置</span>}
            <button title="音源详情" className="icon-btn" aria-expanded={open} onClick={() => setExpanded(open ? null : row.id)}>
              <ChevronDown size={17} style={{ transform: open ? 'rotate(180deg)' : undefined }} />
            </button>
          </div>
        </div>
        {open && <div className="source-detail">
          {row.id.startsWith('lx:pack-') && <span>固定版本 · {lxCatalog.find(v=>'lx:'+v.id===row.id)?.repo}</span>}
          {musicCatalog.plugins.some(v=>'mf:'+v.id===row.id) && <span>hebijunge / MusicFree · SHA-256 校验</span>}
          {retired.has(row.id) && <span>{retired.get(row.id)}，旧锁定已恢复自动。</span>}
          {!metadata && <span><Activity size={14} />播放成功 {h?.playbackOk ?? 0} 次 · 中断或失败 {h?.playbackFailures ?? 0} 次</span>}
          {!!p && <span>平台  {p.caps.platforms.join(' / ')}</span>}
          {row.repo && <span>{row.repo}</span>}
          {row.date && <span>仓库更新 {row.date.slice(0, 10)}</span>}
          <div>
            {p && <>
              <button className="mini-btn" disabled={!!busy} onClick={() => void work(row.id, async () => { await test(row) })}>检测接口</button>
              {!metadata && <><button className="mini-btn" disabled={!!busy || index === 0} onClick={() => void work(row.id, () => reorder(index, -1))}><ArrowUp size={13} />优先</button>
              <button className="mini-btn" disabled={!!busy || index === playback.length - 1} onClick={() => void work(row.id, () => reorder(index, 1))}><ArrowDown size={13} />后移</button></>}
            </>}
            {script && row.enabled && <>
              <button className="mini-btn" disabled={!!busy} onClick={() => void work(row.id, async () => {
                const id = row.id.slice(3)
                const result = row.family === 'MusicFree' ? await window.glass.upgradeMfSources([id]) : await window.glass.upgradeSources([id])
                showToast(result[0]?.detail ?? '升级未完成')
              })}><Zap size={13} />{row.id.startsWith('lx:pack-') || row.id.startsWith('mf:sub-') || row.id.startsWith('mf:extra-') ? '重新校验' : '升级'}</button>
              <button className="mini-btn" disabled={!!busy || !row.canRollback} onClick={() => void work(row.id, async () => {
                showToast((await window.glass.rollbackSource(row.id)).detail)
              })}><RotateCcw size={13} />回退</button>
            </>}
          </div>
          {tests[row.id] && <span>{tests[row.id]}</span>}
        </div>}
      </section>
    })}
    {!visible.length && <div className="collection-empty"><Radio /><p>{filter === 'issue' ? '没有需要处理的音源' : '暂时没有已加载的音源'}</p></div>}
  </div>
}

function AddSourcePanel({ onDone }: { onDone: () => void }): JSX.Element {
  const [tab, setTab] = useState<'script' | 'http'>('script')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [tpl, setTpl] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const showToast = useStore(s => s.showToast)

  const addScript = async () => {
    if (!url.trim()) { showToast('请填写脚本 URL'); return }
    setBusy(true)
    try {
      const r = await window.glass.addScriptSource(name.trim(), url.trim())
      showToast(r.ok ? '已添加：' + r.detail : '添加失败：' + r.detail)
      if (r.ok) { useStore.setState({ sources: await window.glass.sources() }); onDone() }
    } finally { setBusy(false) }
  }

  const addHttp = async () => {
    if (!tpl.trim()) { showToast('请填写 URL 模板'); return }
    setBusy(true)
    try {
      const r = await window.glass.addHttpSource({
        id: 'http-' + Date.now().toString(36),
        name: name.trim() || '自定义 HTTP 音源',
        urlTemplate: tpl.trim(),
        headers: key.trim() ? { 'X-Request-Key': key.trim() } : undefined,
        platforms: ['kw', 'kg', 'tx', 'wy'],
        enabled: true
      })
      showToast(r.ok ? '已添加：' + r.detail : '添加失败：' + r.detail)
      if (r.ok) { useStore.setState({ sources: await window.glass.sources() }); onDone() }
    } finally { setBusy(false) }
  }

  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} style={{ overflow: 'hidden', marginBottom: 16 }}>
      <div className="glass" style={{ padding: 18 }}>
        <div className="segmented" style={{ marginBottom: 14 }}>
          <button className={'seg-btn' + (tab === 'script' ? ' on' : '')} onClick={() => setTab('script')}>lx 源脚本 URL</button>
          <button className={'seg-btn' + (tab === 'http' ? ' on' : '')} onClick={() => setTab('http')}>通用 HTTP 模板</button>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input className="path-input" placeholder="音源名称（可选）" value={name} onChange={e => setName(e.target.value)} style={{ maxWidth: 200 }} />
          {tab === 'script' ? (
            <>
              <input className="path-input" placeholder="脚本 raw URL（raw.githubusercontent.com / jsdelivr）" value={url} onChange={e => setUrl(e.target.value)} style={{ maxWidth: 480 }} />
              <button className="mini-btn primary" disabled={busy} onClick={() => void addScript()}>加载并添加</button>
            </>
          ) : (
            <>
              <input className="path-input" placeholder="URL 模板 {source}/{songId}/{quality}" value={tpl} onChange={e => setTpl(e.target.value)} style={{ maxWidth: 420 }} />
              <input className="path-input" type="password" autoComplete="off" placeholder="授权请求头（可选）" value={key} onChange={e => setKey(e.target.value)} style={{ maxWidth: 220 }} />
              <button className="mini-btn primary" disabled={busy} onClick={() => void addHttp()}>添加模板</button>
            </>
          )}
        </div>
      </div>
    </motion.div>
  )
}
