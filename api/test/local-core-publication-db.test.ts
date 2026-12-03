import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { requestMcpDocumentPublication } from '../src/mcp/tools/document-publish.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import { deliverApprovalEffect } from '../src/services/approval-effect-delivery.js'
import { resolveApprovalRequest } from '../src/services/approvals.js'
import { setOrganizationMemberDeactivated } from '../src/services/local-organization-membership.js'
import { checkPolicy } from '../src/services/policy.js'
import { publicationDeliveryFixture } from './mcp-publish-approval-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const coreFixture = async (t: TestContext) => {
  const f = await publicationDeliveryFixture(t, undefined, 'AGENTS.md')
  const { prisma, s, requester, resolver } = f
  const { organizationId, userId } = s
  const teamId = resolver.tenant.teamId!
  await prisma.project.update({ where: { id: s.projectId }, data: { teamId } })
  const owner = await prisma.agent.create({ data: { organizationId, teamId, projectId: s.projectId,
    ownerUserId: userId, name: 'CTO', visibility: 'team' } })
  await prisma.knowledgeSpace.update({ where: { id: s.spaceId }, data: { ownerAgentId: owner.id, visibility: 'private' } })
  await prisma.agentCoreDocument.create({ data: { agentId: owner.id, pageId: f.page.id, role: 'identity' } })
  await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId } }, data: { role: 'member' } })
  requester.actorContext.actor.roles = ['member']
  resolver.actor.roles = ['member']
  await prisma.policyRule.create({ data: { organizationId, scope: 'agent', scopeId: owner.id,
    resourceType: 'knowledge_page', action: 'approve', effect: 'allow', createdBy: userId,
    bindings: { create: { actorType: 'user', actorId: userId } } } })
  requester.humanAuthority = createUoaHumanAdmission(prisma)
  requester.knowledge = createKnowledgeAccess({ prisma, knowledgeProvider: f.provider } as KnowledgeRouteDeps)
  requester.checkPolicy = checkPolicy

  const revoke = async (membership: 'organization' | 'selected team') => {
    if (membership === 'selected team') {
      await prisma.teamMember.delete({ where: { teamId_userId: { teamId, userId } } })
      return
    }
    const manager = await prisma.user.create({ data: { email: `manager-${randomUUID()}@example.test` } })
    try {
      await prisma.organizationMember.create({ data: { organizationId, userId: manager.id, role: 'owner' } })
      await setOrganizationMemberDeactivated(prisma, { organizationId, userId, actorUserId: manager.id,
        deactivated: true, requestId: randomUUID() })
    } finally {
      await prisma.user.delete({ where: { id: manager.id } })
    }
  }
  const assertUnpublished = async (id: string) => {
    const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id } })
    assert.equal(row.status, 'approved')
    assert.equal(row.documentPublicationOutcome, 'denied')
    assert.ok(row.effectCompletedAt)
    assert.equal(row.effectClaimedAt, null)
    assert.equal(row.effectRetryAt, null)
    const page = await f.read()
    assert.equal(page.revision, f.page.revision)
    assert.equal(page.publishedVersionId, null)
    assert.equal(await prisma.knowledgeChangeJournal.count({ where: { pageId: page.id, kind: 'page_published' } }), 0)
    assert.equal(await prisma.auditLog.count({ where: { organizationId, resourceId: page.id, action: 'kb.page.published' } }), 0)
  }
  return { ...f, teamId, revoke, assertUnpublished }
}

dbTest('the active local core editor holds both memberships through approval creation and publication', async t => {
  const f = await coreFixture(t)
  const { prisma, requester, teamId, s: { organizationId, userId } } = f
  // A second connection asks for the lock taken by deactivation or deletion without waiting.
  const writableMemberships = async () => {
    const org = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM organization_members
      WHERE organization_id = ${organizationId}::uuid AND user_id = ${userId}::uuid FOR NO KEY UPDATE SKIP LOCKED`
    const team = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM team_members
      WHERE team_id = ${teamId}::uuid AND user_id = ${userId}::uuid FOR UPDATE SKIP LOCKED`
    return [org.length, team.length]
  }
  const observed: number[][] = []
  const db = prisma.$extends({ query: { approvalRequest: {
    async create({ args, query }) {
      observed.push(await writableMemberships())
      return query(args)
    },
    async updateMany({ args, query }) {
      if (args.data.documentPublicationOutcome === 'published' && !args.data.effectCompletedAt) {
        observed.push(await writableMemberships())
      }
      return query(args)
    },
  } } }) as unknown as PrismaClient
  requester.prisma = db
  assert.deepEqual(await writableMemberships(), [1, 1])
  const id = await f.ask()
  assert.equal(await f.ask(), id)
  assert.equal((await f.read()).publishedVersionId, null)
  assert.equal(await f.resolve(id, requester.humanAuthority, db), 'effect: published')
  assert.deepEqual(observed, [[0, 0], [0, 0]])
  assert.deepEqual(await writableMemberships(), [1, 1])
  await deliverApprovalEffect(prisma, id, requester.humanAuthority)
  assert.equal((await f.read()).publishedVersionId, f.page.latestVersion!.id)
  assert.equal(await prisma.knowledgeChangeJournal.count({ where: { pageId: f.page.id, kind: 'page_published' } }), 1)

  await f.provider.updatePage(f.page.id, { ...f.author, body: 'Revised working rules' })
  const next = await f.ask()
  await f.revoke('selected team')
  const refused = await requestMcpDocumentPublication(requester, f.page.id)
  assert.ok('error' in refused)
  await f.resolve(next, requester.humanAuthority)
  const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: next } })
  assert.equal(approval.documentPublicationOutcome, 'denied')
  assert.equal((await f.read()).publishedVersionId, f.page.latestVersion!.id)
})

for (const membership of ['organization', 'selected team'] as const) {
  dbTest(`losing local ${membership} membership after paired core admission prevents creating the approval`, async t => {
    const f = await coreFixture(t)
    let revoked = false
    f.requester.prisma = f.prisma.$extends({ query: { approvalRequest: { async findMany({ args, query }) {
      const pending = await query(args)
      if (!revoked) { revoked = true; await f.revoke(membership) }
      return pending
    } } } }) as unknown as PrismaClient
    const ask = () => requestMcpDocumentPublication(f.requester, f.page.id)
    assert.deepEqual(await ask(), { code: 'NOT_A_MEMBER', error: 'Your access to this team is not active.' })
    assert.ok(revoked)
    assert.ok('error' in await ask())
    assert.equal(await f.prisma.approvalRequest.count({ where: { organizationId: f.s.organizationId } }), 0)
  })

  dbTest(`losing local ${membership} membership during the core page write rolls publication back`, async t => {
    const f = await coreFixture(t)
    const id = await f.ask()
    let revoked = false
    const db = f.prisma.$extends({ query: { knowledgePage: { async update({ args, query }) {
      const page = await query(args)
      if (!revoked) { revoked = true; await f.revoke(membership) }
      return page
    } } } }) as unknown as PrismaClient
    assert.match(String(await f.resolve(id, f.requester.humanAuthority, db)), /no longer has permission/)
    assert.ok(revoked)
    await f.assertUnpublished(id)
  })

  dbTest(`a previously approved core draft stays unpublished on delayed delivery after local ${membership} revocation`, async t => {
    const f = await coreFixture(t)
    const id = await f.ask()
    // Lose the first page write after the decision and delivery claim are durable.
    const delayed = f.prisma.$extends({ query: { knowledgePage: { async update() {
      throw new Error('Page write interrupted')
    } } } }) as unknown as PrismaClient
    await resolveApprovalRequest(delayed, id, f.resolver, 'approved', undefined, f.requester.humanAuthority)
    const approved = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id } })
    assert.equal(approved.status, 'approved')
    assert.equal(approved.resolverId, f.s.userId)
    assert.match(approved.resolutionNote ?? '', /Page write interrupted/)
    assert.equal(approved.effectCompletedAt, null)
    assert.ok(approved.effectRetryAt)
    await f.revoke(membership)
    await f.prisma.approvalRequest.update({ where: { id }, data: { effectRetryAt: new Date(0) } })
    await deliverApprovalEffect(f.prisma, id, f.requester.humanAuthority)
    await deliverApprovalEffect(f.prisma, id, f.requester.humanAuthority)
    await f.assertUnpublished(id)
  })
}
