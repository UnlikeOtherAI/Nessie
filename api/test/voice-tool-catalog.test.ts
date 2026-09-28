import assert from 'node:assert/strict'
import test from 'node:test'

import { createVoiceToolCatalog, runVoiceToolCall, voiceSessionCatalog } from '../src/services/voice/voice-tools.js'

const fake = () => {
  const rows: Array<{ id: string; providerCallId: string; toolName: string;
    argumentsHash: string; result: unknown }> = []
  const session = { id: 'session-1', maxToolCalls: 12, toolCallCount: 0 }
  const prisma = {
    voiceToolCall: {
      findFirst: async () => [...rows].reverse().find((row) => row.toolName === 'tool_catalog') ?? null,
      findUnique: async ({ where }: { where: { voiceSessionId_providerCallId: { providerCallId: string } } }) =>
        rows.find((row) => row.providerCallId === where.voiceSessionId_providerCallId.providerCallId) ?? null,
      create: async ({ data }: { data: typeof rows[number] }) => { rows.push(data); return data },
    },
    voiceSession: { update: async () => { session.toolCallCount += 1; return session } },
    $transaction: async (operations: Array<Promise<unknown>>) => Promise.all(operations),
  }
  const call = (providerCallId: string, name: string, args: Record<string, unknown>) =>
    runVoiceToolCall(prisma as never, { session: session as never, name, args, providerCallId,
      context: { prisma: prisma as never, session: session as never,
        actorContext: {} as never, ledgerIdentity: null } })
  return { call, prisma, rows, session }
}

test('voice setup and reconnect declarations use the same selected catalog state', async () => {
  const { call, prisma } = fake()
  const initial = await voiceSessionCatalog(prisma as never, 'session-1')
  assert.deepEqual(initial.functionDeclarations.map((item) => item['name']), ['tool_catalog'])
  assert.deepEqual(createVoiceToolCatalog().snapshot().activeIds, [])

  const loaded = await call('load-1', 'tool_catalog',
    { action: 'load', operationIds: ['web_search', 'pa_send'] })
  assert.equal(loaded.result['ok'], true)
  assert.deepEqual(loaded.catalog?.functionDeclarations.map((item) => item['name']),
    ['tool_catalog', 'pa_send', 'web_search'])
  const resumed = await voiceSessionCatalog(prisma as never, 'session-1')
  assert.equal(resumed.revision, loaded.catalog?.revision)
  assert.deepEqual(resumed.functionDeclarations, loaded.catalog?.functionDeclarations)

  const released = await call('drop-1', 'tool_catalog',
    { action: 'release', operationIds: ['web_search'] })
  assert.deepEqual(released.catalog?.functionDeclarations.map((item) => item['name']),
    ['tool_catalog', 'pa_send'])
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
