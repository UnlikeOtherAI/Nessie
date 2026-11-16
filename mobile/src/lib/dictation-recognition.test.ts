import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { DictationRecognition } from './dictation-recognition'
import { listenForKeyboardRecognition } from './keyboard-recognition'
import { transcribeWithCancellation } from '../../../native/dictation/transcription'
import type { DictationRequest } from '../../../native/dictation/contract'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

for (const owner of ['composer', 'host', 'phone keyboard']) {
  test(`${owner}: cancellation during recognition invalidates its core token before persistence`, async () => {
    const audio = deferred<string>()
    let active = ''
    const retained: string[] = []
    const request = async ({ action, session }: DictationRequest) => {
      if (action === 'beginTranscription') { active = '1'; return { session: active } }
      if (action === 'cancelTranscription') { if (active === session) active = ''; return {} }
      const text = await audio.promise
      if (active !== session) throw new Error('cancelled')
      retained.push(text)
      return { transcript: text }
    }
    const controller = new AbortController()
    const pending = transcribeWithCancellation(request, 'AAA=', controller.signal)
    await tick()
    controller.abort()
    active = 'new-owner'
    audio.resolve('must not persist or sync')
    await assert.rejects(pending, /cancelled/u)
    assert.deepEqual(retained, [])
    assert.equal(active, 'new-owner')
  })
}

test('cancellation while begin is pending cancels only the admitted token and never starts recognition', async () => {
  const admission = deferred<{ session: string }>()
  const calls: DictationRequest[] = []
  const controller = new AbortController()
  const pending = transcribeWithCancellation(async (request) => {
    calls.push(request)
    return request.action === 'beginTranscription' ? admission.promise : {}
  }, 'AAA=', controller.signal)
  controller.abort()
  admission.resolve({ session: '2' })
  await assert.rejects(pending, /cancelled/u)
  assert.deepEqual(calls.map(({ action }) => action), ['beginTranscription', 'cancelTranscription'])
  assert.equal(calls[1].session, '2')
})

test('decoder cancellation is scoped and holds the engine until native work settles', async () => {
  const audio = deferred<string>()
  const work = new DictationRecognition(() => undefined, async () => undefined)
  const pending = work.run('one', () => audio.promise)
  work.cancel('other')
  assert.equal(work.busy, true)
  await assert.rejects(work.run('two', async () => 'overlap'), /busy/u)
  work.cancel('one')
  await assert.rejects(pending, /cancelled/u)
  assert.equal(work.busy, true)
  audio.resolve('discard')
  await tick()
  assert.equal(await work.run('two', async () => 'next'), 'next')
})

test('timeout exposes recovery and never overlaps a stalled decoder or its reload', async () => {
  const audio = deferred<string>()
  const reload = deferred<void>()
  let blocked = 0
  let recovered = 0
  const work = new DictationRecognition(() => { blocked++ }, async () => { recovered++; await reload.promise }, 10)
  const pending = work.run('one', () => audio.promise)
  await assert.rejects(pending, /recognition_timeout/u)
  assert.equal(blocked, 1)
  assert.equal(recovered, 0)
  await assert.rejects(work.run('two', async () => 'unsafe'), /busy/u)
  audio.resolve('late')
  await tick()
  assert.equal(recovered, 1)
  assert.equal(work.busy, true)
  reload.resolve()
  await tick()
  assert.equal(await work.run('two', async () => 'recovered'), 'recovered')
})

test('native timeout event traverses the production JavaScript keyboard listener', {
  skip: !process.env.DICTATION_NATIVE_EVENTS && 'Run the Apple timeout integration harness for native event evidence',
}, async () => {
  const trace = JSON.parse(readFileSync(process.env.DICTATION_NATIVE_EVENTS!, 'utf8')) as {
    event: string; data: { id: string; audioBase64: string; timedOut: boolean }
  }[]
  const timeout = trace.find(({ event, data }) => event === 'keyboardAudioCancelled' && data.timedOut)
  assert.ok(timeout)
  const audioEvent = trace.find(({ event, data }) => event === 'keyboardAudio' && data.id === timeout.data.id)
  assert.ok(audioEvent)
  const listeners = new Map<string, (data: unknown) => void>()
  // The fake replays recorded native payloads, so it stores listeners by event name only.
  const events = { addListener: (name: string, listener: (data: never) => void) => {
    listeners.set(name, listener as (data: unknown) => void)
    return { remove: () => { listeners.delete(name) } }
  } } as Parameters<typeof listenForKeyboardRecognition>[0]
  const audio = deferred<string>()
  const completed: boolean[] = []
  let recovered = false
  const work = new DictationRecognition(() => undefined, async () => { recovered = true })
  const remove = listenForKeyboardRecognition(events, work, () => audio.promise,
    async (_id, _text, failed) => { completed.push(failed) })
  listeners.get(audioEvent.event)!(audioEvent.data)
  listeners.get(timeout.event)!(timeout.data)
  await tick()
  assert.deepEqual(completed, [true])
  assert.equal(work.busy, true)
  audio.resolve('too late')
  await tick()
  assert.equal(recovered, true)
  assert.equal(work.busy, false)
  assert.deepEqual(completed, [true])
  remove()
})
