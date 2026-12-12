import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient, type Prisma } from '@prisma/client'
import { applyTransferMove } from '@nessie/knowledge'
import { createUoaHumanAdmission, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { APPROVAL_ACTIONS, parseProjectId, type UoaSessionIdentity } from '@nessie/schemas'
import { requestMcpDocumentPublication } from '../src/mcp/tools/document-publish.js'
import { getApprovalRequest, listApprovalRequests, resolveApprovalRequest } from '../src/services/approvals.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import { checkPolicy } from '../src/services/policy.js'
import { deliverApprovalEffect } from '../src/services/approval-effect-delivery.js'
import { publicationDeliveryFixture as fixture } from './mcp-publish-approval-fixture.js'

import { registerApprovalRoutes } from '../src/routes/approvals.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const migrationSql = (name: string) => readFileSync(new URL(`../prisma/historical-test-fixtures/${name}/migration.sql`, import.meta.url), 'utf8')
const historicalReceipts = migrationSql('20261203110000_historical_document_publication_receipts')
const ambiguousRetries = migrationSql('20261203120000_ambiguous_document_publication_retries')

dbTest('a local paired agent can request publication of AGENTS.md while its owner has team access', async t => {
  const f = await fixture(t, undefined, 'AGENTS.md')
  const { prisma, s, requester } = f
  const teamId = f.resolver.tenant.teamId!
  const owner = await prisma.agent.create({ data: { organizationId: s.organizationId, teamId,
    ownerUserId: s.userId, name: 'CTO', visibility: 'team' } })
  await prisma.agentCoreDocument.create({ data: { agentId: owner.id, pageId: f.page.id, role: 'identity' } })
  requester.humanAuthority = createUoaHumanAdmission(prisma)
  const id = await f.ask()
  assert.equal((await f.read()).publishedVersionId, null)
  assert.equal(await f.resolve(id, requester.humanAuthority), 'effect: published')
  assert.equal((await f.read()).publishedVersionId, f.page.latestVersion!.id)

  await f.provider.updatePage(f.page.id, { ...f.author, body: 'Revised working rules' })
  const next = await f.ask()
  await prisma.teamMember.deleteMany({ where: { teamId, userId: s.userId } })
  const refused = await requestMcpDocumentPublication(requester, f.page.id)
  assert.ok('error' in refused, JSON.stringify(refused))
  assert.equal(await prisma.approvalRequest.count({ where: { organizationId: s.organizationId } }), 2)
  await f.resolve(next, requester.humanAuthority)
  const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: next } })
  assert.equal(approval.documentPublicationOutcome, 'denied')
  assert.equal((await f.read()).publishedVersionId, f.page.latestVersion!.id)
})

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
  assert.equal((await getApprovalRequest(f.prisma, first, f.resolver))?.documentPublicationOutcome, 'changed')
  assert.equal(await f.resolve(next), 'effect: published')
  assert.equal((await getApprovalRequest(f.prisma, next, f.resolver))?.documentPublicationOutcome, 'published')
})

for (const pinned of [false, true]) {
  dbTest(`old producer, new resolver: legacy request expires and requires a new review (revision present: ${pinned})`, async t => {
    const f = await fixture(t)
    const legacy = await f.ask()
    await f.prisma.approvalRequest.update({ where: { id: legacy }, data: { action: 'knowledge.page.publish', context: {
      pageId: f.page.id, spaceId: f.page.spaceId, versionId: f.page.latestVersion!.id,
        ...(pinned ? { revision: f.page.revision } : {}),
    } } })
    const fresh = await f.ask()
    assert.notEqual(fresh, legacy)
    const result = await resolveApprovalRequest(f.prisma, legacy, f.resolver, 'approved')
    assert.equal(result && 'error' in result && result.error, 'DOCUMENT_REVIEW_REQUIRED')
    const retired = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: legacy } })
    assert.equal(retired.documentPublicationOutcome, 'review_required')
    assert.equal(retired.status, 'expired')
    assert.equal(retired.effectRetryAt, null)
    await deliverApprovalEffect(f.prisma, legacy)
    assert.equal((await f.read()).publishedVersionId, null)
    assert.equal(await f.resolve(fresh), 'effect: published')
  })
}

dbTest('an older dispatcher defers the new action; a current consumer publishes once on retry', async t => {
  const f = await fixture(t)
  const id = await f.ask()
  assert.equal((await getApprovalRequest(f.prisma, id, f.resolver))?.action, 'knowledge.page.publish')
  const list = await listApprovalRequests(f.prisma, f.resolver, { action: 'knowledge.page.publish' })
  assert.equal(list.data.find(row => row.id === id)?.action, 'knowledge.page.publish')

  // This test file runs in its own process. Give the consumer the pre-v2 switch vocabulary
  // for its first delivery, leaving the actual row, queue, authority and fallback untouched.
  const descriptor = Object.getOwnPropertyDescriptor(APPROVAL_ACTIONS, 'knowledgePagePublishV2')!
  assert.ok(Reflect.deleteProperty(APPROVAL_ACTIONS, 'knowledgePagePublishV2'))
  try {
    await resolveApprovalRequest(f.prisma, id, f.resolver, 'approved')
  } finally {
    Object.defineProperty(APPROVAL_ACTIONS, 'knowledgePagePublishV2', descriptor)
  }
  const pending = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id } })
  assert.equal(pending.status, 'approved')
  assert.equal(pending.action, 'knowledge.page.publish.v2')
  assert.equal(pending.effectCompletedAt, null)
  assert.equal((await getApprovalRequest(f.prisma, id, f.resolver))?.documentPublicationOutcome, 'processing')
  assert.ok(pending.effectRetryAt)
  assert.match(pending.resolutionNote ?? '', /'knowledge\.page\.publish\.v2' is not recognised/)
  assert.equal((await f.read()).publishedVersionId, null)

  await f.prisma.approvalRequest.update({ where: { id }, data: { effectRetryAt: new Date(0) } })
  await deliverApprovalEffect(f.prisma, id)
  await deliverApprovalEffect(f.prisma, id)
  assert.equal((await f.read()).publishedVersionId, f.page.latestVersion!.id)
  assert.equal(await f.prisma.knowledgeChangeJournal.count({ where: { pageId: f.page.id, kind: 'page_published' } }), 1)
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
  const targetSpace = await f.prisma.knowledgeSpace.create({ data: { organizationId: f.s.organizationId,
    projectId: f.s.projectId,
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

for (const revoked of ['policy', 'owner-space write', 'draft disclosure', 'team membership', 'organization membership'] as const) {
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
        await prisma.knowledgeSpace.update({ where: { id: s.spaceId },
          data: { createdBy: randomUUID(), writeRestricted: true } })
        break
      case 'draft disclosure':
        await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: s.organizationId,
          versionId: f.page.latestVersion!.id, scopeType: 'user', scopeId: randomUUID() } })
        break
      case 'organization membership':
        await prisma.organizationMember.updateMany({ where: { organizationId: s.organizationId, userId: s.userId },
          data: { deactivatedAt: new Date() } })
        break
      case 'team membership':
        await prisma.teamMember.deleteMany({ where: { userId: s.userId, teamId: f.resolver.tenant.teamId } })
        break
    }
    assert.match(String(await f.resolve(approval)), /no longer has permission/)
    assert.equal((await getApprovalRequest(prisma, approval, f.resolver))?.documentPublicationOutcome, 'denied')
    assert.equal((await f.read()).publishedVersionId, null)
  })
}

const teamAuthority = (identity: UoaSessionIdentity, organizationId: string, userId: string,
  teamId: string, includesTeam: boolean, role: string): HumanAuthorityAdmission => {
  const receipt = {} as HumanAuthorityReceipt
  const current = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000), entitlements: {
    kind: 'uoa' as const, organizationId, userId, organizationRole: role,
    teamIds: [includesTeam ? teamId : randomUUID()], teamRoles: { [identity.teamId]: role },
  } }
  const authority: HumanAuthorityAdmission = Object.assign(async () => current, {
    prepare: async () => ({ decision: current, receipt }),
    consume: async (_db: unknown, scope: { teamId: string; uoaIdentity?: UoaSessionIdentity },
      presented: HumanAuthorityReceipt) => {
      assert.equal(presented, receipt)
      assert.equal(scope.teamId, teamId)
      assert.deepEqual(scope.uoaIdentity, identity)
      return current
    },
  })
  return authority
}

for (const includesTeam of [true, false]) {
  dbTest(`delivery uses the prepared resolver entitlement (selected team included: ${includesTeam})`, async t => {
    const identity = { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(),
      tokenVersion: 1, assuranceCredentialId: randomUUID() }
    const f = await fixture(t, identity)
    const approval = await f.ask()
    const teamId = f.resolver.tenant.teamId!
    const authority = teamAuthority(identity, f.s.organizationId, f.s.userId, teamId, includesTeam, 'owner')
    const note = await f.resolve(approval, authority)
    assert.equal(note, includesTeam ? 'effect: published' : 'effect: resolver no longer has permission to publish this draft')
    assert.equal((await f.read()).publishedVersionId, includesTeam ? f.page.latestVersion!.id : null)
  })
}

dbTest('the selected-team MCP requester and resolver use the destination notebook policy', async t => {
  const identity = { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(),
    tokenVersion: 1, assuranceCredentialId: randomUUID() }
  const f = await fixture(t, identity, 'AGENTS.md')
  const { prisma, s, requester } = f
  const teamId = f.resolver.tenant.teamId!
  const ambient = await prisma.project.create({ data: { organizationId: s.organizationId, teamId, name: 'Pairing project' } })
  const owner = await prisma.agent.create({ data: { organizationId: s.organizationId, teamId, name: 'Notebook owner',
    ownerUserId: s.userId, visibility: 'private' } })
  requester.actorContext = { ...requester.actorContext,
    tenant: { ...f.resolver.tenant, projectId: parseProjectId(ambient.id) },
    actionContext: { ...requester.actorContext.actionContext, uoaIdentity: identity } }
  requester.humanAuthority = teamAuthority(identity, s.organizationId, s.userId, teamId, true, 'member')
  requester.knowledge = createKnowledgeAccess({ prisma, knowledgeProvider: f.provider } as KnowledgeRouteDeps)
  requester.checkPolicy = checkPolicy

  const rule = (scope: 'project' | 'agent', scopeId: string, effect: 'allow' | 'deny') => prisma.policyRule.create({ data: {
    organizationId: s.organizationId, scope, scopeId, resourceType: 'knowledge_page', action: 'approve', effect,
    createdBy: s.userId, bindings: { create: { actorType: 'user', actorId: s.userId } },
  } })
  const ambientAllow = await rule('project', ambient.id, 'allow')
  // The credential still says owner and its pairing project allows this action. Neither entitles a current member here.
  const request = () => requestMcpDocumentPublication(requester, f.page.id)
  assert.deepEqual(await request(), { error: 'Knowledge base access denied: NO_MATCHING_ALLOW' })

  await prisma.knowledgeSpace.update({ where: { id: s.spaceId }, data: { ownerAgentId: owner.id, visibility: 'private' } })
  const projectDeny = await rule('project', s.projectId, 'deny')
  assert.deepEqual(await request(), { error: 'Knowledge base access denied: EXPLICIT_DENY' })
  await prisma.policyRule.delete({ where: { id: projectDeny.id } })
  const agentDeny = await rule('agent', owner.id, 'deny')
  assert.deepEqual(await request(), { error: 'Knowledge base access denied: EXPLICIT_DENY' })
  await prisma.policyRule.delete({ where: { id: agentDeny.id } })
  assert.equal(await prisma.approvalRequest.count({ where: { organizationId: s.organizationId } }), 0)

  // The pairing project now denies. The entitled owner can request publication in the ordinary notebook.
  await prisma.policyRule.update({ where: { id: ambientAllow.id }, data: { effect: 'deny' } })
  const id = await f.ask()
  const stored = await prisma.approvalRequest.findUniqueOrThrow({ where: { id } })
  assert.equal(stored.projectId, f.page.projectId)
  assert.equal(stored.teamId, teamId)
  assert.equal(stored.action, 'knowledge.page.publish.v2')
  assert.equal(await f.resolve(id, requester.humanAuthority), 'effect: published')
  assert.equal((await f.read()).publishedVersionId, f.page.latestVersion!.id)

  await t.test('the bound owner can approve a new AGENTS.md version in the private agent notebook', async () => {
    await prisma.agentCoreDocument.create({ data: { agentId: owner.id, pageId: f.page.id, role: 'identity' } })
    await f.provider.updatePage(f.page.id, { ...f.author, body: 'Use the current computer catalog for coding and review.' })
    const draft = await f.read()
    const reviewedVersion = draft.latestVersion!.id
    assert.notEqual(reviewedVersion, draft.publishedVersionId)
    assert.equal(draft.publishedVersionId, f.page.latestVersion!.id)

    // Core instructions require a destination approval grant as well as the private agent's edit authority.
    assert.deepEqual(await request(), { error: 'Knowledge base access denied: NO_MATCHING_ALLOW' })
    const grant = await rule('agent', owner.id, 'deny')
    assert.deepEqual(await request(), { error: 'Knowledge base access denied: EXPLICIT_DENY' })
    await prisma.policyRule.update({ where: { id: grant.id }, data: { effect: 'allow' } })

    const beforeTransfer = await f.ask()
    const notebookMember = await prisma.knowledgeSpaceMember.create({ data: {
      organizationId: s.organizationId, spaceId: s.spaceId, userId: s.userId,
    } })
    const newOwner = await prisma.user.create({ data: { uoaSub: randomUUID() } })
    try {
      await prisma.agent.update({ where: { id: owner.id }, data: { ownerUserId: newOwner.id } })
      // The former owner retains both notebook write access and the agent-scoped approval grant.
      const refused = await request()
      assert.equal('code' in refused && refused.code, 'AGENT_EDIT_PRIVATE_OWNER_ONLY', JSON.stringify(refused))
      await f.resolve(beforeTransfer, requester.humanAuthority)
      const receipt = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: beforeTransfer } })
      assert.equal(receipt.documentPublicationOutcome, 'denied')
      assert.equal((await f.read()).publishedVersionId, draft.publishedVersionId)
    } finally {
      await prisma.agent.update({ where: { id: owner.id }, data: { ownerUserId: s.userId } })
      await prisma.user.delete({ where: { id: newOwner.id } })
      await prisma.knowledgeSpaceMember.delete({ where: { id: notebookMember.id } })
    }

    const next = await f.ask()
    assert.equal(await f.ask(), next)
    assert.equal((await f.read()).publishedVersionId, draft.publishedVersionId)
    assert.equal(await f.resolve(next, requester.humanAuthority), 'effect: published')
    assert.equal((await f.read()).publishedVersionId, reviewedVersion)
  })
})

dbTest('refusing a newer draft keeps the previous publication and its original receipt', async t => {
  const f = await fixture(t)
  const first = await f.ask()
  assert.equal(await f.resolve(first), 'effect: published')
  const published = (await f.read()).publishedVersionId
  await f.provider.updatePage(f.page.id, { ...f.author, body: 'Second edition' })
  const next = await f.ask()
  await f.provider.updatePage(f.page.id, { ...f.author, body: 'Third edition' })
  await f.resolve(next)
  assert.equal((await f.read()).publishedVersionId, published)
  assert.equal((await getApprovalRequest(f.prisma, next, f.resolver))?.documentPublicationOutcome, 'changed')

  await f.prisma.approvalRequest.update({ where: { id: first }, data: { effectCompletedAt: null } })
  await deliverApprovalEffect(f.prisma, first)
  assert.equal((await getApprovalRequest(f.prisma, first, f.resolver))?.documentPublicationOutcome, 'published')
  assert.equal(await f.prisma.knowledgeChangeJournal.count({ where: { pageId: f.page.id, kind: 'page_published' } }), 1)
})

dbTest('the drained cutover expires only outstanding legacy document requests and closes their queued effects', async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const directory = new URL('../prisma/historical-test-fixtures/20261203100000_document_publication_outcome/', import.meta.url)
  const updates = readFileSync(new URL('migration.sql', directory), 'utf8').match(/^UPDATE approval_requests[^;]*;/gm) ?? []
  assert.equal(updates.length, 2)
  const manifest = JSON.parse(readFileSync(new URL('../../deploy-incompatible-migrations.json', directory), 'utf8'))
  const squash = JSON.parse(readFileSync(new URL('../../baseline-squash.json', directory), 'utf8'))
  assert.ok(
    manifest.some((entry: { migration: string }) => entry.migration === '20261203100000_document_publication_outcome')
      || squash.squashedThrough >= '20261203100000_document_publication_outcome',
  )
  await prisma.$transaction(async tx => {
    // Shadow the actual table in this connection; the migration SQL cannot touch another test's approvals.
    await tx.$executeRaw`CREATE TEMP TABLE approval_requests ON COMMIT DROP AS
      SELECT id::text AS specimen, status, action, effect_completed_at, effect_claimed_at, effect_retry_at,
        effect_actor_context, resolved_at, updated_at, resolution_note, document_publication_outcome
      FROM public.approval_requests WITH NO DATA`
    await tx.$executeRaw`INSERT INTO pg_temp.approval_requests (specimen, status, action, effect_actor_context, effect_completed_at, resolution_note) VALUES
      ('pending','pending','knowledge.page.publish',NULL,NULL,NULL),
      ('queued','approved','knowledge.page.publish','{}',NULL,'Original decision'),
      ('completed','approved','knowledge.page.publish','{}',now(),'Original result'),
      ('historical','approved','knowledge.page.publish',NULL,NULL,'Original result'),
      ('rejected','rejected','knowledge.page.publish',NULL,NULL,NULL),
      ('current','pending','knowledge.page.publish.v2',NULL,NULL,NULL),
      ('ordinary','pending','tool.invoke',NULL,NULL,NULL)`
    await tx.$executeRaw`SET LOCAL search_path TO pg_temp`
    for (const update of updates) await tx.$executeRawUnsafe(update)
    const rows = await tx.$queryRaw<{ specimen: string; status: string; done: boolean; outcome: string | null; note: string | null }[]>`
      SELECT specimen, status::text, effect_completed_at IS NOT NULL AS done, document_publication_outcome::text AS outcome,
        resolution_note AS note FROM pg_temp.approval_requests ORDER BY specimen`
    assert.deepEqual(rows.filter(r => r.outcome).map(r => [r.specimen, r.status, r.done, r.outcome, r.note]), [
      ['pending', 'expired', false, 'review_required', null],
      ['queued', 'approved', true, 'review_required', 'Original decision'],
    ])
    assert.deepEqual(rows.filter(r => !r.outcome).map(r => [r.specimen, r.status, r.done]), [
      ['completed', 'approved', true], ['current', 'pending', false], ['historical', 'approved', false],
      ['ordinary', 'pending', false], ['rejected', 'rejected', false],
    ])
  })
})

dbTest('historical publication receipts use the old delivery acknowledgement or the exact successful publication audit', async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`CREATE TEMP TABLE approval_requests ON COMMIT DROP AS
      SELECT id, organization_id, context, action, status, effect_actor_context, effect_completed_at, resolution_note,
        document_publication_outcome, ''::text AS specimen FROM public.approval_requests WITH NO DATA`
    await tx.$executeRaw`CREATE TEMP TABLE audit_logs ON COMMIT DROP AS
      SELECT organization_id, resource_type, resource_id, action, outcome, metadata FROM public.audit_logs WITH NO DATA`
    await tx.$executeRaw`SET LOCAL search_path TO pg_temp, public`
    const org = randomUUID()
    await tx.$executeRaw`INSERT INTO pg_temp.approval_requests (id, organization_id, context, action, status,
        effect_actor_context, effect_completed_at, resolution_note, document_publication_outcome, specimen)
      SELECT gen_random_uuid(), ${org}::uuid, '{"pageId":"page","versionId":"version"}'::jsonb,
        'knowledge.page.publish', 'approved', CASE WHEN inline THEN NULL ELSE '{}'::jsonb END,
        CASE WHEN inline THEN NULL ELSE now() END, note, receipt::"DocumentPublicationOutcome", specimen
      FROM (VALUES
        ('delivered', false, 'Reviewed · effect: published', NULL),
        ('superseded', false, 'effect: draft superseded by a newer version — re-request publication', NULL),
        ('missing', false, 'Looks fine · effect: page no longer exists', NULL),
        ('malformed', false, 'effect: approval context malformed — publish not attempted', NULL),
        ('inline', true, 'Reviewed · effect: page no longer exists', NULL),
        ('inline-no-ack', true, 'effect: published', NULL),
        ('audited', false, 'Original decision', 'review_required'),
        ('audited-before-refusal', false, 'effect: draft superseded by a newer version — re-request publication', NULL),
        ('previously-classified-with-audit', false, 'effect: page no longer exists', 'missing'),
        ('claimed-before-ack', false, 'Human note · effect: published', 'review_required'),
        ('retry-before-ack', false, ' · effect failed: response lost', 'review_required'),
        ('retry-refused', false, ' · effect failed: response lost · effect: page no longer exists', NULL),
        ('unrecognised', false, 'effect: some other action was published', NULL),
        ('pending-at-drain', false, NULL, 'review_required'),
        ('ordinary', false, 'effect: published', NULL),
        ('rejected', false, 'effect: published', NULL),
        ('v2', false, 'effect: published', NULL)
      ) AS cases(specimen, inline, note, receipt)`
    await tx.$executeRaw`UPDATE pg_temp.approval_requests SET status = 'expired' WHERE specimen = 'pending-at-drain'`
    await tx.$executeRaw`UPDATE pg_temp.approval_requests SET status = 'rejected' WHERE specimen = 'rejected'`
    await tx.$executeRaw`UPDATE pg_temp.approval_requests SET action = 'tool.invoke' WHERE specimen = 'ordinary'`
    await tx.$executeRaw`UPDATE pg_temp.approval_requests SET action = 'knowledge.page.publish.v2' WHERE specimen = 'v2'`
    await tx.$executeRaw`INSERT INTO pg_temp.audit_logs SELECT organization_id, 'approval', id::text, 'approval.approved',
      'success', jsonb_build_object('action', action) FROM pg_temp.approval_requests WHERE specimen = 'inline'`
    await tx.$executeRaw`INSERT INTO pg_temp.audit_logs SELECT organization_id, 'knowledge_page', 'page', 'kb.page.published',
      'success', jsonb_build_object('approvalId', id, 'publishedVersionId', 'version')
      FROM pg_temp.approval_requests WHERE specimen IN ('audited', 'audited-before-refusal', 'previously-classified-with-audit')`
    await tx.$executeRaw`INSERT INTO pg_temp.audit_logs
      SELECT CASE WHEN mismatch = 'org' THEN gen_random_uuid() ELSE a.organization_id END, 'knowledge_page',
        CASE WHEN mismatch = 'page' THEN 'another page' ELSE 'page' END, 'kb.page.published', 'success',
        jsonb_build_object('approvalId', CASE WHEN mismatch = 'approval' THEN gen_random_uuid() ELSE a.id END,
          'publishedVersionId', CASE WHEN mismatch = 'version' THEN 'another version' ELSE 'version' END)
      FROM pg_temp.approval_requests a CROSS JOIN unnest(ARRAY['org','page','approval','version']) AS mismatch
      WHERE a.specimen = 'claimed-before-ack'`
    const history = () => tx.$queryRaw`SELECT specimen, status::text, resolution_note, effect_completed_at
      FROM pg_temp.approval_requests ORDER BY specimen`
    const before = await history()
    await tx.$executeRawUnsafe(historicalReceipts)
    await tx.$executeRawUnsafe(ambiguousRetries)
    assert.equal(await tx.$executeRawUnsafe(ambiguousRetries), 0)
    assert.deepEqual(await history(), before)
    const rows = await tx.$queryRaw<{ specimen: string; outcome: string | null }[]>`
      SELECT specimen, document_publication_outcome::text AS outcome FROM pg_temp.approval_requests`
    assert.deepEqual(Object.fromEntries(rows.map(row => [row.specimen, row.outcome])), {
      delivered: 'published', superseded: null, missing: null, malformed: null,
      inline: 'missing', 'inline-no-ack': null, audited: 'published', 'audited-before-refusal': 'published',
      'previously-classified-with-audit': 'published',
      'claimed-before-ack': null, 'retry-before-ack': null, 'retry-refused': null, unrecognised: null,
      'pending-at-drain': 'review_required', ordinary: null, rejected: null, v2: null,
    })
  })
})

dbTest('a legacy publish that committed before a silent crash and retried after an edit has an unknown receipt', async t => {
  const f = await fixture(t)
  const id = await f.ask()
  const versionId = f.page.latestVersion!.id
  await f.prisma.approvalRequest.update({ where: { id }, data: {
    action: 'knowledge.page.publish', status: 'approved', resolution: 'approved', resolverId: f.s.userId,
    context: { pageId: f.page.id, versionId, spaceId: f.page.spaceId, title: f.page.title },
    resolvedAt: new Date(), effectActorContext: f.resolver as Prisma.InputJsonValue, effectClaimedAt: new Date(),
  } })
  // The old provider's page transaction returned before the separate audit and acknowledgement writes.
  await f.provider.publishPage({ pageId: f.page.id, organizationId: f.s.organizationId,
    actorUserId: f.s.userId, expectedVersionId: versionId })
  assert.equal(await f.prisma.auditLog.count({ where: { organizationId: f.s.organizationId,
    action: 'kb.page.published', resourceId: f.page.id } }), 0)
  const edited = await f.provider.updatePage(f.page.id, { ...f.author, body: 'Later draft' })
  assert.notEqual(edited?.latestVersion?.id, versionId)
  const retryNote = 'effect: draft superseded by a newer version — re-request publication'
  await f.prisma.approvalRequest.update({ where: { id }, data: {
    effectCompletedAt: new Date(), effectClaimedAt: null, resolutionNote: retryNote,
  } })

  await f.prisma.$transaction(async tx => {
    // Limit both actual migration statements to this one fixture in the shared test database.
    await tx.$queryRaw`SELECT set_config('nessie.test_approval', ${id}, true)`
    await tx.$executeRaw`CREATE TEMP VIEW approval_requests AS SELECT * FROM public.approval_requests
      WHERE id = current_setting('nessie.test_approval')::uuid WITH LOCAL CHECK OPTION`
    await tx.$executeRaw`SET LOCAL search_path TO pg_temp, public`
    await tx.$executeRawUnsafe(historicalReceipts)
    const prior = await tx.approvalRequest.findUniqueOrThrow({ where: { id } })
    assert.equal(prior.documentPublicationOutcome, 'changed')
    await tx.$executeRawUnsafe(ambiguousRetries)
    await tx.$executeRaw`DROP VIEW pg_temp.approval_requests`
  })
  await deliverApprovalEffect(f.prisma, id)
  const stored = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id } })
  assert.equal(stored.documentPublicationOutcome, null)
  assert.equal(stored.resolutionNote, retryNote)
  assert.equal(stored.status, 'approved')
  assert.ok(stored.effectCompletedAt)
  const read = await getApprovalRequest(f.prisma, id, f.resolver)
  assert.equal(read?.documentPublicationOutcome, 'unknown')
  const list = await listApprovalRequests(f.prisma, f.resolver, { action: 'knowledge.page.publish' })
  assert.equal(list.data.find(row => row.id === id)?.documentPublicationOutcome, 'unknown')
  assert.equal((await f.read()).publishedVersionId, versionId)
  assert.equal(await f.prisma.knowledgeChangeJournal.count({ where: { pageId: f.page.id, kind: 'page_published' } }), 1)
})

dbTest('an approved legacy intent without a receipt stays unknown in reads and cannot replay', async t => {
  const f = await fixture(t)
  const id = await f.ask()
  await f.prisma.approvalRequest.update({ where: { id }, data: { action: 'knowledge.page.publish', status: 'approved',
    resolverId: f.s.userId, resolution: 'approved', resolvedAt: new Date(), resolutionNote: 'Human note · effect: published' } })
  const read = () => getApprovalRequest(f.prisma, id, f.resolver)
  assert.equal((await read())?.documentPublicationOutcome, 'unknown')
  await deliverApprovalEffect(f.prisma, id)
  await deliverApprovalEffect(f.prisma, id)
  assert.equal((await read())?.documentPublicationOutcome, 'unknown')
  const list = await listApprovalRequests(f.prisma, f.resolver, { action: 'knowledge.page.publish' })
  assert.equal(list.data.find(row => row.id === id)?.documentPublicationOutcome, 'unknown')
  const stored = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id } })
  assert.equal(stored.resolutionNote, 'Human note · effect: published')
  assert.equal(stored.status, 'approved')
  assert.ok(stored.effectCompletedAt)
  assert.equal((await f.read()).publishedVersionId, null)
  assert.equal(await f.prisma.knowledgeChangeJournal.count({ where: { pageId: f.page.id, kind: 'page_published' } }), 0)
})

dbTest('pressing a legacy card returns its terminal status and invalidates the other open cards', async t => {
  const f = await fixture(t)
  const id = await f.ask()
  await f.prisma.approvalRequest.update({ where: { id }, data: { action: 'knowledge.page.publish' } })
  const app = Fastify()
  t.after(() => app.close())
  const outcomes: string[] = []
  registerApprovalRoutes(app, { prisma: f.prisma, requireActorContext: () => f.resolver,
    realtimeHub: { publishWs: async (_scopes: unknown, event: { data: { outcome: string } }) => {
      outcomes.push(event.data.outcome) } },
  } as unknown as RouteDeps)
  const resolve = () => app.inject({ method: 'POST', url: `/api/v1/workflows/approvals/${id}/resolve`, payload: { resolution: 'approved' } })
  const first = await resolve()
  assert.equal(first.statusCode, 409, first.body)
  assert.deepEqual(first.json().error.details, { status: 'expired', documentPublicationOutcome: 'review_required' })
  const raced = await resolve()
  assert.equal(raced.json().error.code, 'ALREADY_RESOLVED')
  assert.deepEqual(raced.json().error.details, first.json().error.details)
  assert.deepEqual(outcomes, ['expired'])
})
