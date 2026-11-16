import assert from 'node:assert/strict'
import test from 'node:test'
import { DictationSegments } from '../../../native/dictation/transcription'
import type { DictationRequest } from '../../../native/dictation/contract'
import { DictationCapture } from './dictation-capture'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
/** Base64 for `samples` 16-bit samples. */
const pcm = (samples: number) => Buffer.alloc(samples * 2).toString('base64')
const harness = () => {
  let starts = 0, cancels = 0, foreground = true
  let start: () => Promise<void> = async () => undefined
  type Stopped = string | { tail: string; segments: number }
  let stop: () => Promise<Stopped> = async () => 'audio'
  const phases: string[] = [], failures: unknown[] = [], requests: DictationRequest[] = []
  let recognize: (request: DictationRequest) => Promise<unknown> = async (request) => {
    if (request.action === 'transcribeSegment') return { text: `segment ${requests.filter((r) => r.action === 'transcribeSegment').length}` }
    if (request.action === 'beginTranscription') return { session: '7' }
    if (request.action === 'transcribe') return { transcript: [request.prefix, request.audioBase64 ? 'tail' : ''].filter(Boolean).join(' ') }
    return {}
  }
  const request = (value: DictationRequest) => { requests.push(value); return recognize(value) }
  const owner = new DictationCapture({
    startRecording: () => { starts++; return start() },
    stopRecording: async () => {
      const value = await stop()
      return typeof value === 'string' ? { tail: value, segments: 0 } : value
    }, cancelRecording: async () => { cancels++ },
  }, () => foreground, (phase) => phases.push(phase), () => new DictationSegments(request),
  (error) => failures.push(error))
  return { owner, phases, failures, requests, starts: () => starts, cancels: () => cancels,
    background: () => { foreground = false }, start: (value: typeof start) => { start = value },
    stop: (value: typeof stop) => { stop = value }, recognize: (value: typeof recognize) => { recognize = value } }
}

test('closing or backgrounding while permission is pending never starts the microphone', async () => {
  for (const background of [false, true]) {
    const h = harness(), permission = deferred<void>()
    const pending = h.owner.start(() => permission.promise)
    if (background) h.background()
    await h.owner.cancel()
    permission.resolve()
    assert.equal(await pending, false)
    assert.equal(h.starts(), 0)
    assert.equal(h.phases.at(-1), 'idle')
  }
})
test('a permission answer outside the foreground cannot start without a lifecycle callback', async () => {
  const h = harness(), permission = deferred<void>()
  const pending = h.owner.start(() => permission.promise)
  h.background(); permission.resolve()
  assert.equal(await pending, false)
  assert.equal(h.starts(), 0)
})
test('repeated presses do not duplicate a pending native start', async () => {
  const h = harness(), started = deferred<void>()
  h.start(() => started.promise)
  const pending = h.owner.start(async () => undefined)
  await Promise.resolve()
  assert.equal(await h.owner.start(async () => undefined), false)
  assert.equal(h.starts(), 1)
  started.resolve()
  assert.equal(await pending, true)
})
test('a late native start cannot revive A or cancel the newer recording B', async () => {
  const h = harness(), started = deferred<void>()
  h.start(() => started.promise)
  const old = h.owner.start(async () => undefined)
  await Promise.resolve()
  await h.owner.cancel()
  h.start(async () => undefined)
  assert.equal(await h.owner.start(async () => undefined), true)
  started.resolve()
  assert.equal(await old, false)
  assert.equal(h.cancels(), 1)
  assert.equal(h.phases.at(-1), 'recording')
  assert.equal((await h.owner.stop())?.tail, 'audio')
})
test('cancel while native stop is pending discards its audio', async () => {
  const h = harness(), stopped = deferred<string>()
  await h.owner.start(async () => undefined)
  h.stop(() => stopped.promise)
  const pending = h.owner.stop()
  await h.owner.cancel(); stopped.resolve('stale audio')
  assert.equal(await pending, null)
})
test('a recording longer than one engine call becomes one transcript and one core session', async () => {
  const h = harness()
  h.stop(async () => ({ tail: pcm(800), segments: 2 }))
  await h.owner.start(async () => undefined)
  h.owner.segment({ audioBase64: pcm(480_000), index: 0 })
  h.owner.segment({ audioBase64: pcm(240_000), index: 1 })
  const recording = await h.owner.stop()
  assert.ok(recording)
  const result = await recording.segments.finish(recording.tail, new AbortController().signal)
  assert.equal(result.transcript, 'segment 1 segment 2 tail')
  const begins = h.requests.filter((r) => r.action === 'beginTranscription')
  assert.deepEqual(begins.map((r) => r.sampleCount), [480_000 + 240_000 + 800])
  const finals = h.requests.filter((r) => r.action === 'transcribe')
  assert.deepEqual(finals.map((r) => r.prefix), ['segment 1 segment 2'])
  assert.deepEqual(h.failures, [])
})
test('a segment that arrives while Stop is pending still counts; one after Stop is ignored', async () => {
  const h = harness(), stopped = deferred<{ tail: string; segments: number }>()
  await h.owner.start(async () => undefined)
  h.stop(() => stopped.promise)
  const pending = h.owner.stop()
  h.owner.segment({ audioBase64: pcm(240_000), index: 0 })
  stopped.resolve({ tail: '', segments: 1 })
  const recording = await pending
  h.owner.segment({ audioBase64: pcm(240_000), index: 1 })
  assert.ok(recording)
  const result = await recording.segments.finish(recording.tail, new AbortController().signal)
  assert.equal(result.transcript, 'segment 1')
  assert.equal(h.requests.filter((r) => r.action === 'transcribeSegment').length, 1)
})
test('Stop waits for a segment the native side emitted but the bridge delivered late', async () => {
  const h = harness()
  h.stop(async () => ({ tail: pcm(800), segments: 1 }))
  await h.owner.start(async () => undefined)
  const pending = h.owner.stop()
  setTimeout(() => h.owner.segment({ audioBase64: pcm(240_000), index: 0 }), 60)
  const recording = await pending
  assert.ok(recording)
  const result = await recording.segments.finish(recording.tail, new AbortController().signal)
  assert.equal(result.transcript, 'segment 1 tail')
})
test('Stop fails instead of finishing without a segment that never arrives', async () => {
  const h = harness()
  h.stop(async () => ({ tail: pcm(800), segments: 1 }))
  await h.owner.start(async () => undefined)
  await assert.rejects(h.owner.stop(), /segment/)
})
test('a missing segment or recognition that falls behind fails instead of dropping audio', async () => {
  const gap = harness()
  await gap.owner.start(async () => undefined)
  gap.owner.segment({ audioBase64: pcm(240_000), index: 1 })
  assert.equal(gap.failures.length, 1)
  const slow = harness(), never = deferred<unknown>()
  slow.recognize(() => never.promise)
  await slow.owner.start(async () => undefined)
  for (let index = 0; index < 3; index++) slow.owner.segment({ audioBase64: pcm(240_000), index })
  assert.equal(slow.failures.length, 1)
  assert.equal((slow.failures[0] as Error).message, 'busy')
})
test('cancel discards the recognized segments of that recording', async () => {
  const h = harness()
  await h.owner.start(async () => undefined)
  h.owner.segment({ audioBase64: pcm(240_000), index: 0 })
  await h.owner.cancel()
  h.stop(async () => pcm(800))
  await h.owner.start(async () => undefined)
  const recording = await h.owner.stop()
  assert.ok(recording)
  const result = await recording.segments.finish(recording.tail, new AbortController().signal)
  assert.equal(result.transcript, 'tail')
  assert.deepEqual(h.requests.filter((r) => r.action === 'beginTranscription').map((r) => r.sampleCount), [800])
})
