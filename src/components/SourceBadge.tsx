const PLATFORM_LABEL: Record<string, string> = {
  qs: '汽水', bili: 'B站', qianqian: '千千', streetvoice: '街声', '1ting':'一听', hwmusic:'华为',
  wy: '网易云', kw: '酷我', tx: 'QQ音乐', kg: '酷狗'
}

export function SourceBadge({ platform, text }: { platform?: string; text?: string }): JSX.Element | null {
  if (platform === 'mg') return null
  const plat = platform ?? ''
  const label = PLATFORM_LABEL[plat] ?? plat
  return <span className={'src-badge plat-' + plat}>{text ?? label}</span>
}
