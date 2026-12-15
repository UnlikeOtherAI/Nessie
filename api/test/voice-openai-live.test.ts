import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'

import type { LedgerIdentityService } from '@nessie/runtime'
import { GEMINI_DEFAULT_MODEL, OPENAI_DEFAULT_MODEL, type AuthorizedActionContext } from '@nessie/schemas'

import { redactRequestLogUrl } from '../src/lib/request-log-url.js'
import { registerVoiceRoutes } from '../src/routes/voice.js'
import { LedgerVoiceError, mintVoiceCredential } from '../src/services/voice/ledger-gemini-live.js'
import {
  createOpenAiLiveSession,
  hangupOpenAiLiveSession,
  isOpenAiVoiceModel,
  relayOpenAiLiveUsage,
  toGptLiveInput,
} from '../src/services/voice/ledger-openai-live.js'
import {
  resolveCallProvider,
  resolveGeminiVoiceModel,
  resolveVoiceLimits,
  resolveOpenAiVoiceName,
  resolveVoiceName,
} from '../src/services/voice/voice-config.js'
import { assertTranscriptPlausible } from '../src/services/voice/voice-transcript.js'
import { rotateVoiceSession, startVoiceSession } from '../src/services/voice/voice-session.js'
import { assertActiveConcurrencyCap, VoiceSessionError } from '../src/services/voice/voice-session-caps.js'

const actorContext: AuthorizedActionContext = {
  actionContext: {
    requestId: 'request-openai-voice-1',
    uoaIdentity: {
      organizationId: 'uoa-org',
      subject: 'uoa-sub',
      teamId: 'uoa-team',
      tokenVersion: 5,
    },
  },
  actor: { actorId: '00000000-0000-4000-8000-000000000001', actorType: 'user' },
  tenant: {
    organizationId: '00000000-0000-4000-8000-000000000002',
    projectId: '00000000-0000-4000-8000-000000000003',
    teamId: '00000000-0000-4000-8000-000000000004',
  },
}

const env = {
  LEDGER_PUBLIC_URL: 'https://ledger.example.com/v1/ignored',
  LEDGER_PROXY_TOKEN: 'proxy-token',
} as unknown as NodeJS.ProcessEnv

const identity: LedgerIdentityService = {
  requestHeaders: async () => ({
    'X-Nessie-Context': 'context-jwt',
    'X-UOA-Delegation': 'delegation-jwt',
  }),
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

test('createOpenAiLiveSession exchanges browser SDP via Ledger and exposes zero OpenAI credentials', async () => {
  let captured: { url: string; headers: Headers; body: Record<string, unknown> } | null = null

  const session = await createOpenAiLiveSession({
    actorContext,
    ledgerIdentity: identity,
    env,
    callId: 'call-1',
    deviceId: 'device-1',
    model: OPENAI_DEFAULT_MODEL,
    voice: 'marin',
    instructions: 'Speak concisely.',
    inputItems: toGptLiveInput([
      { role: 'user', text: 'Hey Ada' },
      { role: 'model', text: 'Hi there.' },
    ]),
    sdp: 'v=0\r\na=browser-offer\r\n',
    maxDurationSeconds: 1800,
    fetchImpl: (async (url, init) => {
      captured = {
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      }
      return jsonResponse({
        sessionId: 'ledger-live-1',
        providerSessionId: 'oa-live-1',
        model: 'gpt-live-1.1',
        voice: 'marin',
        sdpAnswer: 'v=0\r\na=openai-answer\r\n',
        expiresAt: '2026-12-04T18:00:00.000Z',
        newSessionExpiresAt: '2026-12-04T17:31:00.000Z',
      })
    }) as never,
  })

  assert.equal(captured!.url, 'https://ledger.example.com/v1/voice/openai/live-sessions')
  assert.equal(captured!.headers.get('Authorization'), 'Bearer proxy-token')
  assert.equal(captured!.body['model'], 'gpt-live-1.1')
  assert.equal(captured!.body['voice'], 'marin')
  assert.equal(captured!.body['offerSdp'], 'v=0\r\na=browser-offer\r\n')
  assert.equal(Array.isArray(captured!.body['input']), true)
  assert.equal(session.sessionId, 'ledger-live-1')
  assert.equal(session.sdpAnswer, 'v=0\r\na=openai-answer\r\n')
  assert.equal('clientSecret' in session, false)
})

const refusedSession = (status: number, body: unknown) => createOpenAiLiveSession({
  actorContext, ledgerIdentity: identity, env, callId: 'call-2', deviceId: 'device-1',
  model: OPENAI_DEFAULT_MODEL, voice: 'marin', instructions: 'Speak.', inputItems: [],
  sdp: 'v=0\r\n', maxDurationSeconds: 900,
  fetchImpl: (async () => jsonResponse(body, status)) as never,
})

test('only an empty prepaid balance reads as credits running out, not Ledger budget refusals', async () => {
  await assert.rejects(refusedSession(402, { message: 'Prepaid credit exhausted', code: 'PREPAID_CREDIT_EXHAUSTED' }),
    (error: unknown) => error instanceof LedgerVoiceError && error.code === 'VOICE_CREDITS_EXHAUSTED'
      && error.status === 402)
  await assert.rejects(refusedSession(402, { message: 'OpenAI Live daily budget has insufficient unreserved capacity' }),
    (error: unknown) => error instanceof LedgerVoiceError && error.code === 'VOICE_LEDGER_REJECTED'
      && error.status === 402)
})

test('relayOpenAiLiveUsage and hangupOpenAiLiveSession target GPT-Live endpoints with encoded session ids', async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = []

  const usageResult = await relayOpenAiLiveUsage({
    actorContext,
    ledgerIdentity: identity,
    env,
    ledgerSessionId: 'session/with-slash',
    sequence: 2,
    seconds: 45,
    standbySeconds: 15,
    complete: true,
    confirmed: true,
    fetchImpl: (async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
      return jsonResponse({ acceptedSequence: 2, duplicate: false, complete: true, confirmed: true })
    }) as never,
  })

  await hangupOpenAiLiveSession({
    actorContext,
    ledgerIdentity: identity,
    env,
    ledgerSessionId: 'session/with-slash',
    fetchImpl: (async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
      return jsonResponse({ hungUp: true })
    }) as never,
  })

  assert.equal(usageResult.acceptedSequence, 2)
  assert.equal(usageResult.confirmed, true)
  assert.equal(
    calls[0]?.url,
    'https://ledger.example.com/v1/voice/openai/live-sessions/session%2Fwith-slash/usage',
  )
  assert.equal(calls[0]?.body['seconds'], 45)
  assert.equal(calls[0]?.body['standbySeconds'], 15)
  assert.equal(
    calls[1]?.url,
    'https://ledger.example.com/v1/voice/openai/live-sessions/session%2Fwith-slash/hangup',
  )
})

test('mintVoiceCredential forwards locked gemini-4-live setup constraints when supplied', async () => {
  let capturedBody: Record<string, unknown> | null = null

  const credential = await mintVoiceCredential({
    actorContext,
    ledgerIdentity: identity,
    env,
    deviceId: '00000000-0000-8000-8000-000000000555',
    model: GEMINI_DEFAULT_MODEL,
    voiceName: 'Charon',
    systemInstruction: 'Stay concise.',
    functionDeclarations: [{ name: 'web_search' }],
    sessionDurationSeconds: 900,
    fetchImpl: (async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return jsonResponse({
        sessionId: 'gem-1',
        accessToken: 'auth_tokens/locked-1',
        model: GEMINI_DEFAULT_MODEL,
        expiresAt: '2026-12-04T18:15:00.000Z',
        newSessionExpiresAt: '2026-12-04T18:00:45.000Z',
      })
    }) as never,
  })

  assert.equal(credential.accessToken, 'auth_tokens/locked-1')
  assert.equal(capturedBody!['model'], 'gemini-4-live')
  assert.equal(capturedBody!['voiceName'], 'Charon')
  assert.equal(capturedBody!['systemInstruction'], 'Stay concise.')
  assert.equal(capturedBody!['sessionDurationSeconds'], 900)
})

test('voice settings use the deployment model and positive advisory targets', () => {
  assert.equal(resolveGeminiVoiceModel({ NESSIE_VOICE_GEMINI_MODEL: '  ' }), GEMINI_DEFAULT_MODEL)
  assert.equal(resolveGeminiVoiceModel({ NESSIE_VOICE_GEMINI_MODEL: '  custom  ' }), 'custom')
  assert.deepEqual(resolveVoiceLimits({ NESSIE_VOICE_MAX_TOOL_CALLS: '0', NESSIE_VOICE_MAX_DURATION_MS: '1.5' }),
    { maxDurationMs: 1_800_000, maxToolCalls: 40 })
  assert.deepEqual(resolveVoiceLimits({ NESSIE_VOICE_MAX_TOOL_CALLS: '7', NESSIE_VOICE_MAX_DURATION_MS: '9000' }),
    { maxDurationMs: 9000, maxToolCalls: 7 })
})

test('a saved voice selects its provider when the client supports it', () => {
  assert.equal(resolveCallProvider({ env: {} }), 'openai')
  assert.equal(resolveCallProvider({ env: {}, supportsFish: true }), 'fish')
  const env = { NESSIE_VOICE_PROVIDER: 'fish' }
  assert.equal(resolveCallProvider({ env, supportsFish: true }), 'fish')
  assert.equal(resolveCallProvider({ env }), 'openai')
  const openAiEnv = { NESSIE_VOICE_PROVIDER: 'openai' }
  assert.equal(resolveCallProvider({ env: openAiEnv, supportsFish: true, agentVoiceName: 'Clara' }), 'fish')
  assert.equal(resolveCallProvider({ env: openAiEnv, agentVoiceName: 'Clara' }), 'openai')
  assert.equal(resolveCallProvider({ requestedProvider: 'gemini', supportsFish: true, agentVoiceName: 'Clara' }), 'gemini')
  assert.equal(resolveCallProvider({ env, supportsFish: true, agentVoiceName: 'Charon' }), 'gemini')
  assert.equal(resolveCallProvider({ agentVoiceName: 'marin' }), 'openai')
  assert.equal(resolveCallProvider({ agentVoiceName: 'Charon' }), 'gemini')
  assert.equal(resolveCallProvider({ requestedProvider: 'gemini', agentVoiceName: 'marin' }), 'gemini')
  assert.equal(resolveCallProvider({ requestedProvider: 'openai', agentVoiceName: 'Charon' }), 'openai')

  assert.equal(resolveOpenAiVoiceName('cedar'), 'cedar')
  assert.equal(resolveOpenAiVoiceName('Charon'), 'cedar')
  assert.equal(resolveOpenAiVoiceName('Aoede'), 'coral')
  assert.equal(resolveVoiceName('Charon'), 'Charon')
  assert.equal(resolveVoiceName('marin'), 'Charon')
})

test('workspace concurrency caps reject excess simultaneous calls with 429', async () => {
  await assert.rejects(
    () =>
      assertActiveConcurrencyCap(
        {
          voiceSession: {
            count: async () => 5,
          },
        } as never,
        {
          userId: actorContext.actor.actorId,
          organizationId: actorContext.tenant.organizationId,
          teamId: actorContext.tenant.teamId,
          env: {
            NESSIE_VOICE_MAX_CONCURRENT_PER_USER: '10',
            NESSIE_VOICE_MAX_CONCURRENT_PER_WORKSPACE: '5',
          } as unknown as NodeJS.ProcessEnv,
        },
      ),
    (err: unknown) => err instanceof VoiceSessionError && err.code === 'VOICE_WORKSPACE_CONCURRENCY_LIMIT' && err.status === 429,
  )
})

test('no number of past calls or reconnects stops a new call or a reconnect', async () => {
  // A day with far more calls and rotations than any former allowance. Both
  // paths reach their authorization check independently of the historical count.
  const prisma = {
    voiceInstallation: { findFirst: async () => ({ id: 'installation' }) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn({
      agentTrigger: { createMany: async () => ({ count: 1 }), findUniqueOrThrow: async () => ({ enabled: true, status: 'active', id: 'trigger' }) },
      agentTriggerDelivery: { createMany: async () => ({ count: 1 }) },
      $queryRaw: async () => [{ admitted: true }],
    }),
    voiceSession: {
      count: async () => 0,
      aggregate: async () => ({ _count: { _all: 10_000 }, _sum: { rotationCount: 10_000 } }),
    },
  } as never
  const reachedLedger = (error: unknown) => error instanceof LedgerVoiceError

  await assert.rejects(startVoiceSession(prisma, {
    actorContext, agentId: 'agent', authSecret: 'secret', channelId: 'channel', threadId: 'thread',
    installation: { id: 'installation' } as never, ledgerIdentity: identity, provider: 'gemini',
    env: {} as NodeJS.ProcessEnv,
  }), reachedLedger)
  await assert.rejects(rotateVoiceSession(prisma, {
    actorContext, authSecret: 'secret', ledgerIdentity: identity, env: {} as NodeJS.ProcessEnv,
    session: { id: 'call', installationId: 'installation', model: GEMINI_DEFAULT_MODEL,
      rotationCount: 10_000 } as never,
  }), (error: unknown) => error instanceof VoiceSessionError && error.code === 'VOICE_SESSION_NOT_FOUND')
})

test('redactRequestLogUrl strips access_token, token, and key parameters', () => {
  const cleaned = redactRequestLogUrl('/api/v1/messaging/voice/sessions/1/stream?token=nvc1_secret&access_token=auth_secret&key=goog_key&safe=1')
  assert.equal(cleaned, '/api/v1/messaging/voice/sessions/1/stream?token=[REDACTED]&access_token=[REDACTED]&key=[REDACTED]&safe=1')
})

test('direct Fish and OpenAI calls can recover transcripts without client usage reports', () => {
  assert.equal(isOpenAiVoiceModel('gpt-live-1.1'), true)
  assert.equal(isOpenAiVoiceModel('gpt-realtime-2.1'), true)
  assert.equal(isOpenAiVoiceModel('gemini-4-live'), false)

  const lines = [{ speaker: 'user' as const, text: 'Hello', atMs: 100 }]
  assert.doesNotThrow(() => assertTranscriptPlausible({ model: 'live-3', lastUsageSequence: 0 }, lines))
  assert.doesNotThrow(() =>
    assertTranscriptPlausible({ model: 'gpt-live-1.1', lastUsageSequence: 0 } as never, lines),
  )
  assert.throws(
    () => assertTranscriptPlausible({ model: 'gemini-4-live', lastUsageSequence: 0 } as never, lines),
    (err: unknown) => err instanceof VoiceSessionError && err.code === 'VOICE_TRANSCRIPT_UNSUPPORTED',
  )
})

test('POST /api/v1/messaging/voice/sessions/:sessionId/webrtc rejects non-OpenAI sessions with 409', async () => {
  const app = Fastify()
  registerVoiceRoutes(app, {
    prisma: {
      voiceSession: {
        findFirst: async () => ({
          id: '00000000-0000-4000-8000-000000000099',
          organizationId: actorContext.tenant.organizationId,
          userId: actorContext.actor.actorId,
          status: 'active',
          model: 'gemini-4-live',
        }),
      },
    },
    authSecret: 'test',
    fileService: {},
    ledgerIdentity: null,
    loadPersonalAssistantState: async () => null,
    requireActorContext: () => actorContext,
    requireUserActor: () => true,
  } as never)

  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/messaging/voice/sessions/00000000-0000-4000-8000-000000000099/webrtc',
    payload: { sdp: 'v=0\r\n' },
  })
  await app.close()

  assert.equal(response.statusCode, 409)
  assert.equal(response.json().error.code, 'VOICE_WEBRTC_UNSUPPORTED')
})
