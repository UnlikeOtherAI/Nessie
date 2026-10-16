import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { emailReplyFixture } from '../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { registerKnowledgeBodyDisclosureRoutes } from '../src/routes/knowledge-body-disclosure.js'
import type { KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('document release HTTP pins an already published body and refuses agent approval or stale review', async t => {
  const f = await emailReplyFixture(t)
  await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
  await f.prisma.policyRule.create({ data: { organizationId: f.org.id, scope: 'organization', scopeId: f.org.id,
    resourceType: 'knowledge_page', action: 'approve', effect: 'allow', createdBy: f.owner.id,
    bindings: { create: { actorType: 'user', actorId: f.owner.id } } } })
  const space = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, name: 'Decisions', createdBy: f.owner.id } })
  const page = await f.prisma.knowledgePage.create({ data: { spaceId: space.id, organizationId: f.org.id,
    projectId: f.project.id, title: 'Published decision', createdBy: f.owner.id,
    versions: { create: { versionNumber: 4, authorType: 'agent', authorId: f.agent.id, body: '<p>27 November</p>',
      basisScopes: { create: { organizationId: f.org.id, scopeType: 'user', scopeId: f.owner.id } } } },
  }, include: { versions: true } })
  await f.prisma.knowledgePage.update({ where: { id: page.id }, data: {
    status: 'published', publishedVersionId: page.versions[0]!.id } })
  let actor: AuthorizedActionContext = f.actor
  const app = Fastify()
  t.after(() => app.close())
  registerKnowledgeBodyDisclosureRoutes(app, { prisma: f.prisma,
    requireActorContext: () => actor } as KnowledgeRouteDeps)
  const url = `/api/knowledge-base/pages/${page.id}/project-body-disclosure`
  const initial = await app.inject({ method: 'GET', url })
  assert.equal(initial.statusCode, 200, initial.body)
  const review = initial.json().data
  const body = { versionId: review.versionId, projectId: review.projectId,
    contentHash: review.contentHash, basisHash: review.basisHash }
  for (const agentContext of [
    { ...f.actor, actor: { actorType: 'agent' as const, actorId: f.agent.id } },
    { ...f.actor, actionContext: { ...f.actor.actionContext, agentId: f.agent.id } },
    { ...f.actor, actionContext: { ...f.actor.actionContext, agentCredentialId: 'paired-agent' } },
  ]) {
    actor = agentContext
    for (const method of ['GET', 'POST'] as const) {
      const response = await app.inject({ method, url, ...(method === 'POST' ? { payload: body } : {}) })
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().error.code, 'DISCLOSURE_GRANT_REQUIRES_HUMAN')
    }
  }
  const foreignProject = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Other team' } })
  const foreignTeam = await f.prisma.team.create({ data: { projectId: foreignProject.id, name: 'Other team' } })
  await f.prisma.teamMember.create({ data: { teamId: foreignTeam.id, userId: f.owner.id } })
  actor = { ...f.actor, tenant: { ...f.actor.tenant, teamId: foreignTeam.id } }
  for (const method of ['GET', 'POST'] as const) {
    const response = await app.inject({ method, url, ...(method === 'POST' ? { payload: body } : {}) })
    assert.equal(response.statusCode, 409, 'Even a member of both teams cannot share across selected teams')
  }
  actor = f.actor
  assert.equal(await f.prisma.disclosureGrant.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal((await app.inject({ method: 'POST', url, payload: { ...body, approveAllSources: true } })).statusCode, 400)
  assert.equal((await app.inject({ method: 'POST', url, payload: { ...body, basisHash: '0'.repeat(64) } })).statusCode, 409)
  const shared = await app.inject({ method: 'POST', url, payload: body })
  assert.equal(shared.statusCode, 201, shared.body)
  const grant = await f.prisma.disclosureGrant.findUniqueOrThrow({ where: { id: shared.json().data.id } })
  assert.equal(grant.messageId, null)
  assert.equal(grant.knowledgeVersionId, body.versionId)
  assert.equal(grant.audienceKind, 'project')
  assert.equal(grant.audienceId, f.project.id)
  assert.equal(grant.contentHash, body.contentHash)
  assert.equal(grant.basisHash, body.basisHash)
  assert.equal((await app.inject({ method: 'GET', url })).json().data.grantId, grant.id)
  const provider = createNativeKnowledgeProvider(f.prisma)
  const reader = { kind: 'user' as const, userId: f.other.id, teamId: f.team.id,
    scopes: [{ scopeType: 'project', scopeId: f.project.id }] }
  const summaries = () => provider.listPageSummaries({ organizationId: f.org.id, spaceId: space.id,
    disclosureViewer: reader })
  const released = await summaries()
  assert.equal(released[0]?.id, page.id)
  assert.equal(released[0]?.title, '27 November', 'the summary captions only the exact released body')
  assert.equal(released[0]?.publishedReadOnly, true)
  assert.equal(released[0]?.latestVersion?.body, null)
  assert.equal(released[0]?.publishedVersion?.body, null)
  await f.prisma.disclosureGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } })
  assert.deepEqual(await summaries(), [], 'a revoked release disappears on the next summary read')
  assert.equal((await app.inject({ method: 'POST', url, payload: body })).statusCode, 201)
  const next = await f.prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 5,
    authorType: 'agent', authorId: f.agent.id, body: '<p>New unreviewed publication</p>' } })
  await f.prisma.knowledgePage.update({ where: { id: page.id }, data: { publishedVersionId: next.id } })
  assert.equal((await app.inject({ method: 'POST', url, payload: body })).statusCode, 409)
  assert.equal(await f.prisma.disclosureGrant.count({ where: { knowledgeVersionId: next.id } }), 0)
})
