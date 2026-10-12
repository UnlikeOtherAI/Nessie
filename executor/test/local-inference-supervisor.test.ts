import assert from 'node:assert/strict'
import test from 'node:test'

import { LocalInferenceApiError } from '../src/local-inference-api.js'
import { startExecutorLocalInferenceSupervisor } from '../src/local-inference-supervisor.js'

const session = (heartbeat: () => Promise<void>, refused = new Promise<void>(() => undefined)) => {
  let stops = 0
  return { session: { heartbeat, refused, stop: async () => { stops += 1 } }, stops: () => stops }
}

test('local inference registration failure leaves the executor live and reconnects later', async () => {
  const state = { executorId: 'executor-1' } as never
  let enabled = false
  let heartbeats = 0
  const live = session(async () => { heartbeats += 1 })
  const connect = async () => {
    if (!enabled) throw new Error('LOCAL_HOST_UNAVAILABLE')
    return { session: live.session, state }
  }
  const local = await startExecutorLocalInferenceSupervisor('state-dir', state, connect as never)
  assert.equal(local.state, state)
  assert.equal(heartbeats, 0)
  enabled = true
  await local.supervisor.heartbeat()
  assert.equal(heartbeats, 1)
})

test('a dropped socket keeps the host; a refusal claims afresh at the next heartbeat', async () => {
  const state = { executorId: 'executor-1' } as never
  let connects = 0
  let failure: Error = new LocalInferenceApiError('LOCAL_INFERENCE_API_UNREACHABLE')
  const first = session(async () => { throw failure })
  const second = session(async () => undefined)
  const connect = async () => {
    connects += 1
    return { session: connects === 1 ? first.session : second.session, state }
  }
  const local = await startExecutorLocalInferenceSupervisor('state-dir', state, connect as never)
  await local.supervisor.heartbeat()
  assert.equal(first.stops(), 0, 'An unreachable socket reconnects by itself; generations continue.')
  failure = new LocalInferenceApiError('LOCAL_HOST_UNAVAILABLE', 404)
  await local.supervisor.heartbeat()
  assert.equal(first.stops(), 1)
  await local.supervisor.heartbeat()
  assert.equal(connects, 2)
})

test('local reconnect failure retains the latest core executor state', async () => {
  const initial = { executorId: 'first' } as never
  const latest = { executorId: 'latest' } as never
  const local = await startExecutorLocalInferenceSupervisor('state-dir', initial, async () => {
    throw new Error('LOCAL_HOST_UNAVAILABLE')
  })
  assert.equal(await local.supervisor.reconnect(latest), latest)
})
