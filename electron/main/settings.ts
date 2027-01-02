import { readState, writeState } from './stateFiles'

export interface Settings {
  pinnedProviderId?: string | null
  reliablePlayback?: boolean
  audius?:boolean
  preferLibrary?:boolean
  downloadDir: string
  quality: '128k' | '320k' | 'flac'
  mode: 'auto' | 'manual'
  intervalMs: number          // 下载节流（封 IP 防护）
  autoCheckUpdates: boolean   // 启动时自动检查音源 GitHub 更新
  playMode: 'loop' | 'one' | 'shuffle'  // 播放模式:列表循环/单曲循环/随机
  lyricLanguage?: import('../../shared/lrc').LyricLanguage
  desktopLyrics?: boolean
  limbus?: { shake?: number; color: string; stroke: string; fontSize: number; glow: boolean; position: 'top' | 'center' | 'bottom' }  // 桌面歌词配置
  lyricSize?: number          // 全屏歌词字号 px(默认 16)
}

import { invalidPlaybackPin } from '../../shared/sourcePolicy'

export class SettingsStore {
  readonly retiredPin?: string
  data: Settings
  constructor(private file: string, defaultDownloadDir: string) {
    const loaded = readState<Partial<Settings>>(file) ?? {}
    // 默认值 + 已存字段整体合并(避免白名单漏字段导致设置不记忆)
    this.data = {
      downloadDir: defaultDownloadDir,
      quality: '320k',
      reliablePlayback: true,
      mode: 'auto',
      intervalMs: 2500,
      autoCheckUpdates: true,
      playMode: 'loop',
      ...loaded
    }
    if (this.data.mode === 'manual' && invalidPlaybackPin(this.data.pinnedProviderId ?? '')) {
      this.retiredPin = this.data.pinnedProviderId ?? undefined
    }
    if (this.retiredPin || this.data.mode !== 'manual' || !this.data.pinnedProviderId) {
      this.data.mode = 'auto'
      this.data.pinnedProviderId = null
    }
  }
  get(): Settings { return this.data }
  patch(p: Partial<Settings>): Settings {
    const next = { ...this.data, ...p }
    writeState(this.file, next)
    this.data = next
    return this.data
  }
}
