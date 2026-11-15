import assert from 'node:assert/strict'
import test from 'node:test'
import { DictationRecognition } from './dictation-recognition'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

test('cancelling recognition invalidates the core token before history completion', async () => {
  const audio = deferred<string>()
  const started = deferred<void>()
  const calls: string[] = []
  const work = new DictationRecognition(async (action, value) => { calls.push(action); return { session: '1', transcript: value } })
  const pending = work.run(16000, () => { started.resolve(); return audio.promise })
  await started.promise
  await work.cancel()
  audio.resolve('must not reach history')
  await assert.rejects(pending, /cancelled/u)
  assert.ok(calls.includes('cancel'))
  assert.ok(!calls.includes('complete'))
  assert.equal(await work.run(16000, async () => 'next dictation'), 'next dictation')
})

test('cancelling pending admission does not begin recognition', async () => {
  const admission = deferred<{ session: string }>()
  const calls: string[] = []
  const work = new DictationRecognition(async (action) => {
    calls.push(action)
    return action === 'begin' ? admission.promise : undefined
  })
  let recognized = false
  const pending = work.run(16000, async () => { recognized = true; return 'late' })
  await work.cancel()
  admission.resolve({ session: '2' })
  await assert.rejects(pending, /cancelled/u)
  assert.equal(recognized, false)
  assert.deepEqual(calls, ['begin', 'cancel'])
})

test('serializes inference and releases admission after a provider failure', async () => {
  const audio = deferred<string>()
  const work = new DictationRecognition(async (_action, value) => ({ session: '3', transcript: value }))
  const pending = work.run(16000, () => audio.promise)
  await assert.rejects(work.run(16000, async () => 'overlap'), /busy/u)
  audio.resolve('first')
  assert.equal(await pending, 'first')
  await assert.rejects(work.run(16000, async () => { throw new Error('engine failure') }), /engine failure/u)
  assert.equal(await work.run(16000, async () => 'recovered'), 'recovered')
})


test('returns the core-corrected transcript used by retained history', async () => {
  const work = new DictationRecognition(async (action) => action === 'begin'
    ? { session: '4' } : { transcript: 'Nessie' })
  assert.equal(await work.run(16000, async () => 'nessy'), 'Nessie')
})
