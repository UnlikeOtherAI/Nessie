import assert from 'node:assert/strict'
import test from 'node:test'
import { teamContentProjectWhere } from '@nessie/db'
import { isSpaceInViewerTeam, loadSpaceViewer } from '@nessie/knowledge'
import { createUoaOrgMeRequestScope, UoaOrgMeRequestScopeError, resolveDisclosureViewer,
  type UoaOrgMeRequestScope } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { canManageKnowledgeSpaceAccess, createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import type { KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import { attachRequestUoaRead, requestUoaReadOf, retireRequestUoaRead } from '../src/services/request-uoa-read.js'

const actor = {
  actor: { actorId: 'user-1', actorType: 'user' as const, roles: ['owner'] },
} as never

const viewer = (organizationRole: string | null) => ({
  baseEntitled: true,
  bypass: false,
  organizationRole,
  projectIds: new Set<string>(),
  uoaMembershipVerified: false,
  userId: 'user-1',
  visibleAgentIds: new Set<string>(),
})

test('a demoted local owner cannot manage a space from a stale session role', () => {
  assert.equal(
    canManageKnowledgeSpaceAccess({ createdBy: 'user-2' } as never, actor, viewer('member')),
    false,
  )
})

test('the creator remains able to manage their own space after a role change', () => {
  assert.equal(
    canManageKnowledgeSpaceAccess({ createdBy: 'user-1' } as never, actor, viewer('member')),
    true,
  )
})

test('space and disclosure projections share one visible-agent read for the admitted reader', async () => {
  const organizationId = '00000000-0000-4000-8000-000000000001'
  const userId = '00000000-0000-4000-8000-000000000002'
  const teamId = '00000000-0000-4000-8000-000000000003'
  let agentReads = 0
  const requestActor = AuthorizedActionContextSchema.parse({
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: 'shared-viewer-facts' },
  })
  const prisma = {
    agent: { findMany: async () => { agentReads++; return [{ id: 'visible-agent' }] } },
    project: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    channelMember: { findMany: async () => [] },
  } as unknown as PrismaClient
  const access = createKnowledgeAccess({ prisma, knowledgeProvider: {} } as unknown as KnowledgeRouteDeps)
  const result = await access.buildViewer(requestActor, { kind: 'uoa', organizationId, userId,
    organizationRole: 'member', teamIds: [teamId], teamRoles: {} })
  assert.equal(agentReads, 2, 'one team-agent read and one visible-agent read, rather than two visible reads')
  assert.deepEqual([...result.visibleAgentIds], ['visible-agent'])
  assert.equal(result.disclosureViewer?.kind, 'user')
  if (result.disclosureViewer?.kind === 'user') {
    assert.ok(result.disclosureViewer.scopes.some(scope => scope.scopeType === 'agent' && scope.scopeId === 'visible-agent'))
  }
})

test('prepared visible-agent facts from another reader, team, organization or proof kind are ignored', async () => {
  const scope = { organizationId: 'org', teamId: 'team', userId: 'reader', uoaMembershipVerified: true }
  const liveEntitlements = { kind: 'uoa' as const, organizationId: scope.organizationId,
    userId: scope.userId, organizationRole: 'member', teamIds: [scope.teamId], teamRoles: {} }
  for (const change of [{ organizationId: 'other' }, { userId: 'other' },
    { teamId: 'other' }, { uoaMembershipVerified: false }]) {
    let agentReads = 0
    const prisma = {
      agent: { findMany: async () => { agentReads++; return [] } },
      project: { findMany: async () => [] },
      projectMember: { findMany: async () => [] },
      channelMember: { findMany: async () => [] },
    } as unknown as PrismaClient
    const authority = { teamId: scope.teamId, liveEntitlements,
      visibleAgents: { scope: { ...scope, ...change }, ids: ['foreign-agent'] } }
    const [disclosure, spaceViewer] = await Promise.all([
      resolveDisclosureViewer(prisma, scope.organizationId, scope.userId, authority),
      loadSpaceViewer(prisma, scope.organizationId, { actorType: 'user', actorId: scope.userId }, authority),
    ])
    assert.equal(agentReads, 3, 'both projections reread mismatched facts, plus the selected-team agent read')
    assert.deepEqual([...spaceViewer.visibleAgentIds], [])
    assert.equal(disclosure.kind, 'user')
    if (disclosure.kind === 'user') {
      assert.equal(disclosure.scopes.some(item => item.scopeType === 'agent'), false)
    }
  }
})


test('the API knowledge adapter carries finite admission scope and reuses live proof for its version viewer', async t => {
  const organizationId = '00000000-0000-4000-8000-000000000001'
  const userId = '00000000-0000-4000-8000-000000000002'
  const teamId = '00000000-0000-4000-8000-000000000003'
  const otherTeamId = '00000000-0000-4000-8000-000000000004'
  const projectId = '00000000-0000-4000-8000-000000000005'
  const proof = {
    kind: 'uoa' as const,
    organizationId,
    organizationRole: 'member',
    teamIds: [teamId, otherTeamId],
    teamRoles: {},
    userId,
  }
  let liveReads = 0
  let viewerReads = 0
  const requestActor = AuthorizedActionContextSchema.parse({
    actionContext: { requestId: 'document-read',
      uoaIdentity: { organizationId: 'uoa-org', subject: 'subject', teamId: 'external-team', tokenVersion: 1 } },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId },
  })
  let expectedTeamId: string | null = teamId
  let expectedScope: UoaOrgMeRequestScope | undefined = createUoaOrgMeRequestScope()
  attachRequestUoaRead(requestActor, expectedScope)
  t.after(() => retireRequestUoaRead(requestActor))
  const { createKnowledgeAccess } = await import('../src/routes/knowledge-base-access.js')
  const uoaReadDeps = { assuranceResolver: async () => 'scoped-proof' }
  const access = createKnowledgeAccess({
    uoaReadDeps,
    knowledgeProvider: {} as never,
    prisma: {
      agent: { findMany: async () => [] },
      organizationMember: { findFirst: async () => null },
      projectMember: { findMany: async () => [] },
      project: { findMany: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { organizationId, ...teamContentProjectWhere(teamId) })
        return [{ id: projectId }]
      } },
    },
    resolveDisclosureViewer: async (_prisma, _organizationId, _userId, authority) => {
      viewerReads += 1
      assert.equal(authority?.liveEntitlements, proof)
      assert.equal(authority?.teamId, expectedTeamId)
      return { kind: 'user', scopes: [], userId, teamId: expectedTeamId }
    },
    resolveLiveEntitlements: async (_prisma, input, deps) => {
      assert.equal(input.uoaReadScope, expectedScope)
      assert.equal(deps, uoaReadDeps)
      assert.equal(input.organizationId, organizationId)
      assert.equal(input.userId, userId)
      assert.equal(input.uoaIdentity, requestActor.actionContext.uoaIdentity)
      liveReads += 1
      return proof
    },
  } as never)
  const built = await access.buildViewer(requestActor)
  assert.equal(liveReads, 1)
  assert.equal(viewerReads, 1)
  assert.equal(built.baseEntitled, true)
  assert.equal(built.team?.teamId, teamId)
  assert.equal(isSpaceInViewerTeam({ ownerAgentId: null, projectId }, built), true)
  assert.equal(isSpaceInViewerTeam({ ownerAgentId: null, projectId: 'foreign-project' }, built), false,
    'organization-wide authority never broadens the selected team')
  assert.equal(requestUoaReadOf(AuthorizedActionContextSchema.parse(requestActor)), undefined)
  requestActor.tenant.teamId = otherTeamId as typeof requestActor.tenant.teamId
  await assert.rejects(access.buildViewer(requestActor), UoaOrgMeRequestScopeError)
  requestActor.tenant.teamId = teamId as typeof requestActor.tenant.teamId
  retireRequestUoaRead(requestActor)
  expectedScope = undefined
  await access.buildViewer(requestActor)
  assert.equal(liveReads, 2, 'an unscoped or later request still performs its live read')
  expectedTeamId = null
  const noTeam = await access.buildViewer({ ...requestActor, tenant: { organizationId } })
  assert.equal(noTeam.team, null)
  assert.equal(isSpaceInViewerTeam({ ownerAgentId: null, projectId }, noTeam), false)
})
