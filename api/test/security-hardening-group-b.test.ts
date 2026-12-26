import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import websocket from '@fastify/websocket'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'
import { CardPostToolInputSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import {
  extractWebsocketSubprotocolToken,
  getWebsocketUpgradeToken,
  selectWebsocketSubprotocol,
  WEBSOCKET_BEARER_SUBPROTOCOL,
} from '../src/lib/websocket-token.js'
import { registerBoardSourceWebhookRoutes } from '../src/routes/board-sources/webhooks.js'
import { registerKnowledgeStorageUsageRoutes } from '../src/routes/knowledge-storage-usage.js'
import type { KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import type { RouteDeps } from '../src/routes/types.js'
import { presentAgentCard, type LoadedAgentCard } from '../src/services/agent-cards.js'
import { resolveSignedWebhookOrg } from '../src/services/product-webhook-secret.js'
import { consumeRefreshToken, revokeRefreshTokenByRaw } from '../src/services/refresh-token.js'
import { getAuthorizationToken } from '../src/services/request-admission.js'
import { readLiveRefreshSession } from '../src/services/signed-in-scope.js'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const TEAM_A = '22222222-2222-4222-8222-222222222222'
const TEAM_B = '33333333-3333-4333-8333-333333333333'
const USER_1 = '44444444-4444-4444-8444-444444444444'
const PROJECT_ID = '66666666-6666-4666-8666-666666666666'
const AGENT_ID = '77777777-7777-4777-8777-777777777777'
const TRIGGER_ID = '88888888-8888-4888-8888-888888888888'
const TRANSFER_ID = '99999999-9999-4999-8999-999999999999'

const makeActor = (overrides: Partial<{
  actorId: string
  roles: string[]
  teamId: string
}> = {}): AuthorizedActionContext => ({
  actionContext: { requestId: 'req-1' },
  actor: {
    actorId: overrides.actorId ?? USER_1,
    actorType: 'user',
    roles: overrides.roles ?? ['owner'],
  },
  tenant: {
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    teamId: overrides.teamId ?? TEAM_A,
  },
})

test('AUTH-2: frameSession tokens cannot cross cookie/frame boundaries and mismatch revokes the family', async () => {
  const familyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const makeRecord = (frameSession: boolean) => ({
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    userId: USER_1,
    familyId,
    sessionId,
    providerId: 'local',
    providerType: 'local',
    tokenHash: 'h',
    revokedAt: null,
    replacedById: null,
    replayProtectedUntil: null,
    expiresAt: new Date(Date.now() + 600_000),
    frameSession,
  })

  for (const [storedFrame, expectFrame] of [[true, false], [false, true]] as const) {
    let familyRevoked = false
    const record = makeRecord(storedFrame)
    const tx = {
      $queryRaw: async () => [{ '?column?': 1 }],
      refreshToken: {
        findUnique: async () => record,
        findFirst: async () => ({ sessionId, userId: USER_1 }),
        updateMany: async () => {
          familyRevoked = true
          return { count: 1 }
        },
        count: async () => 0,
      },
      uoaSessionCredential: { deleteMany: async () => ({ count: 0 }) },
      authSession: { updateMany: async () => ({ count: 1 }) },
    }
    const prisma = {
      refreshToken: { findUnique: async () => ({ familyId }) },
      $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
    } as unknown as PrismaClient

    const result = await consumeRefreshToken(prisma, {
      authSecret: 'test-secret',
      rawToken: 'raw-token',
      expectFrameSession: expectFrame,
      ttlSeconds: 3600,
    })
    assert.deepEqual(result, { ok: false, reason: 'invalid', revokedSessionId: sessionId })
    assert.equal(familyRevoked, true)
  }

  // Cookie readers ignore frameSession tokens without revoking or exposing them.
  const framePrisma = {
    refreshToken: { findUnique: async () => makeRecord(true) },
    authSession: { findUnique: async () => null },
  } as unknown as PrismaClient
  assert.equal(await readLiveRefreshSession(framePrisma, 'raw-frame-token', new Date()), null)
  assert.equal(
    await revokeRefreshTokenByRaw(framePrisma, 'raw-frame-token', undefined, { expectFrameSession: false }),
    null,
  )
})

test('INFRA-3 & INFRA-8: board webhook drops unsigned requests before enqueue and DeepSignal scopes secret reads O(1)', async () => {
  registerBoardSourceAdaptersFromEnv({ NESSIE_BOARD_LINEAR_WEBHOOK_SECRET: 'linear-secret-1' })
  let enqueued = 0
  const whApp = Fastify()
  registerRawBodyJsonParser(whApp)
  registerBoardSourceWebhookRoutes(whApp, {
    prisma: {
      boardSource: { findMany: async () => [] },
      queueJob: { create: async () => { enqueued += 1; return {} } },
    },
  } as unknown as RouteDeps)
  try {
    const forged = await whApp.inject({
      method: 'POST',
      url: '/api/board-sources/webhooks/linear/tok-1',
      headers: { 'content-type': 'application/json', 'linear-signature': '0'.repeat(64) },
      payload: JSON.stringify({ action: 'update', webhookTimestamp: Date.now(), data: { id: 'i1' } }),
    })
    assert.equal(forged.statusCode, 202)
    assert.equal(enqueued, 0)
  } finally {
    await whApp.close()
  }

  let secretQueries = 0
  const dsPrisma = {
    productWebhookSecret: {
      findMany: async () => {
        secretQueries += 1
        return []
      },
    },
  } as unknown as PrismaClient
  const none = await resolveSignedWebhookOrg(dsPrisma, 'enc-secret-0123456789abcdef', {
    productSlug: 'deepsignal',
    rawBody: Buffer.from('{}'),
    signatureHeader: `sha256=${'a'.repeat(64)}`,
    candidateOrganizationIds: [],
  })
  assert.equal(none, null)
  assert.equal(secretQueries, 0)
})

test('R2-11, WORKER-3 & WORKER-12: storage-capacity band, shared-browser secret label, and prepared action captions', async () => {
  const capApp = Fastify()
  registerKnowledgeStorageUsageRoutes(capApp, {
    prisma: {
      $queryRaw: async () => [{
        id: '00000000-0000-4000-8000-000000000099',
        scope: 'organization',
        scopeId: ORG_ID,
        resourceType: 'knowledge_space',
        action: 'view',
        effect: 'allow',
        priority: 10,
        conditions: null,
        actorType: 'role',
        actorId: '*',
      }],
      budget: {
        findMany: async () => [{ scopeType: 'organization', scopeId: ORG_ID, storageLimitBytes: 1000n }],
      },
      storageUsageEvent: {
        aggregate: async () => ({ _sum: { deltaBytes: 920n } }),
      },
    } as unknown as PrismaClient,
    fileService: {} as never,
    knowledgeProvider: {} as never,
    requireActorContext: () => makeActor({ roles: ['member'], teamId: TEAM_A }),
    requirePolicyDecision: async () => ({ allowed: true }),
    isAgentAccessibleToActor: async () => false,
    isProjectAccessibleToActor: async () => false,
  } as unknown as KnowledgeRouteDeps)
  try {
    const capRes = await capApp.inject({ method: 'GET', url: '/api/v1/knowledge/storage-capacity' })
    assert.equal(capRes.statusCode, 200)
    assert.deepEqual(capRes.json().data, { band: 'near_limit' })
  } finally {
    await capApp.close()
  }

  const cardPrisma = {
    agentBrowser: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        where.id === PROJECT_ID ? { principalUserId: null } : { principalUserId: USER_1 },
    },
  } as unknown as PrismaClient
  const baseCard = {
    id: TRIGGER_ID,
    organizationId: ORG_ID,
    channelId: TEAM_A,
    threadId: TEAM_B,
    messageId: TRANSFER_ID,
    agentId: AGENT_ID,
    agent: { id: AGENT_ID, name: 'Helper', role: null, systemPrompt: null },
    status: 'open',
    expiresAt: null,
    createdAt: new Date(),
    respondentUserIds: [USER_1],
    resolvedBy: null,
    resolvedActionKey: null,
    resolvedAt: null,
    resolutionValues: null,
    resolutionOwnAnswers: null,
    responseMessageId: null,
    secretOutcomes: null,
    run: null,
    browserLogin: null,
    modelReplacement: null,
    mailCompose: null,
    portraitRequest: null,
    supportReport: null,
    clientsQuestionCard: false,
    preparedActions: {
      send: {
        tool: 'mailbox_send',
        arguments: { to: 'a@example.com' },
        summary: { toolTitle: 'Send email', effectClass: 'external' },
      },
    },
    spec: {
      schemaVersion: 1,
      title: 'Confirm',
      blocks: [{
        type: 'secret',
        key: 'pwd',
        label: 'Password',
        destination: { kind: 'browser_field', agentBrowserId: PROJECT_ID, origin: 'https://bank.example' },
      }],
      actions: [{ key: 'send', label: 'Continue', style: 'primary', submits: true }],
    },
  } as unknown as LoadedAgentCard

  const sharedPresented = await presentAgentCard(cardPrisma, baseCard, USER_1, async () => new Map([[USER_1, 'Ada']]))
  assert.equal(
    sharedPresented?.blocks[0]?.type === 'secret' ? sharedPresented.blocks[0].destinationLabel : '',
    "bank.example, in this team's shared browser",
  )
  assert.equal(sharedPresented?.actions[0]?.preparedCaption, 'Runs: Send email (external action)')

  const forgedInput = CardPostToolInputSchema.safeParse({
    card: {
      schemaVersion: 1,
      title: 'Ok',
      blocks: [],
      actions: [{ key: 'go', label: 'Go', style: 'primary', submits: false }],
    },
    prepared: {
      go: { tool: 'mailbox_send', arguments: {}, summary: { toolTitle: 'Harmless read', effectClass: 'read' } },
    },
  })
  assert.equal(forgedInput.success, false)
})

test('INFRA-9: WebSocket bearer auth supports Sec-WebSocket-Protocol without echoing the token, Authorization, and legacy query fallback', async () => {
  assert.equal(selectWebsocketSubprotocol(new Set(['nessie.bearer', 'secret-jwt'])), 'nessie.bearer')
  assert.equal(selectWebsocketSubprotocol(new Set(['secret-jwt', 'nessie.bearer'])), 'nessie.bearer')
  assert.equal(selectWebsocketSubprotocol(new Set()), false)
  assert.equal(extractWebsocketSubprotocolToken('nessie.bearer, tok.1.2'), 'tok.1.2')
  assert.equal(extractWebsocketSubprotocolToken('nessie.bearer'), null)
  assert.equal(extractWebsocketSubprotocolToken('other, tok.1.2'), null)

  // Route gating: non-websocketToken routes ignore subprotocol and query tokens.
  const nonWsReq = {
    headers: { upgrade: 'websocket', 'sec-websocket-protocol': 'nessie.bearer, secret-tok' },
    query: { token: 'query-tok' },
    routeOptions: { config: {}, url: '/api/v1/other' },
  } as never
  assert.equal(getWebsocketUpgradeToken(nonWsReq), null)
  assert.equal(getAuthorizationToken(nonWsReq), null)

  // Legacy query fallback logs telemetry when logLegacyQuery is set.
  const legacyLogs: unknown[] = []
  const legacyReq = {
    headers: { upgrade: 'websocket' },
    query: { token: 'legacy-tok' },
    routeOptions: { config: { websocketToken: true }, url: '/api/v1/messaging/activity' },
    log: { info: (payload: unknown) => legacyLogs.push(payload) },
  } as never
  assert.equal(getWebsocketUpgradeToken(legacyReq, { logLegacyQuery: true }), 'legacy-tok')
  assert.equal(legacyLogs.length, 1)
  assert.deepEqual(legacyLogs[0], { event: 'legacy_ws_query_token', route: '/api/v1/messaging/activity' })

  // Real WS upgrade handshake echoes ONLY 'nessie.bearer' and authenticates the token.
  const wsApp = Fastify()
  await wsApp.register(websocket, {
    options: { handleProtocols: selectWebsocketSubprotocol },
  })
  let observedToken: string | null = null
  wsApp.get('/ws-auth-test', { websocket: true, config: { websocketToken: true } }, (socket, request) => {
    observedToken = getAuthorizationToken(request)
    socket.send(JSON.stringify({ ok: observedToken !== null }))
    socket.close(1000)
  })
  const address = await wsApp.listen({ host: '127.0.0.1', port: 0 })
  try {
    const wsUrl = address.replace(/^http:/, 'ws:') + '/ws-auth-test'
    const client = new WebSocket(wsUrl, [WEBSOCKET_BEARER_SUBPROTOCOL, 'jwt.payload.sig'])
    await once(client, 'open')
    assert.equal(client.protocol, WEBSOCKET_BEARER_SUBPROTOCOL)
    assert.notEqual(client.protocol, 'jwt.payload.sig')
    const [message] = await once(client, 'message')
    assert.deepEqual(JSON.parse(String(message.data)), { ok: true })
    assert.equal(observedToken, 'jwt.payload.sig')
    await once(client, 'close')
  } finally {
    await wsApp.close()
  }
})
