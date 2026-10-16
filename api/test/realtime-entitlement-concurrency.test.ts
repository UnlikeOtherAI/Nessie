import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { WsEventMessage } from '@nessie/runtime'
import { parseOrganizationId, parseUserId, type WsScope } from '@nessie/schemas'
import { createWsNotificationDelivery } from '../src/realtime/notification-delivery.js'
import { createEntitlementGate, REALTIME_ENTITLEMENT_TTL_MS } from '../src/realtime/delivery-entitlements.js'

const organizationId = parseOrganizationId('70000000-0000-4000-8000-000000000701')
const userId = parseUserId('70000000-0000-4000-8000-000000000702')
const teamId = '70000000-0000-4000-8000-000000000703'
const scopes: WsScope[] = [{ kind: 'user', organizationId, userId }]
const message: WsEventMessage = { type: 'event', event: 'alert.read', data: { userId, alertIds: [] },
  ts: new Date(0).toISOString() }
const deferred = () => {
  let resolve!: () => void
  return { promise: new Promise<void>((done) => { resolve = done }), release: () => resolve() }
}

// Controlled declared collaborators only, not session/UOA/SQL authority proof.
test('concurrent WS delivery shares one held team question but checks executor custody for every event', async () => {
  const hold = deferred()
  const entered = deferred()
  let teamChecks = 0
  let executorChecks = 0
  let sent = 0
  const delivery = createWsNotificationDelivery({ entitlements: {
    canAccessTeamEvent: async () => { teamChecks += 1; entered.release(); await hold.promise; return true },
    canAccessExecutorEvent: async () => { executorChecks += 1; return true },
  } })
  delivery.wsConnections.add({ organizationId, userId, teamId, scopes, close: () => undefined,
    send: () => { sent += 1 } })
  const status: WsEventMessage = { ...message, event: 'executor.status.changed',
    data: { executorId: randomUUID(), status: 'online', lastSeenAt: null, statusDetail: null,
      updatedAt: new Date(0).toISOString(), removed: false } }
  const pending = Array.from({ length: 20 }, () => delivery.deliverNotification({ kind: 'ws', message: status, scopes }))
  await entered.promise
  try {
    assert.equal(teamChecks, 1, 'concurrent notifications of one connection must not multiply the same fresh UOA question')
    assert.equal(executorChecks, 0)
  } finally { hold.release(); await Promise.all(pending) }
  assert.equal(sent, 20)
  assert.equal(executorChecks, 20, 'pending team sharing must not cache direct executor custody')
})

test('pending entitlement questions remain independent by key and failed questions retry', async () => {
  const a = deferred()
  const b = deferred()
  const enteredA = deferred()
  const enteredB = deferred()
  const questions: string[] = []
  const gate = createEntitlementGate(async (key) => {
    questions.push(key)
    if (key === 'a') { enteredA.release(); await a.promise }
    else { enteredB.release(); await b.promise }
    return true
  })
  const first = gate('a')
  let secondSettled = false
  const second = gate('b').then((value) => { secondSettled = true; return value })
  await Promise.all([enteredA.promise, enteredB.promise])
  assert.deepEqual(questions, ['a', 'b'])
  a.release()
  assert.equal(await first, true)
  assert.equal(secondSettled, false, 'one key must not release a different pending authority question')
  b.release()
  assert.equal(await second, true)

  let reject!: (error: Error) => void
  const failure = new Promise<void>((_resolve, fail) => { reject = fail })
  const entered = deferred()
  let failing = true
  let attempts = 0
  const retry = createEntitlementGate(async () => {
    attempts += 1
    if (failing) { entered.release(); await failure }
    return true
  })
  const pending = [retry('same'), retry('same')]
  await entered.promise
  reject(new Error('controlled authority transport failure'))
  const outcomes = await Promise.allSettled(pending)
  assert.ok(outcomes.every((outcome) => outcome.status === 'rejected'))
  assert.equal(attempts, 1, 'concurrent callers share failure, not separate authority requests')
  failing = false
  assert.equal(await retry('same'), true)
  assert.equal(attempts, 2, 'a rejected question cannot poison the retry window')
})

test('issuance expiry starts a new question and an older held result cannot replace its verdict', async () => {
  const hold = deferred()
  const entered = deferred()
  let now = 0
  let attempts = 0
  const gate = createEntitlementGate(async () => {
    attempts += 1
    if (attempts === 1) { entered.release(); await hold.promise; return true }
    return false
  }, { now: () => now })
  const prior = gate('same')
  await entered.promise
  now = REALTIME_ENTITLEMENT_TTL_MS + 1
  assert.equal(await gate('same'), false, 'expired in-flight work cannot block a fresh authority question')
  hold.release()
  assert.equal(await prior, false, 'an issuance-expired result is no longer proof for delivery')
  assert.equal(await gate('same'), false)
  assert.equal(attempts, 2, 'late old completion cannot overwrite the newer negative receipt')
})

test('retired concurrent WS deliveries write nothing after their shared team question settles', async () => {
  const hold = deferred()
  const entered = deferred()
  let teamChecks = 0
  const delivery = createWsNotificationDelivery({ entitlements: {
    canAccessTeamEvent: async () => { teamChecks += 1; entered.release(); await hold.promise; return true },
  } })
  const connection = { organizationId, userId, teamId, scopes, close: () => undefined,
    send: () => assert.fail('retired shared verdict must never write') }
  delivery.wsConnections.add(connection)
  const pending = Array.from({ length: 20 }, () => delivery.deliverNotification({ kind: 'ws', message, scopes }))
  await entered.promise
  delivery.disposeConnection(connection)
  hold.release()
  await Promise.all(pending)
  assert.equal(teamChecks, 1)
})

test('an expired held positive answer refuses delivery without any replacement question', async () => {
  const hold = deferred()
  const entered = deferred()
  let now = 0
  let attempts = 0
  const gate = createEntitlementGate(async () => {
    attempts += 1
    entered.release()
    await hold.promise
    return true
  }, { now: () => now })
  const prior = gate('same')
  await entered.promise
  now = REALTIME_ENTITLEMENT_TTL_MS
  hold.release()
  assert.equal(await prior, false, 'issuance expiry alone retires the original positive proof')
  assert.equal(attempts, 1, 'no newer question or cache replacement caused this refusal')
  assert.equal(await gate('same'), true, 'the next event may obtain a genuinely fresh question')
  assert.equal(attempts, 2)
})

test('an older rejected question cannot evict a newer verdict inside its issuance window', async () => {
  let reject!: (error: Error) => void
  const failure = new Promise<void>((_resolve, fail) => { reject = fail })
  const entered = deferred()
  let now = 0
  let attempts = 0
  const gate = createEntitlementGate(async () => {
    attempts += 1
    if (attempts === 1) { entered.release(); await failure }
    return attempts === 2
  }, { now: () => now })
  const prior = gate('same')
  const rejected = assert.rejects(prior, { message: 'controlled older authority failure' })
  await entered.promise
  now = REALTIME_ENTITLEMENT_TTL_MS
  assert.equal(await gate('same'), true)
  reject(new Error('controlled older authority failure'))
  await rejected
  assert.equal(await gate('same'), true, 'an old rejection cannot retire the newer positive receipt')
  assert.equal(attempts, 2, 'the still-current verdict remains shared after the old rejection')
})

