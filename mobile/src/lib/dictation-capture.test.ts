import assert from 'node:assert/strict'
import test from 'node:test'
import { DictationCapture } from './dictation-capture'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
const harness = () => {
  let starts = 0, cancels = 0, foreground = true
  let start: () => Promise<void> = async () => undefined
  let stop: () => Promise<string> = async () => 'audio'
  const phases: string[] = []
  const owner = new DictationCapture({
    startRecording: () => { starts++; return start() },
    stopRecording: () => stop(), cancelRecording: async () => { cancels++ },
  }, () => foreground, (phase) => phases.push(phase))
  return { owner, phases, starts: () => starts, cancels: () => cancels,
    background: () => { foreground = false }, start: (value: typeof start) => { start = value },
    stop: (value: typeof stop) => { stop = value } }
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
  assert.equal(await h.owner.stop(), 'audio')
})
test('cancel while native stop is pending discards its audio', async () => {
  const h = harness(), stopped = deferred<string>()
  await h.owner.start(async () => undefined)
  h.stop(() => stopped.promise)
  const pending = h.owner.stop()
  await h.owner.cancel(); stopped.resolve('stale audio')
  assert.equal(await pending, null)
})
