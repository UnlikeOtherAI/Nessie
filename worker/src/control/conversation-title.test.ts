import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { ConversationTitleJobPayload } from '@nessie/schemas'

import { executeConversationTitleJob } from './conversation-title.js'

const ORG = '11111111-1111-4111-8111-111111111111'
const THREAD = '22222222-2222-4222-8222-222222222222'
const MESSAGE = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const CHANNEL = '55555555-5555-4555-8555-555555555555'
const USER = '66666666-6666-4666-8666-666666666666'

const INTERIM = 'Could you please go through every single invoice…'
const identity = { sub: 'uoa-subject', orgId: 'uoa-org', expiresAt: '2099-01-01T00:00:00.000Z' }

const payload = (overrides: Partial<ConversationTitleJobPayload> = {}): ConversationTitleJobPayload => ({
  interimTitle: INTERIM, sourceAtSend: 'deployment', requestingUserId: USER,
  messageId: MESSAGE,
  organizationId: ORG,
  origin: { userId: USER, uoaIdentity: identity as never },
  threadId: THREAD,
  ...overrides,
})

/**
 * The three reads and the one write the job makes, each honouring the `where`
 * it is given — a thread in this organisation, the message in this thread, and
 * a swap guarded by the interim title — so a widened query cannot pass here.
 */
type FakeAgent = { localInferenceBindingId: string | null; provider: string | null; systemManaged: boolean }
const CLOUD_AGENT: FakeAgent = { localInferenceBindingId: null, provider: 'deepseek', systemManaged: false }

const fakeStore = (
  initialTitle: string | null,
  agent: FakeAgent = CLOUD_AGENT,
  /** A built-in's private model choice, keyed by the person it belongs to. */
  grants: Record<string, { localInferenceBindingId: string | null }> = {},
  capturedPersonalRun = false,
) => {
  const state = { title: initialTitle }
  const prisma = {
    run: { findFirst: async () => capturedPersonalRun ? { id: 'captured-private-run' } : null },
    modelSubscriptionAgentGrant: {
      findUnique: async (args: { where: { organizationId_agentId_scopeUserId: {
        organizationId: string; agentId: string; scopeUserId: string } } }) => {
        const key = args.where.organizationId_agentId_scopeUserId
        return key.organizationId === ORG && key.agentId === AGENT ? grants[key.scopeUserId] ?? null : null
      },
    },
    thread: {
      findFirst: async (args: { where: { id: string; channel: { organizationId: string } } }) =>
        args.where.id === THREAD && args.where.channel.organizationId === ORG
          ? {
              agent: { id: AGENT, ...agent },
              title: state.title,
              channel: { id: CHANNEL, projectId: 'p', teamId: 't', project: { teamId: 't' } },
            }
          : null,
      updateMany: async (args: { where: { id: string; title: string }; data: { title: string } }) => {
        if (args.where.id !== THREAD || args.where.title !== state.title) return { count: 0 }
        state.title = args.data.title
        return { count: 1 }
      },
    },
    message: {
      findFirst: async (args: { where: { id: string; threadId: string; deletedAt: null } }) =>
        args.where.id === MESSAGE && args.where.threadId === THREAD
          ? { content: 'Could you please go through every single invoice we sent in March and April' }
          : null,
    },
  } as unknown as PrismaClient
  return { prisma, state }
}

const recorder = () => {
  const published: { scopes: unknown; event: string; data: unknown }[] = []
  return {
    published,
    realtime: {
      publishWs: async (scopes: unknown, input: { event: string; data: unknown }) => {
        published.push({ scopes, event: input.event, data: input.data })
        return undefined as never
      },
    },
  }
}

const modelAnswering = (answer: () => unknown) => {
  const calls: { messages: { role: string; content: string }[]; options: Record<string, unknown> | undefined }[] = []
  return {
    calls,
    modelClient: {
      chatJson: async <T>(messages: { role: string; content: string }[], options?: Record<string, unknown>) => {
        calls.push({ messages, options })
        return answer() as T
      },
    },
  }
}

test('the model names the conversation, bounded, and the room is told', async () => {
  const { prisma, state } = fakeStore(INTERIM)
  const { published, realtime } = recorder()
  const model = modelAnswering(() => ({ title: 'March and April invoice review' }))

  await executeConversationTitleJob(
    { ledgerSigningConfigured: true, modelClient: model.modelClient as never, prisma, realtime: realtime as never },
    payload(),
  )

  assert.equal(state.title, 'March and April invoice review')
  assert.equal(model.calls.length, 1)
  const [system, user] = model.calls[0]!.messages
  assert.ok(system?.content.startsWith('[nessie.conversation_title.v1]'))
  assert.equal(user?.content, 'Could you please go through every single invoice we sent in March and April')
  const usage = model.calls[0]!.options?.usage as Record<string, unknown>
  assert.equal(usage.systemComponent, 'conversation-title')
  // The shared model reasons first; 300 tokens left it no room to answer.
  assert.ok((model.calls[0]!.options?.maxTokens as number) >= 2000)
  assert.equal(model.calls[0]!.options?.reasoningEffort, 'low')
  assert.equal(usage.userId, USER)
  assert.deepEqual(usage.uoaIdentity, identity)
  assert.deepEqual(published, [{
    scopes: [{ kind: 'channel', channelId: CHANNEL }],
    event: 'conversation.updated',
    data: { agentId: AGENT, channelId: CHANNEL, threadId: THREAD },
  }])
})

test('a model that says too much is held to eight words', async () => {
  const { prisma, state } = fakeStore(INTERIM)
  const model = modelAnswering(() => ({ title: 'A full review of every invoice sent in March and April' }))
  await executeConversationTitleJob(
    { modelClient: model.modelClient as never, prisma, realtime: recorder().realtime as never },
    payload(),
  )
  assert.equal(state.title, 'A full review of every invoice sent in…')
})

test('a rename made first wins, and the model is never asked', async () => {
  const { prisma, state } = fakeStore('My own name')
  const { published, realtime } = recorder()
  const model = modelAnswering(() => ({ title: 'Invoice review' }))
  await executeConversationTitleJob(
    { modelClient: model.modelClient as never, prisma, realtime: realtime as never },
    payload(),
  )
  assert.equal(state.title, 'My own name')
  assert.equal(model.calls.length, 0)
  assert.deepEqual(published, [])
})

test('where Ledger signs, a job with no session identity asks nothing', async () => {
  const { prisma, state } = fakeStore(INTERIM)
  const model = modelAnswering(() => ({ title: 'Invoice review' }))
  await executeConversationTitleJob(
    {
      ledgerSigningConfigured: true,
      modelClient: model.modelClient as never,
      prisma,
      realtime: recorder().realtime as never,
    },
    payload({ origin: undefined }),
  )
  assert.equal(model.calls.length, 0)
  assert.equal(state.title, INTERIM)
})

test('an answer that is not a title leaves the interim one; a provider failure is retried', async () => {
  for (const answer of [() => ({}), () => ({ title: '   ' }), () => { throw new SyntaxError('not json') }]) {
    const { prisma, state } = fakeStore(INTERIM)
    await executeConversationTitleJob(
      { modelClient: modelAnswering(answer).modelClient as never, prisma, realtime: recorder().realtime as never },
      payload(),
    )
    assert.equal(state.title, INTERIM)
  }

  const { prisma } = fakeStore(INTERIM)
  await assert.rejects(
    executeConversationTitleJob(
      {
        modelClient: modelAnswering(() => { throw new Error('provider unavailable') }).modelClient as never,
        prisma,
        realtime: recorder().realtime as never,
      },
      payload(),
    ),
    /provider unavailable/,
  )
})

test('no model configured is no title job at all', async () => {
  const { prisma, state } = fakeStore(INTERIM)
  await executeConversationTitleJob({ modelClient: null, prisma, realtime: recorder().realtime as never }, payload())
  assert.equal(state.title, INTERIM)
})

type Grants = Record<string, { localInferenceBindingId: string | null }>

test('a conversation on a model on somebody\'s own computer keeps its interim title and spends nothing', async () => {
  const cases: { name: string; agent: FakeAgent; grants?: Grants }[] = [
    { name: 'an agent pinned to a local model', agent: {
      localInferenceBindingId: '77777777-7777-4777-8777-777777777777',
      provider: 'local/ollama', systemManaged: false } },
    { name: 'a built-in on this person\'s private local choice',
      agent: { localInferenceBindingId: null, provider: 'deepseek', systemManaged: true },
      grants: { [USER]: { localInferenceBindingId: '88888888-8888-4888-8888-888888888888' } } },
  ]
  for (const entry of cases) {
    const { prisma, state } = fakeStore(INTERIM, entry.agent, entry.grants)
    const { published, realtime } = recorder()
    const model = modelAnswering(() => ({ title: 'March and April invoice review' }))
    const deps = { ledgerSigningConfigured: true, modelClient: model.modelClient as never, prisma }
    await executeConversationTitleJob({ ...deps, realtime: realtime as never }, payload())
    assert.equal(model.calls.length, 0, entry.name)
    assert.equal(state.title, INTERIM, entry.name)
    assert.deepEqual(published, [], entry.name)
  }
})

test('a built-in whose local choice belongs to someone else is still titled for this person', async () => {
  const builtIn = { localInferenceBindingId: null, provider: 'deepseek', systemManaged: true }
  const someoneElse = '99999999-9999-4999-8999-999999999999'
  const { prisma, state } = fakeStore(INTERIM, builtIn,
    { [someoneElse]: { localInferenceBindingId: '88888888-8888-4888-8888-888888888888' } })
  const model = modelAnswering(() => ({ title: 'March and April invoice review' }))
  const deps = { ledgerSigningConfigured: true, modelClient: model.modelClient as never, prisma }
  await executeConversationTitleJob({ ...deps, realtime: recorder().realtime as never }, payload())
  assert.equal(model.calls.length, 1)
  assert.equal(state.title, 'March and April invoice review')
})


test('captured personal source omits deployment title after choice changes', async () => {
  const { prisma, state } = fakeStore(INTERIM, CLOUD_AGENT, {}, true)
  Object.assign(prisma.message, { findFirst: async () => {
    throw new Error('Private title input must remain unread')
  } })
  const model = modelAnswering(() => { throw new Error('Deployment client must remain unused') })
  await executeConversationTitleJob({ modelClient: model.modelClient as never, prisma,
    realtime: recorder().realtime as never }, payload())
  assert.equal(model.calls.length, 0)
  assert.equal(state.title, INTERIM)
})


test('first builtin personal choice without UOA billing identity omits title before message read', async () => {
  const builtin = { provider: 'deepseek', systemManaged: true, localInferenceBindingId: null }
  const { prisma, state } = fakeStore(INTERIM, builtin, { [USER]: { localInferenceBindingId: 'personal-binding' } })
  Object.assign(prisma.message, { findFirst: async () => {
    throw new Error('Private first message must remain unread')
  } })
  const model = modelAnswering(() => { throw new Error('Deployment title must remain unused') })
  await executeConversationTitleJob({ modelClient: model.modelClient as never, prisma,
    realtime: recorder().realtime as never }, payload({ origin: undefined, requestingUserId: USER }))
  assert.equal(model.calls.length, 0)
  assert.equal(state.title, INTERIM)
})

test('captured send-time omission survives changed current choice before the first run is admitted', async () => {
  const { prisma, state } = fakeStore(INTERIM, CLOUD_AGENT)
  Object.assign(prisma.thread, { findFirst: async () => { throw new Error('Omitted source needs no private reads') } })
  const model = modelAnswering(() => { throw new Error('Deployment title must remain unused') })
  for (const sourceAtSend of ['omit', undefined] as const) {
    await executeConversationTitleJob({ modelClient: model.modelClient as never, prisma,
      realtime: recorder().realtime as never }, payload({ origin: undefined, sourceAtSend }))
  }
  assert.equal(model.calls.length, 0)
  assert.equal(state.title, INTERIM)
})
