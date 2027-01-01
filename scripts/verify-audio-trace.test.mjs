import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verifyAudioTrace } from './verify-audio-trace.mjs'

function trace() {
  const events = [
    { event: 'launch', pid: 42, duration: 10, archive: true },
    { event: 'soak-start', time: '2027-01-01T00:00:00Z', at: 179, decoded: 100 },
    { event: 'sample', time: '2027-01-01T00:00:05Z', samples: 1, wraps: 0, seconds: 5, at: 184, decoded: 200, stage: 'playing' },
    { event: 'sample', time: '2027-01-01T00:00:10Z', samples: 2, wraps: 1, seconds: 10, at: 3, decoded: 300, stage: 'playing' },
    { event: 'finish', code: 0, seconds: 10 },
    { event: 'process-exit', code: 0 },
    { event: 'app-exit', code: 0 }
  ]
  const report = {
    code: 0, continuousSeconds: 10, checks: 2, loops: 1, interrupted: true, resumedRanges: [16000],
    localHttp: { samplesMs: Array(20).fill(500), count: 20, p95: 500 }
  }
  return { events, report, verify: () => verifyAudioTrace(events, report, 'pid=42 exit=0 end=2027-01-01T00:00:10Z') }
}

test('真实循环与解码推进可通过离线复核', () => {
  assert.deepEqual(trace().verify(), { archive: true, p95: 500, samples: 2, seconds: 10, wraps: 1, maxIntervalMs: 5000, decoded: 300 })
})
test('缺少退出状态、过程崩溃或样本丢失不能视作通过', () => {
  for (const mutate of [e => e.pop(), e => e.push({ event: 'uncaught' }), e => e.splice(2, 1), e => { e[5].code = 1 }]) {
    const { events, verify } = trace()
    mutate(events)
    assert.throws(verify)
  }
})
test('进度走动但解码没有增加或进度意外回退时失败', () => {
  const a = trace()
  a.events[3].decoded = 200
  assert.throws(a.verify)
  const b = trace()
  b.events[2].at = 178
  assert.throws(b.verify)
})
test('重新计算起播分位数并检查长测覆盖时长', () => {
  const a = trace()
  a.report.localHttp.samplesMs.fill(6000, 18)
  assert.throws(a.verify)
  const b = trace()
  b.events[0].duration = 7200
  assert.throws(b.verify)
})
test('静音数据或两段相同频率不能当成正确的 MP3 和 FLAC 信号', () => {
  const { verify, report } = trace()
  report.signals = [{ expected: 440, hz: 440, rms: 0.007 }, { expected: 660, hz: 440, rms: 0.007 }]
  assert.throws(verify)
  report.signals[1].hz = 661
  report.signals[1].rms = 0
  assert.throws(verify)
  report.signals[1].rms = 0.007
  assert.deepEqual(verify().signals, report.signals)
})
