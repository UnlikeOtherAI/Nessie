import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AgentTriggerRecord, AuthorizedActionContext } from '@nessie/schemas'

import { registerAdminOverviewRoutes } from '../src/sections/billing-platform/routes/admin-overview.js'
import {
  companyAccountsNeedingAttention,
  stoppedSchedules,
  workWaitingForComputers,
} from '../src/sections/billing-platform/services/admin-overview-counts.js'
import { deepCrmSyncNeedingReauthorization } from '../src/sections/billing-platform/services/admin-overview.js'
import {
  externalOrgId,
  json,
  organizationId,
  rosterDeps,
  teamId,
  withUoaEnv,
  type StubCall,
} from './uoa-team-members-fixture.js'

/**
 * Admin › Overview's read: only what needs a decision, each item under the gate
 * of the page it opens, a provider answer that did not arrive named rather
 * than read as nothing, and the route itself refused to anybody who
 * administers nothing.
 */

const trigger = (id: string, status: AgentTriggerRecord['status'], name: string | null = id) =>
  ({ id, name, status }) as unknown as AgentTriggerRecord

test('stopped means an error or a sign-in to redo, and one stopped schedule names itself', () => {
  assert.equal(stoppedSchedules([trigger('a', 'active'), trigger('b', 'paused')]), null)
  assert.deepEqual(stoppedSchedules([trigger('a', 'active'), trigger('b', 'error')]), {
    count: 1, kind: 'schedules_stopped', needsSignIn: 0, triggerId: 'b',
  })
  assert.deepEqual(
    stoppedSchedules([trigger('a', 'needs_reauthorization'), trigger('b', 'error')]),
    { count: 2, kind: 'schedules_stopped', needsSignIn: 1 },
  )
})

test('work held for offline computers is counted per visible trigger, busiest first', async () => {
  let where: Record<string, unknown> | undefined
  const prisma = {
    agentTicketWork: {
      groupBy: async (args: { where: Record<string, unknown> }) => {
        where = args.where
        return [
          { _count: { _all: 1 }, triggerId: 'quiet' },
          { _count: { _all: 4 }, triggerId: 'busy' },
          // A trigger the caller cannot see is never named.
          { _count: { _all: 9 }, triggerId: 'hidden' },
        ]
      },
    },
  } as unknown as PrismaClient

  const items = await workWaitingForComputers(prisma, organizationId, [
    trigger('quiet', 'active', 'Quiet board'),
    trigger('busy', 'active', 'Busy board'),
  ])
  assert.deepEqual(items.map((item) => [item.triggerName, item.tickets]), [['Busy board', 4], ['Quiet board', 1]])
  assert.deepEqual(where?.OR, [
    { stateReason: 'machine_offline', status: 'waiting_machine' },
    { stateReason: 'queued_machines_offline', status: 'queued' },
  ])
  assert.deepEqual(where?.triggerId, { in: ['quiet', 'busy'] })
  assert.deepEqual(await workWaitingForComputers(prisma, organizationId, []), [])
})

const OTHER_TEAM = '00000000-0000-4000-8000-0000000000b2'

/** A team's shared mailbox as the accounts read model selects it. */
const sharedMailbox = (id: string, status: 'active' | 'needs_reauthorization', team = teamId) => ({
  address: `${id}@acme.test`,
  agentAccess: [],
  createdAt: new Date('2026-09-01T00:00:00Z'),
  id,
  label: id,
  lastVerifiedAt: null,
  ownerUserId: null,
  status,
  team: { id: team, name: team === teamId ? 'Design' : 'Sales' },
})

/** A cloud browser account as the accounts read model selects it. */
const cloudBrowser = (
  id: string,
  status: 'active' | 'needs_attention',
  scope: { scope: 'organization' } | { scope: 'team'; teamId: string },
) => ({
  createdAt: new Date('2026-09-01T00:00:00Z'),
  healthCheckedAt: null,
  healthReason: status === 'needs_attention' ? 'auth_failed' : null,
  id,
  status,
  teamId: scope.scope === 'team' ? scope.teamId : null,
  userId: null,
  ...scope,
})

const accountStores = (
  mailboxes: ReturnType<typeof sharedMailbox>[],
  browsers: ReturnType<typeof cloudBrowser>[],
  wheres: Record<string, unknown> = {},
) => ({
  cloudBrowserConnection: {
    findMany: async (args: { where: unknown }) => {
      wheres.browsers = args.where
      return browsers
    },
  },
  mailboxConnection: {
    findMany: async (args: { where: unknown }) => {
      wheres.mailboxes = args.where
      return mailboxes
    },
  },
  team: {
    findMany: async () => [{ id: teamId, name: 'Design' }, { id: OTHER_TEAM, name: 'Sales' }],
  },
})

const overviewViewer = { isManager: true, isOwner: true, organizationId, userId: '00000000-0000-4000-8000-00000000000a' }

test('a team’s cloud browser account needing attention is counted with that team’s shared accounts', async () => {
  const wheres: Record<string, unknown> = {}
  const prisma = accountStores(
    [sharedMailbox('m1', 'needs_reauthorization'), sharedMailbox('m2', 'active')],
    [cloudBrowser('b1', 'needs_attention', { scope: 'team', teamId })],
    wheres,
  ) as unknown as PrismaClient
  assert.deepEqual(await companyAccountsNeedingAttention(prisma, overviewViewer), [
    { count: 2, kind: 'accounts_need_attention', teamId },
  ])
  // Only the company's accounts are read — a person's own are theirs to fix,
  // never an administrator's item.
  assert.deepEqual(wheres.mailboxes, { organizationId, teamId: { not: null } })
  assert.deepEqual(wheres.browsers, { organizationId, scope: { in: ['team', 'organization'] } })
})

test('each team gets its own item and the organisation’s own account comes last; a connected one is no item', async () => {
  const prisma = accountStores(
    [sharedMailbox('m1', 'active')],
    [
      cloudBrowser('company', 'needs_attention', { scope: 'organization' }),
      cloudBrowser('sales', 'needs_attention', { scope: 'team', teamId: OTHER_TEAM }),
      cloudBrowser('design', 'active', { scope: 'team', teamId }),
    ],
  ) as unknown as PrismaClient
  assert.deepEqual(await companyAccountsNeedingAttention(prisma, overviewViewer), [
    { count: 1, kind: 'accounts_need_attention', teamId: OTHER_TEAM },
    { count: 1, kind: 'accounts_need_attention' },
  ])
  assert.deepEqual(
    await companyAccountsNeedingAttention(accountStores([], []) as unknown as PrismaClient, overviewViewer),
    [],
  )
})

type Reads = string[]

/** Every source empty, and every read recorded, so a test can say which gates opened. */
const makePrisma = (reads: Reads): PrismaClient => {
  const read = <T>(name: string, value: T) => async () => {
    reads.push(name)
    return value
  }
  return {
    agent: { groupBy: read('agent.groupBy', []) },
    agentTicketWork: { groupBy: read('agentTicketWork.groupBy', []) },
    agentTrigger: { findMany: read('agentTrigger.findMany', []) },
    automaticMembershipRule: {
      count: read('automaticMembershipRule.count', 0),
      findMany: read('automaticMembershipRule.findMany', []),
    },
    cloudBrowserConnection: { findMany: read('cloudBrowserConnection.findMany', []) },
    inferenceModel: { findMany: read('inferenceModel.findMany', []) },
    mailboxConnection: {
      findMany: read('mailboxConnection.findMany', [
        sharedMailbox('signed-out-1', 'needs_reauthorization'),
        sharedMailbox('signed-out-2', 'needs_reauthorization'),
      ]),
    },
    organization: {
      findUnique: async () => ({ externalOrgId }),
    },
    productTeamEnablement: { findMany: read('productTeamEnablement.findMany', []) },
    teamInferenceModelAvailability: { findMany: read('teamInferenceModelAvailability.findMany', []) },
  } as unknown as PrismaClient
}

const actor = (roles: string[]): AuthorizedActionContext => ({
  actionContext: {
    requestId: 'req-overview',
    uoaIdentity: { organizationId: externalOrgId, subject: 'usr_ada', teamId: 'team_design', tokenVersion: 7 },
  },
  actor: { actorId: '00000000-0000-4000-8000-00000000000a', actorType: 'user', roles },
  tenant: { organizationId, projectId: null, teamId },
} as unknown as AuthorizedActionContext)

type Provider = { invitationPages?: unknown[]; orgMeStatus?: number; orgRole?: string }

const invitation = (inviteId: string, fields: Record<string, unknown> = {}) => ({
  email: `${inviteId}@acme.test`, inviteId, status: 'pending', ...fields,
})

const makeApp = async (roles: string[], calls: StubCall[], reads: Reads, provider: Provider = {}) => {
  let page = 0
  const pages = provider.invitationPages ?? [{ data: [], meta: { hasMore: false } }]
  const app = Fastify({ logger: false })
  await app.register(async (scoped) => {
    registerAdminOverviewRoutes(
      scoped,
      {
        config: { automaticMembership: { enabled: true } },
        prisma: makePrisma(reads),
        requireActorContext: () => actor(roles),
      } as unknown as Parameters<typeof registerAdminOverviewRoutes>[1],
      rosterDeps(calls, (call) => {
        const path = new URL(call.url).pathname
        if (path === '/org/me') {
          return provider.orgMeStatus
            ? json({ error: 'UNAVAILABLE' }, provider.orgMeStatus)
            : json({ ok: true, org: { org_id: externalOrgId, org_role: provider.orgRole ?? 'admin' } })
        }
        if (path.endsWith('/member-invitations')) {
          const body = pages[Math.min(page, pages.length - 1)]
          page += 1
          return json({ permissions: { createInvitation: true, viewPendingInvitations: true }, ...(body as object) })
        }
        return json({ error: 'NOT_FOUND' }, 404)
      }),
    )
  }, { prefix: '/api/v1/billing-platform' })
  return app
}

type Body = { data: { items: Array<Record<string, unknown>>; unavailable: string[] }; error?: { code: string } }

test('an organisation administrator is told how many invitations are waiting, and how many need approval', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(['member'], calls, [], {
      invitationPages: [
        {
          data: [invitation('a'), invitation('b', { approvalStatus: 'pending' }), invitation('c', { status: 'accepted' })],
          meta: { hasMore: true, nextCursor: 'next' },
        },
        { data: [invitation('d')], meta: { hasMore: false } },
      ],
    })
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/overview' })
    assert.equal(res.statusCode, 200)
    const body = res.json() as Body
    assert.deepEqual(body.data.items.find((item) => item.kind === 'invitations_waiting'), {
      awaitingApproval: 1, capped: false, count: 3, kind: 'invitations_waiting',
    })
    // Every relayed read carries the caller's own assertion.
    assert.ok(calls.filter((call) => new URL(call.url).pathname !== '/org/me').every((call) => call.subjectAssertion))
    await app.close()
  })
})

test('the provider’s administrator without a local admin role sees only the provider’s items', async () => {
  await withUoaEnv(async () => {
    const reads: Reads = []
    const app = await makeApp(['member'], [], reads)
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/overview' })
    assert.equal(res.statusCode, 200)
    // Triggers are the owner's and Company connections an owner's or admin's:
    // neither was even read.
    assert.equal(reads.includes('agentTrigger.findMany'), false)
    assert.equal(reads.includes('mailboxConnection.findMany'), false)
    assert.equal(reads.includes('productTeamEnablement.findMany'), false, 'DeepCRM\'s sync is an administrator\'s')
    assert.ok(reads.includes('automaticMembershipRule.findMany'))
    await app.close()
  })
})

test('an owner gets every item that is theirs, and nothing shows a zero', async () => {
  await withUoaEnv(async () => {
    const reads: Reads = []
    const app = await makeApp(['owner'], [], reads)
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/overview' })
    const body = res.json() as Body
    assert.deepEqual(body.data.items, [{ count: 2, kind: 'accounts_need_attention', teamId }])
    assert.deepEqual(body.data.unavailable, [])
    for (const source of [
      'agentTrigger.findMany', 'inferenceModel.findMany', 'teamInferenceModelAvailability.findMany',
      'productTeamEnablement.findMany',
    ]) {
      assert.ok(reads.includes(source), source)
    }
    await app.close()
  })
})

test('a provider that cannot be asked is named as unchecked, not read as nothing', async () => {
  await withUoaEnv(async () => {
    const reads: Reads = []
    const app = await makeApp(['admin'], [], reads, { orgMeStatus: 503 })
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/overview' })
    assert.equal(res.statusCode, 200)
    const body = res.json() as Body
    assert.deepEqual(body.data.unavailable.sort(), ['automatic_access', 'invitations'])
    // What the local role alone decides is still answered.
    assert.ok(body.data.items.some((item) => item.kind === 'accounts_need_attention'))
    await app.close()
  })
})

test('somebody who administers nothing is refused, and nothing is read for them', async () => {
  await withUoaEnv(async () => {
    const reads: Reads = []
    const app = await makeApp(['member'], [], reads, { orgRole: 'member' })
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/overview' })
    assert.equal(res.statusCode, 403)
    assert.equal((res.json() as Body).error?.code, 'ORGANIZATION_ADMIN_REQUIRED')
    assert.deepEqual(reads, [])
    await app.close()
  })
})

test('when the standing cannot be checked, a member is told so rather than refused', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(['member'], [], [], { orgMeStatus: 503 })
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/overview' })
    assert.equal(res.statusCode, 503)
    await app.close()
  })
})

test('teams whose DeepCRM sync needs a sign-in are counted; one names its team', async () => {
  const wheres: unknown[] = []
  const enablements = (teamIds: string[]) => ({
    productTeamEnablement: {
      findMany: async (args: { where: unknown }) => {
        wheres.push(args.where)
        return teamIds.map((id) => ({ teamId: id }))
      },
    },
  }) as unknown as PrismaClient
  assert.deepEqual(await deepCrmSyncNeedingReauthorization(enablements([teamId]), organizationId), {
    count: 1, kind: 'deep_crm_sync_needs_reauthorization', teamId,
  })
  assert.deepEqual(await deepCrmSyncNeedingReauthorization(enablements([teamId, OTHER_TEAM]), organizationId), {
    count: 2, kind: 'deep_crm_sync_needs_reauthorization',
  })
  assert.equal(await deepCrmSyncNeedingReauthorization(enablements([]), organizationId), null)
  assert.deepEqual(wheres[0], {
    organizationId,
    productSlug: 'deep-crm',
    enabled: true,
    metadata: { path: ['sync', 'health'], equals: 'needs_reauthorization' },
  })
})
