import assert from 'node:assert/strict'
import test from 'node:test'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { enqueueInteractiveReplyPush } from './reply-push.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const USER_ID = '00000000-0000-4000-8000-000000000001'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000002'
const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000003'
const THREAD_ID = '00000000-0000-4000-8000-000000000004'
const MESSAGE_ID = '00000000-0000-4000-8000-000000000005'
const ROOT_MESSAGE_ID = '00000000-0000-4000-8000-000000000006'

const context = {
  agent: { name: 'Hardware Watch' },
  channel: { id: CHANNEL_ID, organizationId: ORGANIZATION_ID },
  run: { id: 'run-1', threadId: THREAD_ID },
} as RunContext

const payload = (input: { interactive?: boolean; effectiveUserId?: string } = {}) => ({
  actorContext: {
    actor: { actorId: USER_ID, actorType: 'user' },
    actionContext: {
      requestId: 'request-1',
      ...(input.effectiveUserId ? { effectiveUserId: input.effectiveUserId } : {}),
    },
    tenant: { organizationId: ORGANIZATION_ID },
  },
  interactive: input.interactive,
} as unknown as RunExecuteJobPayload)

const queuedPayload = (calls: unknown[]): Record<string, unknown> => {
  assert.equal(calls.length, 1)
  const values = (calls[0] as { values?: unknown[] }).values ?? []
  const encoded = values.find((value): value is string =>
    typeof value === 'string' && value.includes('recipientUserIds'),
  )
  assert.ok(encoded)
  return JSON.parse(encoded) as Record<string, unknown>
}

const queuedIdempotencyKey = (call: unknown): string | undefined =>
  ((call as { values?: unknown[] }).values ?? []).find(
    (value): value is string => typeof value === 'string' && value.startsWith('push:reply:'),
  )

test('queues an interactive reply only for the requesting user', async () => {
  const calls: unknown[] = []
  const deps = {
    prisma: { $executeRaw: async (query: unknown) => {
      calls.push(query)
      return 1
    } },
  } as unknown as Pick<ExecutionDependencies, 'prisma'>

  await enqueueInteractiveReplyPush(deps, payload({ interactive: true }), context, {
    content: 'The requested answer.',
    id: MESSAGE_ID,
  })

  const queued = queuedPayload(calls)
  assert.deepEqual(queued.recipientUserIds, [USER_ID])
  assert.equal(queued.authorName, 'Hardware Watch')
  assert.equal(queued.channelId, CHANNEL_ID)
  assert.equal(queued.threadId, THREAD_ID)
  assert.equal(queued.messageId, MESSAGE_ID)
  assert.equal('rootMessageId' in queued, false)
  // The delivery worker relaxes exact-surface suppression only for this flag.
  assert.equal(queued.interactiveReply, true)
})

test('keeps the parent reply conversation as the notification target', async () => {
  const calls: unknown[] = []
  const deps = {
    prisma: { $executeRaw: async (query: unknown) => {
      calls.push(query)
      return 1
    } },
  } as unknown as Pick<ExecutionDependencies, 'prisma'>

  await enqueueInteractiveReplyPush(
    deps,
    payload({ interactive: true }),
    { ...context, replyRootMessageId: ROOT_MESSAGE_ID },
    { content: 'Reply answer.', id: MESSAGE_ID },
  )

  assert.equal(queuedPayload(calls).rootMessageId, ROOT_MESSAGE_ID)
})

test('uses the acting effective user for an interactive delegated turn', async () => {
  const calls: unknown[] = []
  const effectiveUserId = '00000000-0000-4000-8000-000000000099'
  const deps = {
    prisma: { $executeRaw: async (query: unknown) => {
      calls.push(query)
      return 1
    } },
  } as unknown as Pick<ExecutionDependencies, 'prisma'>

  await enqueueInteractiveReplyPush(
    deps,
    payload({ effectiveUserId, interactive: true }),
    context,
    { content: 'Delegated answer.', id: MESSAGE_ID },
  )

  assert.deepEqual(queuedPayload(calls).recipientUserIds, [effectiveUserId])
})

test('uses one idempotency key for every terminal message from the same run', async () => {
  const calls: unknown[] = []
  const deps = {
    prisma: { $executeRaw: async (query: unknown) => {
      calls.push(query)
      return 1
    } },
  } as unknown as Pick<ExecutionDependencies, 'prisma'>

  await enqueueInteractiveReplyPush(deps, payload({ interactive: true }), context, {
    content: 'First terminal message.',
    id: MESSAGE_ID,
  })
  await enqueueInteractiveReplyPush(deps, payload({ interactive: true }), context, {
    content: 'Fallback terminal message.',
    id: '00000000-0000-4000-8000-000000000006',
  })

  assert.deepEqual(calls.map(queuedIdempotencyKey), ['push:reply:run-1', 'push:reply:run-1'])
})

const recordingDeps = (calls: unknown[]) => ({
  prisma: { $executeRaw: async (query: unknown) => {
    calls.push(query)
    return 1
  } },
}) as unknown as Pick<ExecutionDependencies, 'prisma'>

const backgroundPayload = (actor: { actorId: string; actorType: 'agent' | 'user' }, effectiveUserId?: string) => ({
  actorContext: {
    actor,
    actionContext: { requestId: 'request-1', ...(effectiveUserId ? { effectiveUserId } : {}) },
    tenant: { organizationId: ORGANIZATION_ID },
  },
} as unknown as RunExecuteJobPayload)

const AGENT_ACTOR = { actorId: '00000000-0000-4000-8000-0000000000aa', actorType: 'agent' as const }
const OWNER_ID = '00000000-0000-4000-8000-000000000077'

test('a background run rings the person it acts for, without the live-turn flag', async () => {
  const calls: unknown[] = []
  await enqueueInteractiveReplyPush(recordingDeps(calls), backgroundPayload(AGENT_ACTOR, OWNER_ID), {
    ...context, channel: { ...context.channel, type: 'standard', memberUserIds: [] },
  }, { content: 'Scheduled update.', id: MESSAGE_ID })

  const queued = queuedPayload(calls)
  assert.deepEqual(queued.recipientUserIds, [OWNER_ID])
  assert.equal('interactiveReply' in queued, false, 'nobody is waiting on a feed for it')
  assert.equal(queuedIdempotencyKey(calls[0]), 'push:reply:run-1')
})

test('a background run in a one-on-one room rings that room\'s one person', async () => {
  const calls: unknown[] = []
  await enqueueInteractiveReplyPush(recordingDeps(calls), backgroundPayload(AGENT_ACTOR), {
    ...context, channel: { ...context.channel, type: 'dm', memberUserIds: [USER_ID] },
  }, { content: 'Reminder: call the bank.', id: MESSAGE_ID })

  assert.deepEqual(queuedPayload(calls).recipientUserIds, [USER_ID])
})

test('a background run with nobody it acts for rings no one in a shared room', async () => {
  const calls: unknown[] = []
  await enqueueInteractiveReplyPush(recordingDeps(calls), backgroundPayload(AGENT_ACTOR), {
    ...context, channel: { ...context.channel, type: 'standard', memberUserIds: [USER_ID, OWNER_ID] },
  }, { content: 'Hourly digest.', id: MESSAGE_ID })
  // A two-member direct message is not a one-on-one room either.
  await enqueueInteractiveReplyPush(recordingDeps(calls), backgroundPayload(AGENT_ACTOR), {
    ...context, channel: { ...context.channel, type: 'dm', memberUserIds: [USER_ID, OWNER_ID] },
  }, { content: 'Hourly digest.', id: MESSAGE_ID })

  assert.deepEqual(calls, [])
})

test('a live-turn-only notice never reaches a background run\'s people', async () => {
  const calls: unknown[] = []
  await enqueueInteractiveReplyPush(recordingDeps(calls), backgroundPayload(AGENT_ACTOR, OWNER_ID), {
    ...context, channel: { ...context.channel, type: 'dm', memberUserIds: [OWNER_ID] },
  }, { content: 'An agent reacted to your message.', id: MESSAGE_ID }, { liveTurnOnly: true })

  assert.deepEqual(calls, [])
})

test('a required completion push propagates enqueue failure for replay', async () => {
  const deps = {
    prisma: { $executeRaw: async () => { throw new Error('db down') } },
  } as unknown as Pick<ExecutionDependencies, 'prisma'>

  await assert.rejects(
    enqueueInteractiveReplyPush(
      deps,
      payload({ interactive: true }),
      context,
      { content: 'Answer.', id: MESSAGE_ID },
      { required: true },
    ),
    /db down/,
  )
})
