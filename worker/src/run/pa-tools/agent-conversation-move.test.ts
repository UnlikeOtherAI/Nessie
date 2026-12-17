import assert from 'node:assert/strict'
import test from 'node:test'

import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runAgentConversationMoveTool } from './agent-conversation-move.js'

/**
 * `agent_conversation_move` runs on the DM person's own live turn only. Every
 * other kind of run is refused before anything is read about the room or
 * written: the database fake answers only the two reads the turn check makes,
 * so reaching the move itself fails the test.
 */

const PERSON = '11111111-1111-4111-8111-111111111111'
const SOMEONE_ELSE = '22222222-2222-4222-8222-222222222222'
const THREAD = '33333333-3333-4333-8333-333333333333'
const MESSAGE = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'

const NOT_LIVE = /Only the person this chat is with can move its updates/

type Overrides = {
  runContext?: unknown
  interactive?: boolean
  actorType?: string
  purpose?: string
  effectiveUserId?: string
  delegationInvocationId?: string
  runRow?: { continuationOfRunId: string | null; restartOfRunId: string | null; triggerMessageId: string | null }
  resumedByUserId?: string
  author?: string
}

const contextFor = (overrides: Overrides = {}) => {
  const reads: string[] = []
  const prisma = new Proxy({
    run: { findUnique: async () => { reads.push('run'); return overrides.runRow
      ?? { continuationOfRunId: null, restartOfRunId: null, triggerMessageId: MESSAGE } } },
    message: { findMany: async () => { reads.push('message'); return [{ id: MESSAGE, threadId: THREAD, role: 'user',
      userId: overrides.author ?? PERSON, deletedAt: null, metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP } }] } },
  }, {
    get: (target, key) => {
      if (key in target) return target[key as keyof typeof target]
      throw new Error(`the refusal read prisma.${String(key)}`)
    },
  })
  const context = {
    prisma,
    agentId: '66666666-6666-4666-8666-666666666666',
    agentKind: 'shared',
    channel: { id: '77777777-7777-4777-8777-777777777777', organizationId: '88888888-8888-4888-8888-888888888888' },
    actorContext: {
      actor: { actorType: overrides.actorType ?? 'user', actorId: PERSON },
      actionContext: { requestId: RUN,
        ...(overrides.purpose ? { purpose: overrides.purpose } : {}),
        ...(overrides.effectiveUserId ? { effectiveUserId: overrides.effectiveUserId } : {}) },
    },
    run: { id: RUN, threadId: THREAD, messageId: MESSAGE, interactive: overrides.interactive ?? true,
      ...(overrides.resumedByUserId ? { resumedByUserId: overrides.resumedByUserId } : {}) },
    runContext: 'runContext' in overrides ? overrides.runContext
      : { run: { delegationInvocationId: overrides.delegationInvocationId ?? null } },
  } as unknown as BuiltinToolRuntimeContext
  return { context, reads }
}

const NOT_LIVE_RUNS: Array<[string, Overrides]> = [
  ['a run with no run context', { runContext: undefined }],
  ['a run nobody is waiting on (a trigger, a routine)', { interactive: false }],
  ['a run acting as an agent', { actorType: 'agent' }],
  ['a run with a purpose (a handoff or system work)', { purpose: 'handoff' }],
  ['a run acting for somebody else', { effectiveUserId: SOMEONE_ELSE }],
  ['a delegated run', { delegationInvocationId: '99999999-9999-4999-8999-999999999999' }],
  ['a run answering another message than its own', { runRow: { continuationOfRunId: null, restartOfRunId: null,
    triggerMessageId: SOMEONE_ELSE } }],
  ['a turn somebody else wrote', { author: SOMEONE_ELSE }],
  ['a continuation somebody else resumed', { runRow: { continuationOfRunId: RUN, restartOfRunId: null,
    triggerMessageId: MESSAGE }, resumedByUserId: SOMEONE_ELSE }],
]

for (const [name, overrides] of NOT_LIVE_RUNS) {
  test(`${name} moves nothing`, async () => {
    const { context } = contextFor(overrides)
    await assert.rejects(runAgentConversationMoveTool(context, { to: 'new' }), NOT_LIVE)
  })
}

// The control: the person's own live turn passes the turn check and goes on to read the room, which this
// fake does not hold. Without it every refusal above could pass for a reason the fake made up.
test('the person\'s own live turn gets past the turn check', async () => {
  const { context, reads } = contextFor()
  await assert.rejects(runAgentConversationMoveTool(context, { to: 'new' }), /the refusal read prisma\./)
  assert.deepEqual(reads.sort(), ['message', 'run'])
})

test('the arguments are checked before anything is read', async () => {
  const { context, reads } = contextFor()
  for (const input of [{}, { to: 'somewhere' }, { to: 'new', sources: [] }, { to: 'new', extra: true }]) {
    await assert.rejects(runAgentConversationMoveTool(context, input))
  }
  assert.deepEqual(reads, [])
})
