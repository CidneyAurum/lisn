import lxList from './lx-catalog.json'
import mfList from './musicfree-subscription.json'

/** 内置 LX 目录的维护状态。保留配置与备份，不再初始化下架/归档的入口。 */
export const retired = new Map([
  ['lx:ikun', '已归档 · 官方目录标记服务不可用'],
  ['lx:sixyin', '已归档 · 官网失效'],
  ['lx:lx', '安全下架 · 不再运行此脚本']
])

export function blockedScriptURL(value: string): boolean {
  const url = value.toLowerCase()
  return /pdone\/lx-music-source(?:@[^/]+)?\/(?:[^/]+\/)?(?:archive\/)?(?:lx|ikun|sixin|sixyin)\//.test(url)
}

/** 这些预设使用同一服务。只调整自动候选顺序，不合并用户自定义模板。 */
export function backendFor(provider: string): string {
  return /^(lx:huibq|mf:xiao(wo|gou|qiu|yun|mi))$/.test(provider) ? 'huibq' : provider
}

/** 0.1.10 以前分发的内置项。导入的自定义 ID 和 HTTP 模板不属于内置清单。 */
const oldLx = new Set(['huibq','qdy','changqing','huanyin','flower','grass','juhe'])
const oldMf = new Set(['xiaowo','xiaogou','xiaoqiu','xiaoyun','xiaomi'])
export function excludedPreset(id: string) {
  if (retired.has(id) || id === 'gd') return true
  if (id.startsWith('lx:pack-')) return !lxList.some(row => 'lx:' + row.id === id)
  if (id.startsWith('mf:sub-') || id.startsWith('mf:extra-')) return !mfList.plugins.some(row => 'mf:' + row.id === id)
  return (id.startsWith('lx:') && oldLx.has(id.slice(3))) || (id.startsWith('mf:') && oldMf.has(id.slice(3)))
}

export const metadataPreset = (id: string) => mfList.plugins.some(row => 'mf:' + row.id === id)
export const invalidPlaybackPin = (id: string) => excludedPreset(id) || metadataPreset(id)
