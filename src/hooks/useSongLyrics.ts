import { useStore } from '../stores/store'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Song } from '../types'
import { parseSynced, displayLyrics, lyricMode, type LrcLine } from '../utils/lrc'

const EMPTY: LrcLine[] = []

/** Cover updates do not reload lyrics; old song responses never replace the new song. */
export function useLyricsState(song: Song | null): { lines: LrcLine[]; loading: boolean; hasTranslation: boolean } {
  const songRef = useRef(song)
  songRef.current = song
  const key = song?.key
  const mode = useStore(s => lyricMode(s.settings?.lyricLanguage))
  const providers = useStore(s => s.sources?.providers
    .filter(p => p.caps.metadataOnly)
    .map(p => p.id).sort().join(',') ?? '')
  const remoteProviders = key && !key.startsWith('local:') ? providers : ''
  const audioKey = song?.origins?.map(o => [o.platform, o.providerId, o.songId].join(':')).join('|')
  const [result, setResult] = useState<{ key?: string; lines: LrcLine[]; loading: boolean }>({ lines: EMPTY, loading: false })

  useEffect(() => {
    let alive = true
    let retry: ReturnType<typeof setTimeout> | undefined
    const eligible = !!song && (song.key.startsWith('local:') || !!song.origins?.length)
    setResult({ key, lines: EMPTY, loading: eligible })
    if (!eligible) return
    const load = async () => {
      const current = songRef.current
      if (!current || current.key !== key) return
      if (!current.key.startsWith('local:') && !current.origins.length) return
      let lines = EMPTY
      try {
        const raw = await window.glass.lyric(current)
        if (raw) lines = parseSynced(raw)
      } catch { /* Sources can finish loading after the player opens. */ }
      if (!alive) return
      setResult({ key, lines, loading: false })
      if (!lines.length) retry = setTimeout(() => { void load() }, 30_000)
    }
    void load()
    return () => { alive = false; clearTimeout(retry) }
  }, [key, remoteProviders, audioKey])

  const ready = result.key === key
  const base = ready ? result.lines : EMPTY
  return useMemo(() => ({
    lines: displayLyrics(base, mode),
    hasTranslation: base.some(row => !!row.translation),
    loading: ready ? result.loading : !!key
  }), [base, mode, ready, key, result.loading])
}

export function useSongLyrics(song: Song | null): LrcLine[] {
  return useLyricsState(song).lines
}
