import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AdminOverviewResponse,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { registerAdminOverviewRoutes } from '../src/sections/billing-platform/routes/admin-overview.js'
import { listAccounts } from '../src/sections/identity/services/accounts/account-reads.js'

/**
 * Admin › Overview on an install with no sign-in provider, against a real
 * database: each count is the set the page it opens shows — the accounts a
 * team or the organisation holds that need attention (a team's shared
 * mailboxes and its cloud browser account alike), the models the
 * organisation or one team turned off that agents still run on — and each is
 * counted for the people that page answers to.
 */

const suite = 'd9f3'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const projectId = id('00000002')
const designId = id('00000003')
const salesId = id('00000004')
const providerId = id('00000005')
const ownerId = id('00000010')
const adminId = id('00000011')
const memberId = id('00000012')
const userIds = [ownerId, adminId, memberId]

const SERVICE = `svc-${suite}`
const ORG_OFF = `org-off-${suite}`
const TEAM_OFF = `team-off-${suite}`

const dbTest = process.env.DATABASE_URL ? test : test.skip

const actorFor = (userId: string, role: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [role] },
  tenant: {
    organizationId: parseOrganizationId(orgId),
    projectId: parseProjectId(projectId),
    teamId: parseTeamId(designId),
  },
  actionContext: { requestId: `req-overview-${userId}`, teamId: parseTeamId(designId) },
} as AuthorizedActionContext)

const cleanup = async (prisma: PrismaClient) => {
  await prisma.agent.deleteMany({ where: { organizationId: orgId } })
  await prisma.teamInferenceModelAvailability.deleteMany({ where: { teamId: { in: [designId, salesId] } } })
  await prisma.inferenceModel.deleteMany({ where: { organizationId: orgId } })
  await prisma.inferenceProvider.deleteMany({ where: { organizationId: orgId } })
  await prisma.cloudBrowserConnection.deleteMany({ where: { organizationId: orgId } })
  await prisma.mailboxConnection.deleteMany({ where: { organizationId: orgId } })
  await prisma.team.deleteMany({ where: { id: { in: [designId, salesId] } } })
  await prisma.project.deleteMany({ where: { id: projectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const mailbox = (label: string, fields: Record<string, unknown>) => ({
  address: `${label}@acme.test`,
  imapHost: 'imap.acme.test',
  imapPort: 993,
  label,
  organizationId: orgId,
  smtpHost: 'smtp.acme.test',
  smtpPort: 587,
  username: label,
  ...fields,
})

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `org-overview-${suite}` } })
  await prisma.user.createMany({
    data: [
      { id: ownerId, displayName: 'Olivia Owner' },
      { id: adminId, displayName: 'Adam Admin' },
      { id: memberId, displayName: 'Mia Member' },
    ].map((user, index) => ({ ...user, email: `overview-${suite}-${index}@test.local` })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, role: 'owner', userId: ownerId },
      { organizationId: orgId, role: 'admin', userId: adminId },
      { organizationId: orgId, role: 'member', userId: memberId },
    ],
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.createMany({
    data: [
      { id: designId, name: `Design ${suite}`, projectId },
      { id: salesId, name: `Sales ${suite}`, projectId },
    ],
  })
  await prisma.mailboxConnection.createMany({
    data: [
      mailbox(`design-1-${suite}`, { status: 'needs_reauthorization', teamId: designId }),
      mailbox(`design-2-${suite}`, { status: 'needs_reauthorization', teamId: designId }),
      mailbox(`sales-${suite}`, { status: 'active', teamId: salesId }),
      // A person's own mailbox is theirs to reconnect, not the organisation's.
      mailbox(`personal-${suite}`, { ownerUserId: memberId, status: 'needs_reauthorization' }),
    ],
  })
  const browser = (label: string, fields: Record<string, unknown>) => ({
    apiKeyRef: `secret_browserbase_${label}_${suite}`,
    createdByUserId: ownerId,
    organizationId: orgId,
    ...fields,
  })
  await prisma.cloudBrowserConnection.createMany({
    data: [
      browser('company', { scope: 'organization', status: 'needs_attention' }),
      // A team's own account is the company's too: Sales' needs a new key.
      browser('sales', { healthReason: 'auth_failed', scope: 'team', status: 'needs_attention', teamId: salesId }),
      browser('design', { scope: 'team', status: 'active', teamId: designId }),
      // A person's own account is theirs to fix, never an administrator's item.
      browser('personal', { scope: 'user', status: 'needs_attention', userId: memberId }),
    ],
  })
  await prisma.inferenceProvider.create({
    data: {
      connectorKind: 'compiled',
      createdByActorId: ownerId,
      displayName: 'Service',
      id: providerId,
      organizationId: orgId,
      providerKey: SERVICE,
      updatedByActorId: ownerId,
    },
  })
  await prisma.inferenceModel.create({
    data: {
      createdByActorId: ownerId,
      enabled: false,
      model: ORG_OFF,
      organizationId: orgId,
      providerId,
      updatedByActorId: ownerId,
    },
  })
  await prisma.teamInferenceModelAvailability.create({
    data: {
      createdByActorId: ownerId,
      enabled: false,
      model: TEAM_OFF,
      provider: SERVICE,
      teamId: salesId,
      updatedByActorId: ownerId,
    },
  })
  const agent = (name: string, fields: Record<string, unknown>) => ({
    name, organizationId: orgId, provider: SERVICE, teamId: designId, ...fields,
  })
  await prisma.agent.createMany({
    data: [
      agent('On the retired model', { model: ORG_OFF }),
      agent('Also on it', { model: ORG_OFF, teamId: salesId }),
      // Deleted agents do not keep a model in use.
      agent('Deleted', { deletedAt: new Date(), model: ORG_OFF }),
      agent('Sales on its own retired model', { model: TEAM_OFF, teamId: salesId }),
      // Design never turned that model off; its agent on it is nobody's item.
      agent('Design on it', { model: TEAM_OFF }),
    ],
  })
}

type Answer = { body: { data: AdminOverviewResponse; error?: { code: string } }; status: number }

const withApp = async (
  actor: AuthorizedActionContext,
  run: (inject: () => Promise<Answer>, prisma: PrismaClient) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const app = Fastify({ logger: false })
  try {
    await cleanup(prisma)
    await seed(prisma)
    await app.register(async (scoped) => {
      registerAdminOverviewRoutes(scoped, {
        config: { automaticMembership: { enabled: false } },
        prisma,
        requireActorContext: () => actor,
      } as unknown as Parameters<typeof registerAdminOverviewRoutes>[1])
    }, { prefix: '/api/v1/billing-platform' })
    await run(async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/overview' })
      return { body: res.json() as { data: AdminOverviewResponse }, status: res.statusCode }
    }, prisma)
  } finally {
    await app.close()
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

dbTest('the owner is told everything that needs deciding, counted as the pages count it', async () => {
  await withApp(actorFor(ownerId, 'owner'), async (inject) => {
    const { body, status } = await inject()
    assert.equal(status, 200)
    assert.deepEqual(body.data.unavailable, [])
    assert.deepEqual(body.data.items, [
      { count: 2, kind: 'accounts_need_attention', teamId: designId },
      // Sales' only account needing attention is its cloud browser account.
      { count: 1, kind: 'accounts_need_attention', teamId: salesId },
      { count: 1, kind: 'accounts_need_attention' },
      { agents: 2, kind: 'models_disabled_in_use', models: 1 },
      { agents: 1, kind: 'models_disabled_in_use', models: 1, teamId: salesId },
    ])
  })
})

dbTest('each account count is what Company connections lists as needing attention at that scope', async () => {
  await withApp(actorFor(ownerId, 'owner'), async (inject, prisma) => {
    const { body } = await inject()
    const viewer = { isManager: true, isOwner: true, organizationId: orgId, userId: ownerId }
    const scopes = [
      { key: designId, scope: { kind: 'team', teamId: designId } },
      { key: salesId, scope: { kind: 'team', teamId: salesId } },
      { key: 'organisation', scope: { kind: 'organisation' } },
    ] as const
    for (const { key, scope } of scopes) {
      const listed = (await listAccounts(prisma, viewer, scope))
        .filter((account) => account.status.word === 'needs_attention').length
      const item = body.data.items.find((candidate) => candidate.kind === 'accounts_need_attention'
        && (candidate.teamId ?? 'organisation') === key)
      assert.equal(item && 'count' in item ? item.count : 0, listed, `${key}: the Overview and Company connections agree`)
    }
  })
})

dbTest('an admin is told what an admin can act on; the organisation’s models are the owner’s', async () => {
  await withApp(actorFor(adminId, 'admin'), async (inject) => {
    const { body, status } = await inject()
    assert.equal(status, 200)
    assert.deepEqual(body.data.items.map((item) => item.kind), [
      'accounts_need_attention',
      'accounts_need_attention',
      'accounts_need_attention',
      'models_disabled_in_use',
    ])
    // The one models item an admin sees is a team's, which AI models answers them at.
    assert.deepEqual(body.data.items.at(-1), { agents: 1, kind: 'models_disabled_in_use', models: 1, teamId: salesId })
  })
})

dbTest('a member administers nothing, so there is nothing to show them', async () => {
  await withApp(actorFor(memberId, 'member'), async (inject) => {
    const { body, status } = await inject()
    assert.equal(status, 403)
    assert.equal(body.error?.code, 'ORGANIZATION_ADMIN_REQUIRED')
  })
})
