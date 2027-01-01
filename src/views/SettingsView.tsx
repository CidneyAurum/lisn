import { LyricLanguage } from '../components/LyricLanguage'
import { useLimbusVisible } from '../hooks/useLimbusVisible'
import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { useStore, getAudio } from '../stores/store'

export function SettingsView(): JSX.Element {
  const lyricsVisible = useLimbusVisible()
  const settings = useStore(s => s.settings)
  const showToast = useStore(s => s.showToast)
  const refreshSettings = useStore(s => s.refreshSettings)
  const refreshLibrary = useStore(s => s.refreshLibrary)
  const [dir, setDir] = useState('')

  useEffect(() => {
    void refreshSettings()
  }, [refreshSettings])

  useEffect(() => { if (settings) setDir(settings.downloadDir) }, [settings])

  if (!settings) return <div className="empty-state">加载设置…</div>

  const patch = async (p: Record<string, unknown>) => {
    try {
      await window.glass.patchSettings(p)
      await refreshSettings()
    } catch { showToast('未能保存设置，请检查存储空间') }
  }

  const pick = async () => {
    const d = await window.glass.pickFolder()
    if (d) { setDir(d); await patch({ downloadDir: d }); void refreshLibrary() }
  }

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }}>
      <div className="view-title">设置</div>
      <div className="view-sub">下载目录 · 音质偏好 · 解析模式 · 节流</div>

      <div className="song-list">
        <div className="setting-row">
          <div>
            <div className="setting-label">歌词语言</div>
            <div className="setting-desc">同步应用到歌词列表、全屏演出及桌面歌词。缺少译文时保留原文。</div>
            <div className="lyric-tools"><LyricLanguage /></div>
          </div>
        </div>
        <div className="setting-row">
          <div>
            <div className="setting-label">桌面歌词 · Limbus 演出</div>
            <div className="setting-desc">播放时悬浮在应用上层，颜色与字号实时生效</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 10, flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, color: 'var(--text-2)' }}>歌词色</span>
                <input type="color" value={settings.limbus?.color ?? '#fffeef'} onChange={e => void patch({ limbus: { ...(settings.limbus ?? {}), color: e.target.value } })} style={{ width: 36, height: 26, border: 'none', background: 'none', cursor: 'pointer' }} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, color: 'var(--text-2)' }}>描边</span>
                <input type="color" value={settings.limbus?.stroke ?? '#d8a523'} onChange={e => void patch({ limbus: { ...(settings.limbus ?? {}), stroke: e.target.value } })} style={{ width: 36, height: 26, border: 'none', background: 'none', cursor: 'pointer' }} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--text-2)' }}>字号 {settings.limbus?.fontSize ?? 42}px</span>
                <input type="range" min={20} max={80} step={2} value={settings.limbus?.fontSize ?? 42} onChange={e => void patch({ limbus: { ...(settings.limbus ?? {}), fontSize: Number(e.target.value) } })} style={{ width: 110, accentColor: '#39c5bb' }} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={settings.limbus?.glow ?? true} onChange={e => void patch({ limbus: { ...(settings.limbus ?? {}), glow: e.target.checked } })} style={{ accentColor: '#39c5bb' }} />
                <span style={{ fontSize: 12, color: 'var(--text-2)' }}>辉光</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 12, color: 'var(--text-2)' }}>位置</span>
                <select
                  value={settings.limbus?.position ?? 'center'}
                  onChange={e => { void patch({ limbus: { ...(settings.limbus ?? {}), position: e.target.value } }); window.glass.overlaySetPos(e.target.value) }}
                  style={{ background: 'var(--bg-raise)', color: 'var(--text-1)', border: '1px solid var(--stroke)', borderRadius: 8, padding: '4px 8px', fontSize: 12 }}
                >
                  <option value="top">屏幕上方</option>
                  <option value="center">屏幕居中</option>
                  <option value="bottom">屏幕下方</option>
                </select>
              </label>
              <button
                className="mini-btn"
                onClick={async () => {
                  try {
                    const visible = await window.glass.limbusToggle()
                    showToast(visible ? '桌面歌词已显示，下次启动将自动恢复' : '桌面歌词已隐藏')
                  } catch { showToast('桌面歌词启动失败，请重试') }
                }}
              >
                {lyricsVisible ? '隐藏桌面歌词' : '显示桌面歌词'}
              </button>
            </div>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">关于</div>
            <div className="setting-desc">聆 LISN v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev'} · 聚合音源播放器 · 仅供个人学习试听</div>
            <div className="setting-desc" style={{ marginTop: 6 }}>
              Windows 桌面版 · 支持与安卓端互相导入歌单
            </div>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">下载目录</div>
            <div className="setting-desc">MP3/FLAC 与歌词 .lrc 的保存位置</div>
          </div>
          <div className="row">
            <input className="path-input" value={dir} onChange={e => setDir(e.target.value)} onBlur={() => { if (dir !== settings.downloadDir) void patch({ downloadDir: dir }) }} />
            <button className="mini-btn" onClick={() => void pick()}><FolderOpen size={13} /> 浏览</button>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">播放模式</div>
            <div className="setting-desc">队列播完后的行为(单曲循环走无缝循环)</div>
            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              {([['loop', '列表循环'], ['shuffle', '随机'], ['one', '单曲循环']] as const).map(([m, label]) => (
                <button key={m} className={'mini-btn' + (settings.playMode === m ? ' primary' : '')} onClick={() => { void patch({ playMode: m }); getAudio().loop = (m === 'one') }}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">默认音质</div>
            <div className="setting-desc">播放与下载的优先音质（自动降级：320k → 128k）</div>
          </div>
          <div className="segmented">
            {(['128k', '320k', 'flac'] as const).map(q => (
              <button key={q} className={'seg-btn' + (settings.quality === q ? ' on' : '')} onClick={() => useStore.getState().setQuality(q as typeof settings.quality)}>
                {q.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">解析模式</div>
            <div className="setting-desc">自动选择近期可用音源，或在音源中心锁定一个来源</div>
          </div>
          <div className="segmented">
            <button className={'seg-btn' + (settings.mode === 'auto' ? ' on' : '')} onClick={() => void useStore.getState().setPinnedSource(null)}>智能自动</button>
            <button className={'seg-btn' + (settings.mode === 'manual' ? ' on' : '')} onClick={() => useStore.getState().setView('sources')}>手动锁定</button>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">下载节流间隔</div>
            <div className="setting-desc">单并发下载之间的等待毫秒数（防止免费音源封 IP，Huibq 建议 ≥2500ms）</div>
          </div>
          <div className="row">
            <input
              className="path-input"
              type="text" inputMode="numeric"
              defaultValue={String(settings.intervalMs ?? 2500)}
              style={{ maxWidth: 130, textAlign: 'center' }}
              onBlur={e => { const v = Math.max(500, Math.min(30000, Number(e.target.value) || 2500)); void patch({ intervalMs: v }) }}
            />
            <span className="muted" style={{ fontSize: 12 }}>ms</span>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div className="setting-label">播放故障恢复</div>
            <div className="setting-desc">播放中断时保留进度并尝试其他可用音源。关闭后使用单路播放。</div>
          </div>
          <button aria-label="播放故障恢复" className={'switch' + (settings.reliablePlayback !== false ? ' on' : '')}
            onClick={() => void patch({ reliablePlayback: settings.reliablePlayback === false })} />
        </div>
        <div className="setting-row">
          <div>
            <div className="setting-label">启动时自动检查音源更新</div>
            <div className="setting-desc">仅查询仓库更新时间，由你决定是否升级</div>
          </div>
          <button className={'switch' + (settings.autoCheckUpdates ? ' on' : '')} onClick={() => void patch({ autoCheckUpdates: !settings.autoCheckUpdates })} />
        </div>
      </div>

      <div className="view-sub" style={{ marginTop: 20, lineHeight: 1.8 }}>
        聆 LISN · v{__APP_VERSION__}　播放记录和歌单保存在本机
      </div>
    </div>
  )
}
