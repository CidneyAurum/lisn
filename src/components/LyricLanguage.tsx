import { useStore } from '../stores/store'
import { lyricMode, type LyricLanguage as Mode } from '../utils/lrc'

const modes: [Mode, string][] = [['zh','中文'], ['original','原文'], ['both','双语']]

export function LyricLanguage({ hasTranslation }: {hasTranslation?: boolean}) {
  const mode = useStore(s => lyricMode(s.settings?.lyricLanguage))
  const choose = async (next: Mode) => {
    if (mode === next) return
    const store = useStore.getState()
    try {
      const settings = await window.glass.patchSettings({ lyricLanguage: next })
      useStore.setState({ settings })
      if (next !== 'original' && hasTranslation === false) store.showToast('此曲暂未提供中文译文，保留原文')
    } catch { store.showToast('歌词语言设置保存失败') }
  }
  return <div className="lyric-language" role="group" aria-label="歌词语言">
    {modes.map(([value,label]) => <button key={value} type="button" data-language={value}
      aria-pressed={mode===value} onClick={() => void choose(value)}>{label}</button>)}
  </div>
}
