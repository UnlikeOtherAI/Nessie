import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AgentTriggerRecord, AuthorizedActionContext } from '@nessie/schemas'

import { registerAdminOverviewRoutes } from '../src/routes/admin-overview.js'
import { stoppedSchedules, workWaitingForComputers } from '../src/services/admin-overview-counts.js'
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
    cloudBrowserConnection: { findFirst: read('cloudBrowserConnection.findFirst', null) },
    inferenceModel: { findMany: read('inferenceModel.findMany', []) },
    mailboxConnection: { groupBy: read('mailboxConnection.groupBy', [{ _count: { _all: 2 }, teamId }]) },
    organization: {
      findUnique: async () => ({ externalOrgId }),
    },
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

const makeApp = (roles: string[], calls: StubCall[], reads: Reads, provider: Provider = {}) => {
  let page = 0
  const pages = provider.invitationPages ?? [{ data: [], meta: { hasMore: false } }]
  const app = Fastify({ logger: false })
  registerAdminOverviewRoutes(
    app,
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
  return app
}

type Body = { data: { items: Array<Record<string, unknown>>; unavailable: string[] }; error?: { code: string } }

test('an organisation administrator is told how many invitations are waiting, and how many need approval', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = makeApp(['member'], calls, [], {
      invitationPages: [
        {
          data: [invitation('a'), invitation('b', { approvalStatus: 'pending' }), invitation('c', { status: 'accepted' })],
          meta: { hasMore: true, nextCursor: 'next' },
        },
        { data: [invitation('d')], meta: { hasMore: false } },
      ],
    })
    const res = await app.inject({ method: 'GET', url: '/api/admin/overview' })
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
    const app = makeApp(['member'], [], reads)
    const res = await app.inject({ method: 'GET', url: '/api/admin/overview' })
    assert.equal(res.statusCode, 200)
    // Triggers are the owner's and Company connections an owner's or admin's:
    // neither was even read.
    assert.equal(reads.includes('agentTrigger.findMany'), false)
    assert.equal(reads.includes('mailboxConnection.groupBy'), false)
    assert.ok(reads.includes('automaticMembershipRule.findMany'))
    await app.close()
  })
})

test('an owner gets every item that is theirs, and nothing shows a zero', async () => {
  await withUoaEnv(async () => {
    const reads: Reads = []
    const app = makeApp(['owner'], [], reads)
    const res = await app.inject({ method: 'GET', url: '/api/admin/overview' })
    const body = res.json() as Body
    assert.deepEqual(body.data.items, [{ count: 2, kind: 'shared_mailboxes_signed_out', teamId }])
    assert.deepEqual(body.data.unavailable, [])
    for (const source of ['agentTrigger.findMany', 'inferenceModel.findMany', 'teamInferenceModelAvailability.findMany']) {
      assert.ok(reads.includes(source), source)
    }
    await app.close()
  })
})

test('a provider that cannot be asked is named as unchecked, not read as nothing', async () => {
  await withUoaEnv(async () => {
    const reads: Reads = []
    const app = makeApp(['admin'], [], reads, { orgMeStatus: 503 })
    const res = await app.inject({ method: 'GET', url: '/api/admin/overview' })
    assert.equal(res.statusCode, 200)
    const body = res.json() as Body
    assert.deepEqual(body.data.unavailable.sort(), ['automatic_access', 'invitations'])
    // What the local role alone decides is still answered.
    assert.ok(body.data.items.some((item) => item.kind === 'shared_mailboxes_signed_out'))
    await app.close()
  })
})

test('somebody who administers nothing is refused, and nothing is read for them', async () => {
  await withUoaEnv(async () => {
    const reads: Reads = []
    const app = makeApp(['member'], [], reads, { orgRole: 'member' })
    const res = await app.inject({ method: 'GET', url: '/api/admin/overview' })
    assert.equal(res.statusCode, 403)
    assert.equal((res.json() as Body).error?.code, 'ORGANIZATION_ADMIN_REQUIRED')
    assert.deepEqual(reads, [])
    await app.close()
  })
})

test('when the standing cannot be checked, a member is told so rather than refused', async () => {
  await withUoaEnv(async () => {
    const app = makeApp(['member'], [], [], { orgMeStatus: 503 })
    const res = await app.inject({ method: 'GET', url: '/api/admin/overview' })
    assert.equal(res.statusCode, 503)
    await app.close()
  })
})
