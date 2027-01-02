/** 不以短时长、MP3 格式或降质单独定性。仅对网络候选应用，时长均以毫秒计。 */
export type MediaIdentity = { providerId?: string; platform?:string; quality?: string; expectedMs?: number; hasAlternative?: boolean }

export function isNoticeName(text: string): boolean {
  let value = text.slice(0, 2048)
  try { value = decodeURIComponent(value) } catch { /* 保留未编码的部分 */ }
  return /(?:账号|帐号|账户|会员|授权|令牌|音源|服务|订阅)(?:已|已经)?(?:过期|到期|失效)|(?:account|auth|token|subscription|license|vip|api[-_]?key)[-_. ]*(?:is[-_ ]*)?(?:expired|invalid)|(?:^|[/="' ])(?:expired|expire|auth[-_]?error|过期提醒|到期提醒)\.(?:mp3|aac|m4a|flac|wav)(?:$|["'; ])/i.test(value)
}

export function noticeResponse(info: MediaIdentity, mime: string, total: number | undefined, file: string): boolean {
  if (isNoticeName(file)) return true
  if (info.expectedMs && info.expectedMs > 0 && info.expectedMs <= 15_000) return false
  // 2027-01-02 两个不同的酷我编号均收到此规格的 MPEG。只认完整资源长度，
  // 不把分片大小、降质或短曲本身当成坏音频。标有短曲时长的记录优先信任时长。
  if(info.providerId==='lx:pack-xinglan' && info.platform==='kw' && total===185_336 &&
    /^(?:audio\/(?:mpeg|mp3)|application\/octet-stream)$/i.test(mime) &&
    ((info.expectedMs??0)>=30_000 || (info.quality==='flac'&&!info.expectedMs)))return true
  // 两次实测：qdy 的 kw 请求均返回同一规格的 MPEG 提示文件。必须组合多个信号。
  return total === 101_273 && /^(?:audio\/(?:mpeg|mp3)|application\/octet-stream)$/i.test(mime) &&
    (info.providerId === 'lx:qdy' || info.providerId === 'lx:pack-feichangdao' || (info.expectedMs ?? 0) >= 30_000)
}

export function implausibleDuration(expectedMs: number | undefined, actualMs: number): boolean {
  if(!expectedMs || !Number.isFinite(expectedMs) || expectedMs<30_000 || !Number.isFinite(actualMs) || actualMs<=0)return false
  // 宽容取整和编码填充。明显只返回片段时，不能把一次解码当作整曲。
  return expectedMs-actualMs>=15_000 && actualMs<=expectedMs*0.6
}

/** 只传递可辨认的媒体类型。不把请求档位当作解码格式。 */
export function mediaFormat(mime:string,head?:Uint8Array):string|undefined {
  if(head && head.length>=4){
    if(head[0]===102 && head[1]===76 && head[2]===97 && head[3]===67)return 'FLAC'
    if(head[0]===255 && (head[1]&0xe6)===0xe2)return 'MP3'
    if(head[0]===79 && head[1]===103 && head[2]===103 && head[3]===83)return 'OGG'
    if(head[0]===73 && head[1]===68 && head[2]===51 && /mpeg|mp3/.test(mime))return 'MP3'
  }
  if(/^(?:audio|application)\/(?:x-)?flac$/.test(mime))return 'FLAC'
  if(mime==='audio/mpeg')return 'MPEG'
  if(mime==='audio/mp3')return 'MP3'
  if(mime==='audio/mp4')return 'M4A'
  if(mime==='audio/aac')return 'AAC'
  if(mime==='audio/ogg')return 'OGG'
}
