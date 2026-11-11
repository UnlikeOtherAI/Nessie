import assert from 'node:assert/strict'
import test from 'node:test'
import { grokCallVoice } from '@nessie/schemas'

import { claimServerVoiceMedia, startServerVoiceSession } from '../src/services/voice/server-voice-session.js'
import { createServerVoiceToolRunner, serverVoiceToolDeclarations } from '../src/services/voice/server-voice-tools.js'
import { resolveVoiceName } from '../src/services/voice/voice-context.js'
import { assertTranscriptPlausible } from '../src/services/voice/voice-transcript.js'

const actorContext = {
  tenant: { organizationId: '00000000-0000-4000-8000-000000000001' },
  actor: { actorId: '00000000-0000-4000-8000-000000000002', actorType: 'user' },
  actionContext: { uoaIdentity: { subject: 'sub-1', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 3 } },
} as never

const discovery = (formats: Array<'audio/pcmu' | 'audio/pcm'>, voices = ['eve', 'ara']) => async () => ({
  protocolVersion: '2' as const, unavailable: [],
  models: [{ provider: 'xai' as const, model: 'grok-voice-3.0',
    voices: voices.map(voice => ({ provider: 'xai' as const, voice })),
    transport: '/v1/voice/xai/session' as const, protocolVersion: '2' as const, formats,
    limits: { maxResponses: 32, maxDurationSeconds: 900 } }],
})

const fakePrisma = () => {
  const created: Array<Record<string, unknown>> = []
  const prisma = {
    voiceSession: {
      aggregate: async () => ({ _count: { _all: 0 }, _sum: { rotationCount: 0 } }),
      create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return data },
    },
    voiceInstallation: { update: async () => ({}) },
  }
  return { prisma: prisma as never, created }
}

const start = (prisma: never, discover: ReturnType<typeof discovery>, providerVoice = 'eve') =>
  startServerVoiceSession(prisma, { actorContext, ledgerIdentity: null,
    installation: { id: '00000000-0000-4000-8000-000000000003' } as never,
    agentId: '00000000-0000-4000-8000-000000000004', channelId: '00000000-0000-4000-8000-000000000005',
    threadId: '00000000-0000-4000-8000-000000000006', providerVoice, env: {}, discover })

test('a Grok call is recorded as a server-owned xAI session bounded by Ledger’s limit', async () => {
  const { prisma, created } = fakePrisma()
  const session = await start(prisma, discovery(['audio/pcmu', 'audio/pcm']))
  assert.equal(created.length, 1)
  assert.equal(session.provider, 'xai')
  assert.equal(session.model, 'grok-voice-3.0')
  assert.equal(session.voice, 'eve')
  assert.equal(session.ledgerSessionId, session.id, 'the protocol 2 session id is the call’s own id')
  assert.equal(session.maxDurationMs, 900_000)
  assert.equal(session.uoaSubject, 'sub-1')
})

test('a Grok call is refused before streaming when Ledger offers no device audio or not that voice', async () => {
  for (const discover of [discovery(['audio/pcmu']), discovery(['audio/pcm'], ['ara'])]) {
    const { prisma, created } = fakePrisma()
    await assert.rejects(start(prisma, discover), { code: 'VOICE_PROVIDER_UNAVAILABLE', status: 409 })
    assert.equal(created.length, 0)
  }
  const { prisma } = fakePrisma()
  await assert.rejects(start(prisma, async () => { throw new Error('Ledger down') }),
    { code: 'VOICE_PROVIDER_UNAVAILABLE', status: 503 })
})

test('a call’s media socket is claimed once, only for an active xAI call of its own caller', async () => {
  let where: Record<string, unknown> | null = null
  let count = 1
  const prisma = { voiceSession: {
    updateMany: async (input: { where: Record<string, unknown> }) => { where = input.where; return { count } },
    findUnique: async () => ({ id: 'call-1' }),
  } } as never
  const input = { organizationId: 'org-1', sessionId: 'call-1', userId: 'user-1' }
  assert.deepEqual(await claimServerVoiceMedia(prisma, input), { id: 'call-1' })
  assert.deepEqual(where, { id: 'call-1', organizationId: 'org-1', userId: 'user-1', provider: 'xai',
    status: 'active', mediaAttachedAt: null })
  count = 0
  assert.equal(await claimServerVoiceMedia(prisma, input), null)
})

test('server calls declare JSON Schema function tools and no catalog gateway', () => {
  const tools = serverVoiceToolDeclarations()
  assert.deepEqual(tools.map(tool => tool.name).sort(),
    ['conversation_history', 'pa_reply', 'pa_send', 'system_tool_feedback', 'web_search'])
  for (const tool of tools) {
    assert.equal(tool.type, 'function')
    assert.equal(tool.parameters['type'], 'object')
    assert.doesNotMatch(JSON.stringify(tool.parameters), /"type":"[A-Z]/)
  }
})

test('the tool runner refuses malformed arguments and a reply check with nothing handed off', async () => {
  const run = createServerVoiceToolRunner({} as never, { session: { id: 'call-1', threadId: 'thread-1' } as never,
    log: {} as never, currentActor: async () => actorContext })
  assert.deepEqual(JSON.parse(await run('web_search', ['query'], 'call-a')),
    { ok: false, error: 'Tool arguments must be an object.' })
  assert.deepEqual(JSON.parse(await run('pa_reply', {}, 'call-b')),
    { ok: false, error: 'Nothing has been handed off on this call.' })
})

test('a Grok voice names its provider voice, and a Gemini client falls back to a Gemini voice', () => {
  assert.equal(grokCallVoice('Eve')?.providerVoice, 'eve')
  assert.equal(grokCallVoice('Charon'), null)
  assert.equal(resolveVoiceName('Eve', {}), 'Charon')
  assert.equal(resolveVoiceName('Puck', {}), 'Puck')
})

test('a client cannot submit the record of a call Nessie records itself', () => {
  assert.throws(() => assertTranscriptPlausible({ provider: 'xai', lastUsageSequence: 0 } as never, []),
    { code: 'VOICE_TRANSCRIPT_SERVER_OWNED' })
  assert.doesNotThrow(() => assertTranscriptPlausible({ provider: 'gemini', lastUsageSequence: 2 } as never,
    [{ speaker: 'user', text: 'Hi', atMs: 0 }]))
})
