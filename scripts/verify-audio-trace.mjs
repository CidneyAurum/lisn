// 只读复核落盘的结果。用同一前缀关联播放事件、结果行和宿主退出状态。
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

export function verifyAudioTrace(events, report, status) {
  const one = type => {
    const matches = events.filter(e => e.event === type)
    assert.equal(matches.length, 1, '缺少或重复的事件 ' + type)
    return matches[0]
  }
  const launch = one('launch')
  const finish = one('finish')
  assert.equal(events[0], launch)
  assert.ok(Number.isInteger(launch.duration) && launch.duration >= 0)
  assert.equal(finish.code, 0)
  assert.equal(report.code, 0)
  for (const type of ['process-exit', 'app-exit']) {
    const exit = one(type)
    assert.equal(exit.code, 0, type)
    assert.ok(events.indexOf(exit) > events.indexOf(finish))
  }
  assert.ok(!events.some(e => ['uncaught', 'renderer-exit'].includes(e.event) ||
    (e.event === 'child-exit' && e.reason !== 'clean-exit')), '检测到异常退出')
  const host = status.match(/^pid=(\d+) exit=0 end=\S+$/m)
  assert.equal(Number(host?.[1]), launch.pid, '宿主进程记录不匹配')
  assert.ok(report.interrupted && report.resumedRanges.includes(16000))
  const starts = [...report.localHttp.samplesMs].sort((a, b) => a - b)
  assert.equal(starts.length, 20)
  assert.equal(report.localHttp.count, starts.length)
  assert.ok(starts.every(ms => Number.isFinite(ms) && ms >= 0))
  assert.equal(starts[18], report.localHttp.p95)
  assert.ok(starts[18] < 5000, '受控起播超出五秒')
  const samples = events.filter(e => e.event === 'sample')
  const result = { archive: launch.archive, p95: starts[18], samples: samples.length }
  if (report.signals) {
    assert.deepEqual(report.signals.map(x => x.expected), [440, 660])
    for (const { expected, hz, rms } of report.signals) {
      assert.ok(Number.isFinite(rms) && rms > 0.0002 && Math.abs(hz - expected) <= 10, '测试音信号不符')
    }
    result.signals = report.signals
  }
  if (!launch.duration) {
    assert.equal(samples.length, 0)
    return result
  }
  const begin = one('soak-start')
  let previous = begin
  let wraps = 0
  let maxInterval = 0
  assert.ok(samples.length > 0 && events.indexOf(begin) < events.indexOf(samples[0]))
  assert.ok(events.indexOf(samples.at(-1)) < events.indexOf(finish))
  for (const [i, sample] of samples.entries()) {
    assert.equal(sample.samples, i + 1)
    assert.equal(sample.stage, 'playing')
    const loop = previous.at > 175 && sample.at < 12
    if (loop) wraps++
    assert.ok(Number.isFinite(sample.at) && sample.at >= 0 && (sample.at > previous.at || loop), '进度停滞或回退 #' + sample.samples)
    assert.equal(sample.wraps, wraps)
    assert.ok(Number.isFinite(sample.decoded) && sample.decoded > previous.decoded, '解码停滞 #' + sample.samples)
    const interval = Date.parse(sample.time) - Date.parse(previous.time)
    assert.ok(interval > 0 && sample.seconds > (previous.seconds ?? 0), '采样时间不连续')
    maxInterval = Math.max(interval, maxInterval)
    previous = sample
  }
  assert.ok(previous.seconds >= launch.duration && finish.seconds >= previous.seconds)
  assert.ok(Date.parse(previous.time) - Date.parse(begin.time) >= launch.duration * 1000 - 100)
  assert.equal(report.continuousSeconds, finish.seconds)
  assert.equal(report.checks, samples.length)
  assert.equal(report.loops, wraps)
  return { ...result, seconds: finish.seconds, wraps, maxIntervalMs: maxInterval, decoded: previous.decoded }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const prefix = process.argv[2]?.replace(/\.(events\.jsonl|log|status)$/, '')
  assert.ok(prefix, '请指定测试日志路径')
  const read = ext => readFileSync(prefix + ext, 'utf8').replace(/^\uFEFF/, '').trim()
  const events = read('.events.jsonl').split(/\r?\n/).map(line => JSON.parse(line))
  const rows = read('.log').split(/\r?\n/).filter(line => line.startsWith('RESULT '))
  assert.equal(rows.length, 1, '缺少或重复的结果行')
  console.log(JSON.stringify(verifyAudioTrace(events, JSON.parse(rows[0].slice(7)), read('.status'))))
}
