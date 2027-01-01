import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

/** 同目录替换避免跨卷复制。只有写入、刷盘都完成后，读者才会看到新内容。 */
export function replaceText(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = path.join(path.dirname(file), '.' + path.basename(file) + '.' + randomUUID() + '.new')
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try {
    try { fs.writeFileSync(fd, text, 'utf8'); fs.fsyncSync(fd) }
    finally { fs.closeSync(fd) }
    fs.renameSync(tmp, file)
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
  }
}

const valid = (raw: string, key?: string) => {
  const value = JSON.parse(raw)
  if (!value || Array.isArray(value) || typeof value !== 'object' || (key && !Array.isArray(value[key]))) {
    throw new Error('本地数据结构异常')
  }
  return value
}

export function readState<T>(file: string, key?: string): T | undefined {
  for (const name of [file, file + '.previous', file + '.original']) {
    if (!fs.existsSync(name)) continue
    try { return valid(fs.readFileSync(name, 'utf8'), key) as T }
    catch { /* 损坏数据保存在原位置，直到有新版本可供替换。 */ }
  }
  return undefined
}

/** 兼容旧版顶层字段。升级前快照保留一份，滚动备份仅保留上一份可解析数据。 */
export function writeState(file: string, value: object, key?: string): void {
  const next = JSON.stringify({ ...value, schemaVersion: 1 }, null, 2)
  valid(next, key)
  if (fs.existsSync(file)) {
    const previous = fs.readFileSync(file, 'utf8')
    if (previous === next) return
    let intact = true
    try { valid(previous, key) } catch { intact = false }
    if (intact) {
      if (!fs.existsSync(file + '.original')) replaceText(file + '.original', previous)
      replaceText(file + '.previous', previous)
    } else {
      replaceText(file + '.damaged-' + Date.now() + '-' + randomUUID(), previous)
    }
  }
  replaceText(file, next)
}

export function libraryPath(folder: string, file: string): string {
  if (!/\.(mp3|flac)$/i.test(file)) throw new Error('不支持的文件格式')
  const resolved = fs.realpathSync(file)
  if (path.dirname(resolved) !== fs.realpathSync(folder) || !fs.statSync(resolved).isFile()) {
    throw new Error('请在当前音乐库中选择本地文件')
  }
  return resolved
}
