import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { captureHumanAuthorityReference, consumeActorHumanAuthority } from '@nessie/runtime'
import { EXECUTOR_ERROR_CODES, ExecutorError } from '@nessie/executor-manage'

import { createBoundWorkerAuthorityFixture } from './uoa-human-authority.fixture.js'
import { createExecutorCommandDispatch, refreshExecutorCommandActor } from './executor-command-dispatch.js'

test('a later computer command renews its original expired receipt without changing the human source', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const world = createBoundWorkerAuthorityFixture()
  const original = await world.prepare()
  assert.equal((await consumeActorHumanAuthority(world.prisma, original)).status, 'allowed')
  const requests = world.state.requests
  t.mock.timers.tick(61_000)
  assert.equal((await consumeActorHumanAuthority(world.prisma, original)).status, 'expired')

  const refreshed = await refreshExecutorCommandActor(original)
  assert(refreshed)
  assert.deepEqual(captureHumanAuthorityReference(refreshed), captureHumanAuthorityReference(original))
  assert.equal((await consumeActorHumanAuthority(world.prisma, refreshed)).status, 'allowed')
  assert(world.state.requests > requests, 'renewal asks the original UOA authority again')
  assert.equal((await consumeActorHumanAuthority(world.prisma, original)).status, 'expired')
})

for (const refusal of ['revoked', 'unavailable', 'lost carrier'] as const) {
  test(`computer authorization renewal refuses ${refusal} authority`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    const world = createBoundWorkerAuthorityFixture()
    const original = await world.prepare()
    t.mock.timers.tick(61_000)
    if (refusal === 'revoked') world.credential.revokedAt = new Date()
    if (refusal === 'unavailable') world.state.httpStatus = 503
    const source = refusal === 'lost carrier' ? JSON.parse(JSON.stringify(original)) : original
    await assert.rejects(refreshExecutorCommandActor(source), {
      code: EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED,
    })
  })
}

test('a binding refusal before a command exists is a known failed result', async () => {
  let transactions = 0
  const prisma = { $transaction: async () => {
    transactions++
    throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'The grant was revoked.')
  } } as unknown as PrismaClient
  const dispatch = createExecutorCommandDispatch({ agentId: 'agent', runId: 'run', prisma,
    encryptionSecret: 'fixture', recordHostOutput: () => undefined, recordIdByProviderCall: new Map() })
  const outcome = await dispatch({ bindingId: 'binding', codingSessionsServer: 'coding-sessions',
    operationKey: 'mcp.call', sessionId: null, sessionProfile: null },
  'terminal_session_read', { sessionId: 'session' }, 'call')
  assert.equal(transactions, 1)
  assert.equal(outcome.kind, 'result')
  if (outcome.kind !== 'result') return
  assert.equal(outcome.result.success, false)
  assert.equal(JSON.parse(outcome.result.output).code, EXECUTOR_ERROR_CODES.BINDING_FENCED)
})

test('an ambiguous database failure is still unknown to the caller', async () => {
  const failure = new Error('Connection lost during commit')
  const prisma = { $transaction: async () => { throw failure } } as unknown as PrismaClient
  const dispatch = createExecutorCommandDispatch({ agentId: 'agent', runId: 'run', prisma,
    encryptionSecret: 'fixture', recordHostOutput: () => undefined, recordIdByProviderCall: new Map() })
  await assert.rejects(dispatch({ bindingId: 'binding', codingSessionsServer: 'coding-sessions',
    operationKey: 'mcp.call', sessionId: null, sessionProfile: null },
  'terminal_session_read', { sessionId: 'session' }, 'call'), error => error === failure)
})
