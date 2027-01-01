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
