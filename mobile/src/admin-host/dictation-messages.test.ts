import assert from 'node:assert/strict'
import test from 'node:test'
import { answerDictation } from './dictation-messages'

test('a hosted screen reads and changes the dictation of this device', async () => {
  const asked: unknown[] = []
  const dictate = (request: unknown) => {
    asked.push(request)
    return Promise.resolve({ phase: 'ready' })
  }
  assert.deepEqual(await answerDictation({ type: 'nessie:dictation', id: 'one', action: 'status' }, dictate),
    { id: 'one', value: { phase: 'ready' } })
  await answerDictation({ id: 'two', action: 'enable', enabled: false }, dictate)
  await answerDictation({ id: 'three', action: 'remove' }, dictate)
  assert.deepEqual(asked, [{ action: 'status' }, { action: 'enable', enabled: false }, { action: 'remove' }])
})

test('every question gets an answer, also when it failed', async () => {
  assert.deepEqual(await answerDictation({ id: 'one', action: 'download' }, () => Promise.reject(new Error('busy'))),
    { id: 'one', error: 'runtime' })
})

test('what was dictated is not handed to a hosted screen', async () => {
  let asked = 0
  const dictate = () => {
    asked += 1
    return Promise.resolve([])
  }
  for (const action of ['history', 'transcribe', 'token', undefined]) {
    assert.deepEqual(await answerDictation({ id: 'one', action }, dictate), { id: 'one', error: 'runtime' })
  }
  assert.equal(asked, 0)
})
