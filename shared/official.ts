import { platformId } from './trackIdentity'
// 只向主进程传平台和该平台的公开曲目编号。不会传送本地路径、完整曲目或插件数据。
export const officialNames = { wy: '网易云音乐', tx: 'QQ 音乐' } as const
export type OfficialSite = keyof typeof officialNames
export type OfficialTarget = { site: OfficialSite; id?: string }

export function officialUrl(target: OfficialTarget): string {
  if (!target || (target.site !== 'wy' && target.site !== 'tx')) throw new Error('不支持的官方页面')
  if (target.id === undefined) {
    return target.site === 'wy' ? 'https://music.163.com/#/login' : 'https://y.qq.com/n/ryqq/'
  }
  if (typeof target.id !== 'string') throw new Error('无效的歌曲编号')
  if (target.site === 'wy' && /^[1-9]\d{0,18}$/.test(target.id)) return 'https://music.163.com/#/song?id=' + target.id
  if (target.site === 'tx' && /^[a-zA-Z0-9]{8,32}$/.test(target.id) && /[a-zA-Z]/.test(target.id))
    return 'https://y.qq.com/n/ryqq/songDetail/' + target.id
  throw new Error('无法确认官网曲目编号')
}

type Track = {key:string; origins: {platform:string; songId:string; extra?:Record<string,unknown>}[]}
export function officialTrack(song?: Track | null, site?: string): OfficialTarget | undefined {
  if (!song || song.key.startsWith('local:')) return
  for (const o of song.origins) {
    if (site && o.platform !== site) continue
    if (o.platform !== 'wy' && o.platform !== 'tx') continue
    const target: OfficialTarget = { site:o.platform, id:platformId(o) }
    try { officialUrl(target); return target } catch { /* 检查下一个来源 */ }
  }
}

const hosts: Record<OfficialSite, readonly string[]> = {
  wy: ['music.163.com', 'passport.music.163.com', 'reg.163.com', 'dl.reg.163.com', 'passport.163.com'],
  tx: ['y.qq.com', 'graph.qq.com', 'xui.ptlogin2.qq.com', 'ssl.ptlogin2.qq.com',
       'ui.ptlogin2.qq.com', 'open.weixin.qq.com', 'login.weixin.qq.com', 'wx.qq.com']
}
export function allowedOfficialPage(site: OfficialSite, link: string): boolean {
  try {
    const u = new URL(link)
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts[site].includes(u.hostname)
  } catch { return false }
}
