import assert from 'node:assert/strict'
import test from 'node:test'
import { DictationEngineLifetime } from './dictation-engine-lifetime'

const fixture = () => {
  const events: string[] = []
  const engine = new DictationEngineLifetime(async () => {
    events.push('load')
    return {
      transcribe: async () => 'text',
      destroy: async () => { events.push('destroy') },
    }
  }, 90_000)
  return { engine, events }
}

test('no load at rest, one decoder across segments and a fresh decoder after idle', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { engine, events } = fixture()
  const speak = () => engine.use((decoder) => decoder.transcribe('AA=='))
  assert.deepEqual([...events], [])
  await speak()
  t.mock.timers.tick(89_999)
  await speak()
  t.mock.timers.tick(89_999)
  assert.deepEqual([...events], ['load'])
  t.mock.timers.tick(1)
  assert.equal(await speak(), 'text')
  assert.deepEqual(events, ['load', 'destroy', 'load'])
  await engine.release()
})

test('an iOS memory warning during a cold load waits for the last user', async () => {
  const { engine, events } = fixture()
  const pending = engine.use(async () => { events.push('transcribe') })
  await engine.release()
  await pending
  assert.deepEqual(events, ['load', 'transcribe', 'destroy'])
})

test('keyboard expiry restores idle eviction, including after background recording', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { engine, events } = fixture()
  engine.pinKeyboard(true)
  await engine.use(async () => undefined)
  t.mock.timers.tick(300_000)
  assert.deepEqual([...events], ['load'])
  engine.pinKeyboard(false)
  t.mock.timers.tick(90_000)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(events, ['load', 'destroy'])
})
