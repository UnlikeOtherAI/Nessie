import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { applyTransferMove, createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { HumanAuthorityAdmission, HumanAuthorityReceipt } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { requestMcpDocumentPublication } from '../src/mcp/tools/document-publish.js'
import { resolveApprovalRequest } from '../src/services/approvals.js'
import { cleanup, contextFor, publicationResolver, seed } from './mcp-publish-approval-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const fixture = async (t: TestContext, identity?: UoaSessionIdentity) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, identity)
  t.after(() => cleanup(prisma, s))
  const resolver = await publicationResolver(prisma, s, identity)
  const requester = contextFor(prisma, s)
  requester.actorContext.tenant = resolver.tenant
  const provider = createNativeKnowledgeProvider(prisma)
  const author = { organizationId: s.organizationId, authorId: s.userId, authorType: 'user' as const }
  const page = await provider.createPage({ ...author, createdBy: s.userId, spaceId: s.spaceId, title: 'Draft', body: 'One' })
  const ask = async () => {
    const result = await requestMcpDocumentPublication(requester, page.id)
    assert.ok('approvalId' in result && result.approvalId, JSON.stringify(result))
    return result.approvalId
  }
  const resolve = async (id: string, authority?: HumanAuthorityAdmission, db = prisma) => {
    const result = await resolveApprovalRequest(db, id, resolver, 'approved', undefined, authority)
    assert.ok(result && !('error' in result), JSON.stringify(result))
    const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id } })
    assert.ok(approval.effectCompletedAt, approval.resolutionNote ?? 'effect did not settle')
    return approval.resolutionNote
  }
  const read = async () => (await provider.getPage(s.organizationId, page.id))!
  return { prisma, s, provider, author, page, ask, resolve, read, resolver }
}

dbTest('metadata edits keep the version but require a fresh approval for the new revision', async t => {
  const f = await fixture(t)
  const first = await f.ask()
  const updated = await f.provider.updatePage(f.page.id, { ...f.author, metadata: { edition: 2 } })
  assert.equal(updated?.latestVersion?.id, f.page.latestVersion?.id)
  const next = await f.ask()
  assert.notEqual(next, first)
  assert.equal(await f.ask(), next)
  assert.match(String(await f.resolve(first)), /draft or location changed/)
  assert.equal((await f.read()).publishedVersionId, null)
  assert.equal(await f.resolve(next), 'effect: published')
})

dbTest('a legacy request cannot absorb a new review or publish the current page', async t => {
  const f = await fixture(t)
  const legacy = await f.ask()
  await f.prisma.approvalRequest.update({ where: { id: legacy }, data: { context: {
    pageId: f.page.id, spaceId: f.page.spaceId, versionId: f.page.latestVersion!.id, title: f.page.title,
  } } })
  assert.notEqual(await f.ask(), legacy)
  assert.match(String(await f.resolve(legacy)), /incomplete draft reference/)
  assert.equal((await f.read()).publishedVersionId, null)
})

dbTest('autosave can reuse the reviewed version number but never its publication approval', async t => {
  const f = await fixture(t)
  const save = (body: string) => f.provider.updatePage(f.page.id, { ...f.author, versionIntent: 'autosave', body })
  const first = (await save('Two'))!.latestVersion!
  const approval = await f.ask()
  const second = (await save('Three'))!.latestVersion!
  assert.equal(second.versionNumber, first.versionNumber)
  assert.notEqual(second.id, first.id)
  assert.match(String(await f.resolve(approval)), /draft or location changed/)
  assert.equal((await f.read()).publishedVersionId, null)
})

dbTest('cross-space move of the reviewed version requires another approval', async t => {
  const f = await fixture(t)
  const approval = await f.ask()
  const targetSpace = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.s.organizationId, projectId: f.s.projectId,
    name: 'Destination', createdBy: f.s.userId, visibility: 'organization' } })
  await f.prisma.$transaction(tx => applyTransferMove(tx, { organizationId: f.s.organizationId,
    targetSpace, pageIds: [f.page.id], rootIds: [f.page.id], parentPageId: null, startPosition: 0 }))
  assert.equal((await f.read()).latestVersion?.id, f.page.latestVersion?.id)
  assert.match(String(await f.resolve(approval)), /draft or location changed/)
  assert.equal((await f.read()).publishedVersionId, null)
})

dbTest('publication compares the reviewed revision under the page write lock', async t => {
  const f = await fixture(t)
  const approval = await f.ask()
  let updated = false
  const raced = f.prisma.$extends({ query: { agentCoreDocument: { async findUnique({ args, query }) {
    const result = await query(args)
    if (!updated) {
      updated = true
      await f.provider.updatePage(f.page.id, { ...f.author, metadata: { revisionRaced: true } })
    }
    return result
  } } } }) as unknown as PrismaClient
  assert.match(String(await f.resolve(approval, undefined, raced)), /draft or location changed/)
  assert.ok(updated)
  assert.equal((await f.read()).publishedVersionId, null)
})

for (const revoked of ['policy', 'owner-space write', 'draft disclosure', 'team membership'] as const) {
  dbTest(`losing ${revoked} between request and decision prevents publication`, async t => {
    const f = await fixture(t)
    const { prisma, s } = f
    const approval = await f.ask()
    switch (revoked) {
      case 'policy':
        await prisma.policyRule.updateMany({ where: { organizationId: s.organizationId, resourceType: 'knowledge_page',
          action: 'approve' }, data: { effect: 'deny' } })
        break
      case 'owner-space write':
        await prisma.knowledgeSpace.update({ where: { id: s.spaceId }, data: { createdBy: randomUUID(), writeRestricted: true } })
        break
      case 'draft disclosure':
        await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: s.organizationId,
          versionId: f.page.latestVersion!.id, scopeType: 'user', scopeId: randomUUID() } })
        break
      case 'team membership':
        await prisma.teamMember.deleteMany({ where: { userId: s.userId, teamId: f.resolver.tenant.teamId } })
        break
    }
    assert.match(String(await f.resolve(approval)), /no longer has permission/)
    assert.equal((await f.read()).publishedVersionId, null)
  })
}

for (const includesTeam of [true, false]) {
  dbTest(`delivery uses the prepared resolver entitlement (selected team included: ${includesTeam})`, async t => {
    const identity = { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(),
      tokenVersion: 1, assuranceCredentialId: randomUUID() }
    const f = await fixture(t, identity)
    const approval = await f.ask()
    const teamId = f.resolver.tenant.teamId!
    const receipt = {} as HumanAuthorityReceipt
    const current = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000), entitlements: {
      kind: 'uoa' as const, organizationId: f.s.organizationId, userId: f.s.userId, organizationRole: 'owner',
      teamIds: [includesTeam ? teamId : randomUUID()], teamRoles: { [identity.teamId]: 'owner' },
    } }
    const authority: HumanAuthorityAdmission = Object.assign(async () => current, {
      prepare: async () => ({ decision: current, receipt }),
      consume: async (_db: unknown, scope: { teamId: string; uoaIdentity?: UoaSessionIdentity }, presented: HumanAuthorityReceipt) => {
        assert.equal(presented, receipt)
        assert.equal(scope.teamId, teamId)
        assert.deepEqual(scope.uoaIdentity, identity)
        return current
      },
    })
    const note = await f.resolve(approval, authority)
    assert.equal(note, includesTeam ? 'effect: published' : 'effect: resolver no longer has permission to publish this draft')
    assert.equal((await f.read()).publishedVersionId, includesTeam ? f.page.latestVersion!.id : null)
  })
}
