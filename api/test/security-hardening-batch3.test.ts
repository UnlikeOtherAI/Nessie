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
    organizationMember: { findFirst: async () => null },
    teamMember: { findFirst: async () => null },
  } as unknown as PrismaClient
  let actor = makeActor({ roles: ['member'], teamId: TEAM_A })
  registerKnowledgeStorageUsageRoutes(app, {
    prisma,
    fileService: {
      currentUsage: async () => ({ usedBytes: 10n, limitBytes: 100n }),
      usageForScope: async () => 10n,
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

    const otherUploaderRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/storage-usage?scopeType=uploader&scopeId=${USER_2}`,
    })
    assert.equal(otherUploaderRes.statusCode, 403)

    const selfUploaderRes = await app.inject({
      method: 'GET',
      url: `/api/v1/knowledge/storage-usage?scopeType=uploader&scopeId=${USER_1}`,
    })
    assert.equal(selfUploaderRes.statusCode, 200)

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
