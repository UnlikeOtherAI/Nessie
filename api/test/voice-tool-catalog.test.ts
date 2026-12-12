import assert from 'node:assert/strict'
import test from 'node:test'

import { createVoiceToolCatalog } from '../src/services/voice/voice-tool-catalog.js'
import { hashToolArguments, runVoiceToolCall, voiceSessionCatalog } from '../src/services/voice/voice-tools.js'
import { buildSetupPayload } from '../../admin/src/facades/voice/gemini-live-protocol.js'

const fake = (holdResult?: Promise<void>) => {
  const rows: Array<{ id: string; providerCallId: string; toolName: string;
    argumentsHash: string; result: unknown }> = []
  const session = { id: 'session-1', maxToolCalls: 12, toolCallCount: 0, status: 'active' }
  let transactionQueue: Promise<unknown> = Promise.resolve()
  const prisma = {
    voiceInstallation: { findFirst: async () => ({ id: 'installed' }) },
    voiceToolCall: {
      findUnique: async ({ where }: { where: { voiceSessionId_providerCallId: { providerCallId: string } } }) =>
        rows.find((row) => row.providerCallId === where.voiceSessionId_providerCallId.providerCallId) ?? null,
      create: async ({ data }: { data: typeof rows[number] }) => {
        const row = { ...data, result: data.result ?? null }
        rows.push(row)
        return row
      },
      update: async ({ where, data }: { where: { voiceSessionId_providerCallId: { providerCallId: string } };
        data: { result: unknown } }) => {
        await holdResult
        const row = rows.find((item) => item.providerCallId === where.voiceSessionId_providerCallId.providerCallId)
        if (!row) throw new Error('Missing claimed call')
        row.result = data.result
        return row
      },
    },
    voiceSession: {
      findUniqueOrThrow: async () => session,
      update: async () => { session.toolCallCount += 1; return session },
    },
    $queryRaw: async (query: TemplateStringsArray) => query.join('').includes('launch_delivery_is_current')
      ? [{ admitted: true }] : [...rows].filter((row) => row.toolName === 'tool_catalog')
      .sort((left, right) => Number((right.result as { catalogSequence?: number }).catalogSequence ?? 0)
        - Number((left.result as { catalogSequence?: number }).catalogSequence ?? 0))
      .slice(0, 1).map((row) => ({ result: row.result })),
    $transaction: (work: ((tx: unknown) => Promise<unknown>) | Array<Promise<unknown>>) => {
      if (Array.isArray(work)) return Promise.all(work)
      const next = transactionQueue.then(() => work(prisma))
      transactionQueue = next.catch(() => undefined)
      return next
    },
  }
  const call = (providerCallId: string, name: string, args: Record<string, unknown>) =>
    runVoiceToolCall(prisma as never, { session: session as never, name, args, providerCallId,
      context: { prisma: prisma as never, session: session as never,
        actorContext: { actor: { actorType: 'user', actorId: 'catalog-local-user' },
          tenant: { organizationId: 'catalog-local-organisation', teamId: 'team' },
          actionContext: { requestId: providerCallId, uoaIdentity: { organizationId: 'org', teamId: 'team',
            subject: 'catalog-subject', tokenVersion: 1 } } },
        ledgerIdentity: null } })
  return { call, prisma, rows, session }
}

test('voice setup and reconnect declarations use the same selected catalog state', async () => {
  const { call, prisma } = fake()
  const initial = await voiceSessionCatalog(prisma as never, 'session-1')
  assert.deepEqual(initial.functionDeclarations.map((item) => item['name']), ['tool_catalog', 'system_tool_feedback'])
  assert.equal(JSON.stringify(initial.functionDeclarations).includes('additionalProperties'), false)
  assert.equal((initial.functionDeclarations[0]?.['parameters'] as { type: string }).type, 'OBJECT')
  const outbound = buildSetupPayload({ model: 'gemini-live', voiceName: 'Puck',
    systemInstruction: 'Talk to the caller.', functionDeclarations: initial.functionDeclarations })
  assert.equal(JSON.stringify(outbound).includes('additionalProperties'), false)
  assert.deepEqual(((outbound['setup'] as { tools: Array<{ functionDeclarations: Array<{
    name: string
  }> }> }).tools[0]?.functionDeclarations ?? []).map((item) => item.name), ['tool_catalog', 'system_tool_feedback'])
  assert.deepEqual(createVoiceToolCatalog().snapshot().activeIds, [])

  const loaded = await call('load-1', 'tool_catalog',
    { action: 'load', operationIds: ['web_search', 'pa_send'] })
  assert.equal(loaded.result['ok'], true)
  assert.deepEqual(loaded.catalog?.functionDeclarations.map((item) => item['name']),
    ['tool_catalog', 'pa_send', 'system_tool_feedback', 'web_search'])
  const resumed = await voiceSessionCatalog(prisma as never, 'session-1')
  assert.equal(resumed.revision, loaded.catalog?.revision)
  assert.deepEqual(resumed.functionDeclarations, loaded.catalog?.functionDeclarations)

  const released = await call('drop-1', 'tool_catalog',
    { action: 'release', operationIds: ['web_search'] })
  assert.deepEqual(released.catalog?.functionDeclarations.map((item) => item['name']),
    ['tool_catalog', 'pa_send', 'system_tool_feedback'])
})

test('OpenAI preloads the full catalog with lowercase function schemas', async () => {
  const { prisma } = fake()
  const { functionDeclarations } = await voiceSessionCatalog(prisma as never, 'session-1', 'gpt-live-1.1')
  assert.deepEqual(functionDeclarations.map((item) => item['name']),
    ['tool_catalog', 'conversation_history', 'pa_send', 'system_tool_feedback', 'web_search'])
  for (const item of functionDeclarations) {
    assert.equal(item['type'], 'function')
    assert.equal((item['parameters'] as { type: string }).type, 'object')
  }
})

test('voice call hashes include nested arguments in a stable order', () => {
  assert.equal(hashToolArguments({ options: { z: 1, a: ['x', { q: true }] }, other: 2 }),
    hashToolArguments({ other: 2, options: { a: ['x', { q: true }], z: 1 } }))
  assert.notEqual(hashToolArguments({ options: { z: 1 } }),
    hashToolArguments({ options: { z: 2 } }))
})

test('a concurrent retry cannot execute an unresolved voice tool call', async () => {
  let releaseResult: (() => void) | undefined
  const holdResult = new Promise<void>((resolve) => { releaseResult = resolve })
  const { call, rows, session } = fake(holdResult)
  await call('load-1', 'tool_catalog', { action: 'load', operationIds: ['pa_send'] })
  const first = call('send-1', 'pa_send', { text: 'check' })
  // Wait until the first invocation has committed its claim and reached the
  // result write. The fake holds that write so a retry sees the pending row.
  for (let attempt = 0; attempt < 20 && !rows.some((row) => row.providerCallId === 'send-1'); attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  await assert.rejects(() => call('send-1', 'pa_send', { text: 'check' }),
    /still being resolved/)
  assert.equal(session.toolCallCount, 2)
  releaseResult?.()
  const completed = await first
  const replay = await call('send-1', 'pa_send', { text: 'check' })
  assert.equal(replay.replayed, true)
  assert.deepEqual(replay.result, completed.result)
  await assert.rejects(() => call('send-1', 'conversation_history', { text: 'check' }),
    /already used with different arguments/)
})

test('a repeated catalog call replays its result without charging a second call', async () => {
  const { call, rows, session } = fake()
  const first = await call('load-1', 'tool_catalog', { action: 'load', operationIds: ['pa_send'] })
  const replay = await call('load-1', 'tool_catalog', { action: 'load', operationIds: ['pa_send'] })
  assert.equal(replay.replayed, true)
  assert.deepEqual(replay.result, first.result)
  assert.equal(rows.length, 1)
  assert.equal(session.toolCallCount, 1)
  await assert.rejects(() => call('early', 'conversation_history', {}),
    /Open and load this operation first/)
})

test('concurrent catalog loads serialize and retain both selections', async () => {
  const { call, prisma, session } = fake()
  const [first, second] = await Promise.all([
    call('load-web', 'tool_catalog', { action: 'load', operationIds: ['web_search'] }),
    call('load-send', 'tool_catalog', { action: 'load', operationIds: ['pa_send'] }),
  ])
  assert.equal(first.result['ok'], true)
  assert.equal(second.result['ok'], true)
  const state = await voiceSessionCatalog(prisma as never, 'session-1')
  assert.deepEqual(state.functionDeclarations.map((item) => item['name']),
    ['tool_catalog', 'pa_send', 'system_tool_feedback', 'web_search'])
  assert.equal(session.toolCallCount, 2)
  session.status = 'ended'
  await assert.rejects(() => call('late', 'tool_catalog', { action: 'list' }),
    /This call has ended/)
})


test('catalog tools continue beyond the call target and replay remains exactly once', async () => {
  const { call, rows, session } = fake()
  session.maxToolCalls = 1
  session.toolCallCount = 40
  const args = { action: 'load', operationIds: ['pa_send'] }
  const first = await call('over-target', 'tool_catalog', args)
  assert.equal(first.result['ok'], true)
  const replay = await call('over-target', 'tool_catalog', args)
  assert.equal(replay.replayed, true)
  assert.equal(session.toolCallCount, 41)
  assert.equal(rows.length, 1)
})
