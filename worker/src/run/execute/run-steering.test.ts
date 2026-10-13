import assert from 'node:assert/strict'
import test from 'node:test'

import { AGENT_REMINDER_PURPOSE, type RunExecuteJobPayload } from '@nessie/schemas'

import { steeringRequesterOf } from './run-steering.js'
import type { RunContext } from './types.js'

// Whom a run takes steers from mid-run (docs/standards/tech-and-run-budgets.md
// → "A message reaches a working run"). Decided once, from structure only; the
// database half — the candidates and the claim — is
// `worker/test/db/run-steering*.test.ts` and `packages/db/test/thread-steering.test.ts`.

const PERSON = '00000000-0000-4000-8000-0000000000a1'
const ROOT = '00000000-0000-4000-8000-0000000000b1'

const payloadOf = (over: {
  actorType?: 'agent' | 'user'
  interactive?: boolean
  purpose?: string
} = {}): RunExecuteJobPayload => ({
  actorContext: {
    actor: { actorId: PERSON, actorType: over.actorType ?? 'user', roles: ['member'] },
    actionContext: { requestId: 'request-1', ...(over.purpose ? { purpose: over.purpose } : {}) },
    tenant: { organizationId: '00000000-0000-4000-8000-0000000000c1' },
  },
  interactive: over.interactive ?? true,
}) as unknown as RunExecuteJobPayload

const contextOf = (over: { delegated?: boolean; replyRootMessageId?: string } = {}): RunContext => ({
  run: {
    delegationInvocationId: over.delegated ? 'invocation-1' : null,
    delegationRootRunId: null,
  },
  ...(over.replyRootMessageId ? { replyRootMessageId: over.replyRootMessageId } : {}),
}) as unknown as RunContext

test('a live person\'s run takes steers whether it answers in the main chat or in a reply thread', () => {
  assert.equal(steeringRequesterOf(payloadOf(), contextOf(), false), PERSON)
  assert.equal(steeringRequesterOf(payloadOf(), contextOf({ replyRootMessageId: ROOT }), false), PERSON,
    'a threaded run\'s exchange is its thread')
})

test('a run with no live person behind it takes nothing mid-run', () => {
  const threaded = contextOf({ replyRootMessageId: ROOT })
  assert.equal(steeringRequesterOf(payloadOf(), threaded, true), null, 'a DeepWater hand-off')
  assert.equal(steeringRequesterOf(payloadOf({ interactive: false }), threaded, false), null, 'automation')
  assert.equal(steeringRequesterOf(payloadOf({ actorType: 'agent' }), threaded, false), null, 'an agent as actor')
  assert.equal(steeringRequesterOf(payloadOf({ purpose: AGENT_REMINDER_PURPOSE }), threaded, false), null,
    'a row that drains alone')
  assert.equal(steeringRequesterOf(payloadOf(), contextOf({ delegated: true, replyRootMessageId: ROOT }), false), null,
    'delegated work')
})
