import { useEffect, useRef, useState } from 'react'
import { Minus, Square, X, Search, Settings2 } from 'lucide-react'
import { useStore } from '../stores/store'
import mikuAvatar from '../assets/miku-avatar.png'

export function TitleBar(): JSX.Element {
  const field = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const setView = useStore(s => s.setView)
  const view = useStore(s => s.view)
  const keyword = useStore(s => s.keyword)
  useEffect(() => {
    setQuery(view === 'search' ? keyword : '')
    if (view === 'search' && !keyword) field.current?.focus()
  }, [view, keyword])
  useEffect(() => {
    const quick = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open], .dlg')) {
        event.preventDefault()
        useStore.getState().setFullPlayer(false)
        field.current?.focus()
        field.current?.select()
      }
    }
    document.addEventListener('keydown', quick)
    return () => document.removeEventListener('keydown', quick)
  }, [])
  return <header className="titlebar">
    <button className="app-logo" onClick={() => setView('discover')} aria-label="回到首页">
      <img src={mikuAvatar} alt="" />
      <strong>聆</strong><span>LISN</span>
    </button>
    <form className="quick-search" onSubmit={e => {
      e.preventDefault()
      if (!query.trim()) { setView('search'); return }
      void useStore.getState().doSearch(query.trim())
      setView('search')
      field.current?.blur()
    }}>
      <Search size={16} />
      <input ref={field} value={query} onChange={e => setQuery(e.target.value)}
        placeholder="搜索歌曲、歌手或专辑" aria-label="全局搜索" onKeyDown={e => {
          if (e.key === 'Escape') { setQuery(''); field.current?.blur() }
        }} />
      {query ? <button type="button" title="清空搜索" onClick={() => setQuery('')}><X size={14} /></button> : <kbd>Ctrl K</kbd>}
    </form>
    <div className="win-controls">
      <button className="win-btn" onClick={() => setView('settings')} title="设置"><Settings2 size={17} /></button>
      <span className="win-separator" />
      <button className="win-btn" onClick={() => window.glass.minimize()} title="最小化"><Minus size={16} /></button>
      <button className="win-btn" onClick={() => window.glass.maximize()} title="最大化或还原"><Square size={13} /></button>
      <button className="win-btn close" onClick={() => window.glass.close()} title="关闭"><X size={16} /></button>
    </div>
  </header>
}
