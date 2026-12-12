import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { parseOrganizationId, parseTeamId, type ApprovalRequestRecord,
  type AuthorizedActionContext } from '@nessie/schemas'
import { UoaRosterIdentityError, UoaRosterUnavailableError, type LivePersonDisplayResolver } from '@nessie/team-admin'
import { applyPreparedDeepCrmDisplay, projectDeepCrmApprovalDisplays } from '../src/services/deepcrm-approval-display.js'
import { registerApprovalRoutes } from '../src/routes/approvals.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import type { RouteDeps } from '../src/routes/types.js'

const id = (value: number) => `00000000-0000-4000-8000-${value.toString().padStart(12, '0')}`
const identity = { organizationId: 'upstream-org', teamId: 'upstream-team', subject: 'viewer', tokenVersion: 1 }
const actor = { tenant: { organizationId: id(1), teamId: id(2) },
  actionContext: { uoaIdentity: identity } } as unknown as AuthorizedActionContext
const card = (teamId = id(2)) => ({ id: id(3), context: { productDecision: 'preserved', deepCrm: {
  kind: 'confirm', message: 'Confirm this change', tool: 'crm_update', exposedName: 'mcp_crm_update',
  requiredRole: null, requesterUserId: id(4), requesterName: 'Old copied name', agentName: 'Product assistant',
  teamId, teamName: 'Old copied team', argumentsSummary: 'record:1',
} } }) as unknown as ApprovalRequestRecord
const prisma = { team: { findFirst: async () => ({ name: 'Local team', externalOrgId: null,
  externalTeamId: null, project: { organization: { externalOrgId: null } } }) } } as unknown as PrismaClient
const resolver = (resolve: LivePersonDisplayResolver['resolve']) => ({ resolve }) as LivePersonDisplayResolver

test('approval response replaces historical names using the original exact-team display reader', async () => {
  const original = card()
  const result = await projectDeepCrmApprovalDisplays(prisma, [original], actor, {
    personDisplays: resolver(async (_db, scope) => {
      assert.equal(scope.identity, identity)
      assert.equal(scope.organizationId, id(1))
      assert.equal(scope.teamId, id(2))
      assert.deepEqual(scope.userIds, [id(4)])
      return [{ userId: id(4), subject: 'requester', displayName: 'Current canonical name',
        email: null, lifecycle: 'ACTIVE', avatarUrl: null }]
    }),
  })
  assert.equal(result[0]?.context?.['productDecision'], 'preserved')
  assert.equal((result[0]?.context?.['deepCrm'] as { requesterName: string }).requesterName, 'Current canonical name')
  assert.equal((original.context?.['deepCrm'] as { requesterName: string }).requesterName, 'Old copied name')
})

test('missing permitted person stays null, and a transport failure never returns the old snapshot', async () => {
  const result = await projectDeepCrmApprovalDisplays(prisma, [card()], actor,
    { personDisplays: resolver(async () => []) })
  assert.equal((result[0]?.context?.['deepCrm'] as { requesterName: null }).requesterName, null)
  await assert.rejects(projectDeepCrmApprovalDisplays(prisma, [card()], actor,
    { personDisplays: resolver(async () => { throw new Error('upstream unavailable') }) }), /upstream unavailable/)
})

test('sibling-team cards are refused before any directory read', async () => {
  await assert.rejects(projectDeepCrmApprovalDisplays(prisma, [card(id(9))], actor,
    { personDisplays: resolver(async () => { throw new Error('must not read') }) }), UoaRosterIdentityError)
})

test('an unparseable historical card cannot disclose its copied labels', async () => {
  const malformed = { ...card(), context: { deepCrm: { requesterName: 'Old copied name' } } }
  const result = await projectDeepCrmApprovalDisplays(prisma, [malformed], actor,
    { personDisplays: resolver(async () => { throw new Error('must not read') }) })
  assert.deepEqual(result[0]?.context, {})
})

test('bound team labels cannot be read using a sibling active-team proof', async () => {
  const bound = { team: { findFirst: async () => ({ name: 'Old copied team', externalOrgId: 'upstream-org',
    externalTeamId: 'different-team', project: { organization: { externalOrgId: 'upstream-org' } } }) } }
  await assert.rejects(projectDeepCrmApprovalDisplays(bound as unknown as PrismaClient, [card()], actor,
    { personDisplays: resolver(async () => { throw new Error('must not read') }) }), UoaRosterIdentityError)
})

test('a mutation response preserves its latest decision and never lends prepared labels to changed subjects', () => {
  const prepared = card()
  const resolved = { ...card(), status: 'approved', resolutionNote: 'Decision committed' }
  assert.equal(applyPreparedDeepCrmDisplay(resolved, prepared).resolutionNote, 'Decision committed')
  const changed = { ...resolved, context: { deepCrm: {
    ...(resolved.context?.['deepCrm'] as Record<string, unknown>), requesterUserId: id(8),
  } } }
  const context = applyPreparedDeepCrmDisplay(changed, prepared).context?.['deepCrm'] as { requesterName: null }
  assert.equal(context.requesterName, null)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('a directory outage refuses resolve before a PostgreSQL decision can commit', async () => {
  const db = new PrismaClient()
  const organization = await db.organization.create({ data: { name: 'Local fixture' } })
  const user = await db.user.create({ data: { displayName: 'Local requester' } })
  const app = Fastify({ logger: false })
  try {
    const project = await db.project.create({ data: { organizationId: organization.id, name: 'Product project' } })
    const team = await db.team.create({ data: { projectId: project.id, name: 'Local team' } })
    const agent = await db.agent.create({ data: { organizationId: organization.id, teamId: team.id, name: 'Assistant' } })
    const context = { ...(card().context?.['deepCrm'] as Record<string, unknown>), teamId: team.id,
      requesterUserId: user.id, requesterName: null, teamName: null }
    const approval = await db.approvalRequest.create({ data: { organizationId: organization.id, teamId: team.id,
      agentId: agent.id, requesterId: agent.id, action: 'deepcrm.tool.continue', reason: 'Decide',
      context: { deepCrm: context }, continuationToken: 'private-test-proof', expiresAt: new Date(Date.now() + 60_000) } })
    const viewer: AuthorizedActionContext = { actor: { actorId: user.id, actorType: 'user', roles: ['owner'] },
      actionContext: { requestId: 'original-request' }, tenant: { organizationId: parseOrganizationId(organization.id),
        teamId: parseTeamId(team.id) } }
    registerApiErrorHandler(app)
    registerApprovalRoutes(app, { prisma: db, requireActorContext: () => viewer,
      personDisplays: resolver(async () => { throw new UoaRosterUnavailableError('Directory unavailable') }),
      realtimeHub: { publishWs: async () => undefined } } as unknown as RouteDeps)
    const response = await app.inject({ method: 'POST', url: `/api/v1/workflows/approvals/${approval.id}/resolve`,
      payload: { resolution: 'approved' } })
    assert.equal(response.statusCode, 503, response.body)
    assert.equal((await db.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status, 'pending')
  } finally {
    await app.close()
    await db.organization.delete({ where: { id: organization.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  }
})
