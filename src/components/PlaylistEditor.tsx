import { useEffect, useRef, useState } from 'react'
import { ListMusic, X } from 'lucide-react'
import { useStore, type PlaylistAction } from '../stores/store'

const labels = { create: '新建歌单', import: '导入歌单', save: '存为歌单', rename: '重命名歌单', delete: '删除歌单' }

function Editor({ action }: { action: PlaylistAction }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const [value, setValue] = useState(action.kind === 'rename' ? action.playlist.name : action.kind === 'save' ? action.keyword + ' 精选' : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = () => useStore.setState({ playlistAction: null })
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector('input')?.select()
    return () => dialog.close()
  }, [])
  const submit = async () => {
    if (busy || (!value.trim() && action.kind !== 'delete')) return
    setBusy(true)
    setError('')
    const api = window.glass
    const state = useStore.getState()
    try {
      const text = value.trim()
      switch (action.kind) {
        case 'import': {
          const result = await api.plImport(text)
          if (!result.ok) { setError('无法识别歌单，请检查 JSON 内容'); return }
          state.showToast(result.detail)
          break
        }
        case 'save':
          await api.plSaveFromSearch(text, action.keyword, action.songs)
          state.showToast('已保存 ' + action.songs.length + ' 首歌曲')
          break
        case 'create':
          await api.plCreate(text)
          state.showToast('已创建「' + text + '」')
          break
        case 'rename':
          await api.plRename(action.playlist.id, text)
          state.showToast('已更新歌单名称')
          break
        case 'delete':
          await api.plDelete(action.playlist.id)
          state.setView('discover')
          state.showToast('歌单已删除，歌曲文件保留')
          break
      }
      await state.refreshPlaylists()
      close()
    } catch { setError('未能保存更改，请检查可用空间后重试') }
    finally { setBusy(false) }
  }
  return (
    <dialog ref={ref} className="playlist-editor" aria-labelledby="editor-title" onCancel={e => { e.preventDefault(); if (!busy) close() }}>
      <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <div className="editor-heading">
          <ListMusic size={22} />
          <h2 id="editor-title">{labels[action.kind]}</h2>
          <button type="button" className="icon-btn" onClick={close} disabled={busy} aria-label="关闭"><X size={18} /></button>
        </div>
        {action.kind === 'delete' ? <p>删除「{action.playlist.name}」？其中的 {action.playlist.songs.length} 首歌曲及本地文件会保留。</p>
          : action.kind === 'import' ? <textarea autoFocus value={value} onChange={e => setValue(e.target.value)} placeholder="粘贴桌面版或安卓版导出的歌单 JSON" />
          : <>
            {action.kind === 'save' && <p>将当前列表中的 {action.songs.length} 首歌曲保存到新歌单。</p>}
            <input autoFocus placeholder="歌单名称" aria-label="歌单名称" maxLength={100} value={value} onChange={e => setValue(e.target.value)} />
          </>}
        {error && <p role="alert">{error}</p>}
        <div className="editor-actions">
          <button type="button" className="mini-btn" onClick={close} disabled={busy}>取消</button>
          <button type="submit" className={'mini-btn ' + (action.kind === 'delete' ? 'danger' : 'primary')}
            disabled={busy || (!value.trim() && action.kind !== 'delete')}>{busy ? '处理中…' : labels[action.kind]}</button>
        </div>
      </form>
    </dialog>
  )
}

export function PlaylistEditor(): JSX.Element | null {
  const action = useStore(s => s.playlistAction)
  return action ? <Editor action={action} /> : null
}
