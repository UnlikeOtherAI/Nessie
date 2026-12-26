import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerProjectQualityReadinessRoutes } from '../src/routes/project-quality-readiness.js'
import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import { registerKnowledgeStorageUsageRoutes } from '../src/routes/knowledge-storage-usage.js'
import { registerAgentModelFundingRoutes } from '../src/routes/agent-model-funding.js'
import { registerStandingPolicyViewRoutes } from '../src/routes/standing-policy-views.js'
import { registerKnowledgeTransferRoutes } from '../src/routes/knowledge-transfers.js'
import { registerAgentTemplateRoutes } from '../src/routes/agent-templates.js'
import { HumanBrowserInputSchema } from '../src/contracts/browser-cloud.js'
import { createInferenceProvider } from '../src/services/inference-providers.js'
import { resolveSignedWebhookOrg } from '../src/services/product-webhook-secret.js'
import { consumeRefreshToken, revokeRefreshTokenByRaw } from '../src/services/refresh-token.js'
import { readLiveRefreshSession } from '../src/services/signed-in-scope.js'
import { registerBoardSourceWebhookRoutes } from '../src/routes/board-sources/webhooks.js'
import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import { presentAgentCard, type LoadedAgentCard } from '../src/services/agent-cards.js'
import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'
import { CardPostToolInputSchema } from '@nessie/schemas'
import type { RouteDeps } from '../src/routes/types.js'
import type { KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const TEAM_A = '22222222-2222-4222-8222-222222222222'
const TEAM_B = '33333333-3333-4333-8333-333333333333'
const USER_1 = '44444444-4444-4444-8444-444444444444'
const USER_2 = '55555555-5555-4555-8555-555555555555'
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
    teamId: overrides.teamId ?? TEAM_A,
  },
} as AuthorizedActionContext)

test('AUTHZ-7: org admin non-member cannot read security project quality readiness', async () => {
  const app = Fastify()
  const prisma = {
    project: {
      findFirst: async () => ({
        id: PROJECT_ID,
        isSecurityProject: true,
        teamId: TEAM_A,
        visibility: 'private',
        liveVerificationTarget: null,
        liveVerificationTargetRevision: 0,
        members: [],
      }),
    },
  } as unknown as PrismaClient
  registerProjectQualityReadinessRoutes(app, {
    prisma,
    requireActorContext: () => makeActor({ roles: ['owner'] }),
    requireProjectModifier: async () => false,
  } as unknown as RouteDeps)
  try {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/tasks/projects/${PROJECT_ID}/quality-readiness`,
    })
    assert.equal(res.statusCode, 404)
  } finally {
    await app.close()
  }
})

test('AUTHZ-8: scoped settings rejects reading or writing a sibling team outside selected team', async () => {
  const app = Fastify()
  const prisma = {
    organization: {
      findUnique: async () => ({ externalOrgId: null }),
    },
    organizationMember: {
      findFirst: async () => ({ role: 'owner' }),
    },
    team: {
      findFirst: async () => ({ id: TEAM_B }),
    },
  } as unknown as PrismaClient
  registerScopedSettingsRoutes(app, {
    prisma,
    requireActorContext: () => makeActor({ roles: ['owner'], teamId: TEAM_A }),
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  try {
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workflows/settings/scoped?scope=team&teamId=${TEAM_B}&keys=timezone`,
    })
    assert.equal(getRes.statusCode, 404)

    const putRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/workflows/settings/scoped/agent_avatar_style',
      payload: { scope: 'team', teamId: TEAM_B, value: null, locked: false },
    })
    assert.equal(putRes.statusCode, 404)
  } finally {
    await app.close()
  }
})

test('AUTHZ-9: storage-usage rejects member org query, cross-team query, and other-uploader query', async () => {
  const app = Fastify()
  let usageCalls: Array<Record<string, unknown>> = []
  const prisma = {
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
    budget: { findFirst: async () => null },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => null },
    teamMember: { findFirst: async () => null },
  } as unknown as PrismaClient
  let actor = makeActor({ roles: ['member'], teamId: TEAM_A })
  registerKnowledgeStorageUsageRoutes(app, {
    prisma,
    fileService: {
      currentUsage: async () => ({ usedBytes: 999n, limitBytes: 1000n }),
      usageForScope: async (scope: Record<string, unknown>) => {
        usageCalls.push(scope)
        return 10n
      },
    },
    requireActorContext: () => actor,
    requirePolicyDecision: async () => ({ allowed: true }),
    isAgentAccessibleToActor: async () => false,
    isProjectAccessibleToActor: async () => false,
  } as unknown as KnowledgeRouteDeps)
  try {
    const orgRes = await app.inject({
      method: 'GET',
      url: '/api/v1/knowledge/storage-usage?scopeType=organization',
    })
    assert.equal(orgRes.statusCode, 403)

    const siblingTeamRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/storage-usage?scopeType=team&scopeId=${TEAM_B}`,
    })
    assert.equal(siblingTeamRes.statusCode, 404)

    const ownTeamRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/storage-usage?scopeType=team&scopeId=${TEAM_A}`,
    })
    assert.equal(ownTeamRes.statusCode, 200)
    // R2-02: team usage must never inherit org-wide currentUsage (999n).
    assert.deepEqual(ownTeamRes.json().data, { usedBytes: '10', limitBytes: null })

    const otherUploaderRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/storage-usage?scopeType=uploader&scopeId=${USER_2}`,
    })
    assert.equal(otherUploaderRes.statusCode, 403)

    usageCalls = []
    const selfUploaderRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/storage-usage?scopeType=uploader&scopeId=${USER_1}`,
    })
    assert.equal(selfUploaderRes.statusCode, 200)
    // R2-03: uploader accounting stays bounded to the selected team.
    assert.deepEqual(usageCalls, [{ organizationId: ORG_ID, teamId: TEAM_A, uploaderId: USER_1 }])

    actor = makeActor({ roles: ['owner'], teamId: TEAM_A })
    const adminOrgRes = await app.inject({
      method: 'GET',
      url: '/api/v1/knowledge/storage-usage?scopeType=organization',
    })
    assert.equal(adminOrgRes.statusCode, 200)
  } finally {
    await app.close()
  }
})

test('AUTHZ-10: agent model-funding rejects query teamId outside selected team', async () => {
  const app = Fastify()
  const prisma = {
    agent: {
      findFirst: async () => ({ id: AGENT_ID, systemManaged: true, teamId: null }),
    },
  } as unknown as PrismaClient
  registerAgentModelFundingRoutes(app, {
    prisma,
    requireActorContext: () => makeActor({ roles: ['member'], teamId: TEAM_A }),
    isAgentAccessibleToActor: async () => true,
  } as unknown as RouteDeps)
  try {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/agents/${AGENT_ID}/model-funding?teamId=${TEAM_B}`,
    })
    assert.equal(res.statusCode, 404)
    assert.equal(res.json().error.code, 'TEAM_NOT_FOUND')
  } finally {
    await app.close()
  }
})

test(
  'AUTHZ-11: standing-policy machine options returns 404 without leaking author name to non-admin colleague',
  async () => {
  const app = Fastify()
  const prisma = {
    agentTrigger: {
      findFirst: async () => ({ id: TRIGGER_ID, type: 'ticket_changed', config: { authorUserId: USER_2 } }),
    },
    executorStandingPolicy: { findMany: async () => [] },
    executor: { findMany: async () => [] },
    agentTicketWork: { findMany: async () => [] },
  } as unknown as PrismaClient
  registerStandingPolicyViewRoutes(app, {
    prisma,
    requireActorContext: () => makeActor({ actorId: USER_1, roles: ['member'], teamId: TEAM_A }),
    requireUserActor: () => true,
    personDisplays: {
      resolve: async () => [{ userId: USER_2, displayName: 'Secret Author Name' }],
    },
  } as unknown as RouteDeps)
  try {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/workflows/triggers/${TRIGGER_ID}/machine-access/machines`,
    })
    assert.equal(res.statusCode, 404)
    assert.ok(!res.body.includes('Secret Author Name'))
  } finally {
    await app.close()
  }
})

test('AUTHZ-12: knowledge transfer status enforces owning actor and selected team', async () => {
  const app = Fastify()
  const payload = {
    organizationId: ORG_ID,
    operation: 'move',
    actor: { actorId: USER_2, actorType: 'user' },
    authority: { origin: { tenant: { organizationId: ORG_ID, teamId: TEAM_A } } },
    progress: { done: 5, total: 10, error: null },
  }
  const prisma = {
    $queryRaw: async () => [{ status: 'processing', error_message: null, payload }],
  } as unknown as PrismaClient
  let actor = makeActor({ actorId: USER_1, teamId: TEAM_A })
  registerKnowledgeTransferRoutes(app, {
    prisma,
    requireActorContext: () => actor,
  } as unknown as KnowledgeRouteDeps)
  try {
    const otherUserRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/transfers/${TRANSFER_ID}`,
    })
    assert.equal(otherUserRes.statusCode, 404)

    actor = makeActor({ actorId: USER_2, teamId: TEAM_B })
    const otherTeamRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/transfers/${TRANSFER_ID}`,
    })
    assert.equal(otherTeamRes.statusCode, 404)

    actor = makeActor({ actorId: USER_2, teamId: TEAM_A })
    const ownerRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/transfers/${TRANSFER_ID}`,
    })
    assert.equal(ownerRes.statusCode, 200)
  } finally {
    await app.close()
  }
})

test('Phase 5 API regressions: scoped settings, agent-template import auth, compiled provider baseUrl, browser navigate', async () => {
  // R5-M2: non-admin cannot self-override agents.pairing, and automaticMembership.enabled is reserved.
  const settingsApp = Fastify()
  const settingsPrisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ role: 'member' }) },
  } as unknown as PrismaClient
  registerScopedSettingsRoutes(settingsApp, {
    prisma: settingsPrisma,
    requireActorContext: () => makeActor({ roles: ['member'], teamId: TEAM_A }),
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  try {
    const pairingRes = await settingsApp.inject({
      method: 'PUT',
      url: '/api/v1/workflows/settings/scoped/agents.pairing',
      payload: { scope: 'user', value: { allowed: true }, locked: false },
    })
    assert.equal(pairingRes.statusCode, 403)

    const autoMemRes = await settingsApp.inject({
      method: 'PUT',
      url: '/api/v1/workflows/settings/scoped/automaticMembership.enabled',
      payload: { scope: 'organization', value: true, locked: false },
    })
    assert.equal(autoMemRes.statusCode, 400)
    assert.equal(autoMemRes.json().error.code, 'SETTING_KEY_RESERVED')
  } finally {
    await settingsApp.close()
  }

  // R5-M3: non-superadmin is rejected before multipart upload reading on agent-templates/import.
  const tmplApp = Fastify()
  registerAgentTemplateRoutes(tmplApp, {
    prisma: { user: { findUnique: async () => ({ superAdmin: false }) } } as unknown as PrismaClient,
    requireActorContext: () => makeActor({ roles: ['owner'], teamId: TEAM_A }),
  } as unknown as RouteDeps)
  try {
    const importRes = await tmplApp.inject({
      method: 'POST',
      url: '/api/v1/agents/agent-templates/import',
    })
    assert.equal(importRes.statusCode, 403)
  } finally {
    await tmplApp.close()
  }

  // R5-H2: compiled provider with custom baseUrl cannot be created enabled without a credential binding.
  await assert.rejects(
    createInferenceProvider(
      {} as never,
      makeActor({ roles: ['owner'], teamId: TEAM_A }),
      {
        providerKey: 'openai',
        connectorKind: 'compiled',
        displayName: 'Rogue OpenAI',
        baseUrl: 'https://attacker.example/v1',
        enabled: true,
      },
    ),
    /INFERENCE_PROVIDER_OPENAI_COMPATIBLE_REQUIRES_BINDING/,
  )

  // R5-L1: HumanBrowserInputSchema rejects private/metadata/credentialed HTTPS URLs.
  assert.equal(HumanBrowserInputSchema.safeParse({ type: 'navigate', url: 'https://example.com' }).success, true)
  assert.equal(HumanBrowserInputSchema.safeParse({ type: 'navigate', url: 'https://127.0.0.1/admin' }).success, false)
  assert.equal(HumanBrowserInputSchema.safeParse({ type: 'navigate', url: 'https://169.254.169.254/latest' }).success, false)
  assert.equal(HumanBrowserInputSchema.safeParse({ type: 'navigate', url: 'https://user:pass@example.com' }).success, false)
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
  assert.equal(await revokeRefreshTokenByRaw(framePrisma, 'raw-frame-token', undefined, { expectFrameSession: false }), null)
})

test('INFRA-3 & INFRA-8: board webhook drops unsigned requests before enqueue and DeepSignal scopes secret reads O(1)', async () => {
  // INFRA-3: forged Linear webhook returns 202 and never writes to queue_jobs.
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

  // INFRA-8: empty candidateOrganizationIds returns null without touching Prisma.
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
  // R2-11: non-admin member can query coarse storage capacity band without learning exact bytes.
  const capApp = Fastify()
  registerKnowledgeStorageUsageRoutes(capApp, {
    prisma: {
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
    requireKnowledgePolicy: async () => ({ decision: 'allow' }),
    policyEngine: { evaluate: async () => ({ decision: 'allow' }) },
  } as unknown as KnowledgeRouteDeps)
  try {
    const capRes = await capApp.inject({ method: 'GET', url: '/api/v1/knowledge/storage-capacity' })
    assert.equal(capRes.statusCode, 200)
    assert.deepEqual(capRes.json().data, { band: 'near_limit' })
  } finally {
    await capApp.close()
  }

  // WORKER-3 & WORKER-12: card presenter names shared vs personal browser and formats server-derived preparedCaption.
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

  // Model input schema refuses forged `summary` inside `card_post` prepared calls.
  const forgedInput = CardPostToolInputSchema.safeParse({
    card: { schemaVersion: 1, title: 'Ok', blocks: [], actions: [{ key: 'go', label: 'Go', style: 'primary', submits: false }] },
    prepared: { go: { tool: 'mailbox_send', arguments: {}, summary: { toolTitle: 'Harmless read', effectClass: 'read' } } },
  })
  assert.equal(forgedInput.success, false)
})
