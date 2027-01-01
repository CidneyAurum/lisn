import fs from 'node:fs'
import path from 'node:path'
import { replaceText } from '../stateFiles'

type Action = 'load' | 'upgrade' | 'rollback'
interface Disposable { dispose(): void }

/** 脚本必须先在独立宿主内初始化。启动、升级、人工回退和禁用共享代次检查。 */
export class ScriptSlots<T extends Disposable> {
  readonly active = new Map<string, T>()
  private generation = new Map<string, number>()
  private failures = new Set<string>()

  constructor(private dir: string, private prefix = '') {}

  private name(id: string): string {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error('无效的音源标识')
    return this.prefix + id
  }
  private current(id: string): string { return path.join(this.dir, 'scripts', this.name(id) + '.js') }
  private backup(id: string): string { return path.join(this.dir, 'backup', this.name(id) + '.previous.js') }
  private previous(id: string): string | undefined {
    const backup = this.backup(id)
    if (fs.existsSync(backup)) return backup
    const dir = path.dirname(backup)
    if (!fs.existsSync(dir)) return
    const prefix = this.name(id) + '.'
    const old = fs.readdirSync(dir).filter(f => f.startsWith(prefix) && /^\d+\.js$/.test(f.slice(prefix.length))).sort().at(-1)
    return old ? path.join(dir, old) : undefined
  }
  status(id: string) {
    return { loaded: this.active.has(id), loadFailed: this.failures.has(id), canRollback: !!this.previous(id) }
  }

  disable(id: string): void {
    this.generation.set(id, (this.generation.get(id) ?? 0) + 1)
    this.active.get(id)?.dispose()
    this.active.delete(id)
    this.failures.delete(id)
  }

  async install(id: string, action: Action, fetchCode: () => Promise<string>, validate: (code: string) => Promise<T>): Promise<T> {
    const version = (this.generation.get(id) ?? 0) + 1
    this.generation.set(id, version)
    const file = this.current(id)
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    const backup = this.previous(id)
    let next: T | undefined
    let restoring = false
    const check = async (code: string) => {
      if (!code.trim() || Buffer.byteLength(code) > 2 * 1024 * 1024) throw new Error('脚本内容无效')
      return validate(code)
    }
    try {
      if (action === 'rollback' && !backup) throw new Error('没有可回退的版本')
      let code: string
      try {
        code = action === 'rollback' ? fs.readFileSync(backup!, 'utf8')
          : action === 'load' && old ? old : await fetchCode()
        next = await check(code)
      } catch (e) {
        if (action !== 'load' || !backup) throw e
        code = fs.readFileSync(backup, 'utf8')
        next = await check(code)
        restoring = true
      }
      if (this.generation.get(id) !== version) throw new Error('已取消本次音源操作')
      if (code !== old) {
        if (old && !restoring && this.active.has(id)) replaceText(this.backup(id), old)
        else if (old && (restoring || !this.active.has(id))) replaceText(file + '.preserved', old)
        replaceText(file, code)
      }
      this.active.get(id)?.dispose()
      this.active.set(id, next)
      this.failures.delete(id)
      return next
    } catch (e) {
      next?.dispose()
      if (version === this.generation.get(id) && !this.active.has(id)) this.failures.add(id)
      throw e
    }
  }
}

/** 旧宿主退役时释放定时器和它发起的网络请求。 */
export class ScriptLifetime {
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private abort = new AbortController()
  readonly signal = this.abort.signal
  private schedule = (repeat: boolean, fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    this.signal.throwIfAborted()
    if (this.timers.size >= 256) throw new Error('脚本定时器数量已达上限')
    const invoke = () => {
      if (!repeat) this.timers.delete(timer)
      if (!this.signal.aborted) fn(...args)
    }
    const timer = repeat ? setInterval(invoke, Math.max(16, ms ?? 0)) : setTimeout(invoke, ms)
    this.timers.add(timer)
    return timer
  }
  private clear = (timer: ReturnType<typeof setTimeout>) => {
    if (this.timers.delete(timer)) clearTimeout(timer)
  }
  readonly bindings = {
    setTimeout: this.schedule.bind(null, false), clearTimeout: this.clear,
    setInterval: this.schedule.bind(null, true), clearInterval: this.clear
  }
  dispose(): void {
    this.abort.abort()
    this.timers.forEach(timer => clearTimeout(timer))
    this.timers.clear()
  }
}
