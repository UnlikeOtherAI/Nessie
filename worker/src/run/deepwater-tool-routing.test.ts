import assert from 'node:assert/strict'
import test from 'node:test'

import { DeepWaterHandoffInvariantError, type DeepWaterHandoffGuard } from './deepwater-handoff-guard.js'
import { routeDeepWaterTool } from './deepwater-tool-routing.js'
import type { DeepWaterRunBinder } from './deepwater-run-binder.js'

const result = { output: 'Controlled routing result', raw: null, success: true }
const guard = (dispatchDeepWater: DeepWaterHandoffGuard['dispatchDeepWater'], bound = true,
  markDelivered: DeepWaterHandoffGuard['markDelivered'] = () => {}) => ({
  bound, dispatchDeepWater, markDelivered, assertCompletion: () => {},
  suppressBuiltin: async () => false, timeoutErrorFor: () => null,
})
const base = { managed: true, originalToolName: 'research_scope_get',
  toolCallId: 'logical-call', args: { id: 'research-id' } }

// These cases prove routing and delivery sequencing only. A fake sender
// cannot admit an execution or produce a persisted connector usage event.
test('a bound launcher guard and the ordinary run binder never see the same call', async () => {
  const routes: string[] = []
  const handoff = guard(async (...args) => {
    routes.push(`guard:${args[0]}:${args[1]}`)
    assert.deepEqual(args[2], base.args)
    return { result, deliveryToken: null, transportInvoked: false }
  })
  const binder: DeepWaterRunBinder = { dispatch: async (...args) => {
    routes.push(`binder:${args[0]}:${args[1]}`)
    assert.deepEqual(args[2], base.args)
    return { result, transportInvoked: false }
  } }
  const send = async () => { throw new Error('A suppressed route must not send.') }
  assert.deepEqual((await routeDeepWaterTool({ ...base, guard: handoff, binder, send })).result, result)
  assert.deepEqual((await routeDeepWaterTool({ ...base,
    guard: { ...handoff, bound: false }, binder, send })).result, result)
  assert.deepEqual(routes, ['guard:research_scope_get:logical-call', 'binder:research_scope_get:logical-call'])
})

test('an unmanaged operation always uses its own prepared sender', async () => {
  let calls = 0
  const unreachable = async () => { throw new Error('An unmanaged operation must not enter product routing.') }
  const answer = await routeDeepWaterTool({ ...base, managed: false,
    guard: guard(unreachable), binder: { dispatch: unreachable }, send: async (...args) => {
      assert.deepEqual(args, [base.toolCallId, base.args]); calls += 1; return result
    } })
  assert.equal(calls, 1); assert.deepEqual(answer, { result })
})

test('a managed operation without either routing owner still uses its prepared sender', async () => {
  let calls = 0
  assert.deepEqual(await routeDeepWaterTool({ ...base, send: async () => { calls += 1; return result } }), { result })
  assert.equal(calls, 1)
})

test('suppressed or fatal handoffs cause no prepared provider call', async () => {
  let providerCalls = 0
  const send = async () => { providerCalls += 1; return result }
  const suppressed = { ...result, success: false, output: 'Suppressed handoff' }
  assert.deepEqual(await routeDeepWaterTool({ ...base, send, guard: guard(async () => ({
    result: suppressed, deliveryToken: null, transportInvoked: false,
  })) }), { result: suppressed })
  await assert.rejects(routeDeepWaterTool({ ...base, send, guard: guard(async () => {
    throw new DeepWaterHandoffInvariantError()
  }) }), DeepWaterHandoffInvariantError)
  assert.equal(providerCalls, 0)
})

test('a successful handoff is acknowledged only after the owning loop accepts delivery', async () => {
  const token = Symbol('original-delivery')
  let acknowledgements = 0
  const answer = await routeDeepWaterTool({ ...base,
    send: async () => { throw new Error('A replayed result must not resend.') },
    guard: guard(async () => ({ result, deliveryToken: token, transportInvoked: false }), true,
      (received) => { assert.equal(received, token); acknowledgements += 1 }),
  })
  assert.equal(acknowledgements, 0)
  assert.ok(answer.acknowledgeDelivery)
  answer.acknowledgeDelivery()
  assert.equal(acknowledgements, 1)
})
