/** 不以短时长、MP3 格式或降质单独定性。仅对网络候选应用，时长均以毫秒计。 */
export type MediaIdentity = { providerId?: string; quality?: string; expectedMs?: number; hasAlternative?: boolean }

export function isNoticeName(text: string): boolean {
  let value = text.slice(0, 2048)
  try { value = decodeURIComponent(value) } catch { /* 保留未编码的部分 */ }
  return /(?:账号|帐号|账户|会员|授权|令牌|音源|服务|订阅)(?:已|已经)?(?:过期|到期|失效)|(?:account|auth|token|subscription|license|vip|api[-_]?key)[-_. ]*(?:is[-_ ]*)?(?:expired|invalid)|(?:^|[/="' ])(?:expired|expire|auth[-_]?error|过期提醒|到期提醒)\.(?:mp3|aac|m4a|flac|wav)(?:$|["'; ])/i.test(value)
}

export function noticeResponse(info: MediaIdentity, mime: string, total: number | undefined, file: string): boolean {
  if (isNoticeName(file)) return true
  if (info.expectedMs && info.expectedMs > 0 && info.expectedMs <= 15_000) return false
  // 两次实测：qdy 的 kw 请求均返回同一规格的 MPEG 提示文件。必须组合多个信号。
  return total === 101_273 && /^(?:audio\/(?:mpeg|mp3)|application\/octet-stream)$/i.test(mime) &&
    (info.providerId === 'lx:qdy' || info.providerId === 'lx:pack-feichangdao' || (info.expectedMs ?? 0) >= 30_000)
}

export function implausibleDuration(expectedMs: number | undefined, actualMs: number): boolean {
  return Number.isFinite(expectedMs) && (expectedMs ?? 0) >= 30_000 && Number.isFinite(actualMs) &&
    actualMs > 0 && actualMs <= 15_000 && actualMs * 4 < expectedMs!
}
