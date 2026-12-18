import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { applyTransferMove } from '@nessie/knowledge'
import { writeKnowledgeFileVersion } from '../src/services/knowledge-file-version.js'
import { getApprovalRequest, resolveApprovalRequest } from '../src/services/approvals.js'
import { draftFixture } from './agent-core-fixture.js'
import { publicationDeliveryFixture as fixture } from './mcp-publish-approval-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('repeat requests publish only the newest revision, with one pending card per document', async t => {
  const f = await fixture(t)
  const before = await f.ask()
  const edited = await f.provider.updatePage(f.page.id, { ...f.author, body: 'Two', expectedRevision: f.page.revision })
  assert.equal(edited?.latestVersion?.id, f.page.latestVersion?.id)
  assert.equal(edited?.latestVersion?.draftRevision, 1)
  const [, stale] = await Promise.all([
    f.ask(),
    resolveApprovalRequest(f.prisma, before, f.resolver, 'approved'),
  ])
  assert.equal(stale && 'error' in stale && stale.error, 'DOCUMENT_REVIEW_REQUIRED')
  const receipts = await Promise.all([f.ask(), f.ask(), f.ask()])
  assert.equal(new Set(receipts).size, 1)
  const pending = await f.prisma.approvalRequest.findMany({ where: { organizationId: f.s.organizationId, status: 'pending' } })
  assert.equal(pending.length, 1)
  assert.equal(pending[0]?.id, receipts[0])
  assert.equal((pending[0]?.context as Prisma.JsonObject)['draftRevision'], 1)
  assert.equal((await f.read()).publishedVersionId, null)
  const decisions = await Promise.all(receipts.slice(0, 2).map(id =>
    resolveApprovalRequest(f.prisma, id, f.resolver, 'approved')))
  assert.equal(decisions.filter(decision => decision && !('error' in decision)).length, 1)
  assert.equal(decisions.filter(decision => decision && 'error' in decision
    && decision.error === 'ALREADY_RESOLVED').length, 1)
  assert.equal((await f.read()).publishedVersion?.body, 'Two')
})

dbTest('changing page metadata expires the pending approval without rewriting the draft', async t => {
  const f = await fixture(t)
  const approval = await f.ask()
  const updated = await f.provider.updatePage(f.page.id, {
    ...f.author, expectedRevision: f.page.revision, metadata: { reviewNote: 'Updated context' },
  })
  assert.equal(updated?.latestVersion?.id, f.page.latestVersion?.id)
  assert.equal(updated?.latestVersion?.draftRevision, f.page.latestVersion?.draftRevision)
  assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval } })).status, 'expired')
  const stale = await resolveApprovalRequest(f.prisma, approval, f.resolver, 'approved')
  assert.equal(stale && 'error' in stale && stale.error, 'DOCUMENT_REVIEW_REQUIRED')
})

dbTest('a superseded draft attachment is deleted through FileService while the published file is retained', async t => {
  const f = await draftFixture(t)
  const page = await f.provider.getPage(f.org.id, f.pageId)
  assert.ok(page)
  const old = await f.prisma.attachment.findUniqueOrThrow({ where: { id: f.draft.attachmentId! } })
  const published = await f.prisma.attachment.findUniqueOrThrow({ where: { id: f.version.attachmentId! } })
  const updated = await writeKnowledgeFileVersion({
    actor: f.actor, body: Object.assign(Readable.from(['New working rules']), { truncated: false }),
    fileService: f.files, filename: 'personality.md', mime: 'text/markdown', markdown: true, page,
    prisma: f.prisma, provider: f.provider, expectedLatestVersionId: f.draft.id, expectedDraftRevision: 0,
  })
  assert.equal(updated.kind, 'created')
  assert.equal(await f.storage.get(old.storageKey), null)
  assert.ok(await f.storage.get(published.storageKey))
  const events = await f.prisma.storageUsageEvent.findMany({ where: { attachmentId: old.id },
    select: { operation: true, organizationId: true, projectId: true, teamId: true, spaceId: true,
      uploaderId: true, deltaBytes: true } })
  const { operation, deltaBytes, ...chargedScope } = events.find(event => event.operation === 'store')!
  assert.equal(operation, 'store')
  assert.equal(chargedScope.projectId, f.project.id)
  assert.equal(chargedScope.teamId, f.team.id)
  assert.equal(chargedScope.spaceId, page.spaceId)
  assert.deepEqual(events.find(event => event.operation === 'delete'), {
    ...chargedScope, deltaBytes: -deltaBytes, operation: 'delete',
  })
  assert.ok(await f.prisma.queueJob.findFirst({ where: { topic: 'knowledge.draft_file_cleanup',
    idempotencyKey: { endsWith: old.id } } }))
})

dbTest('metadata edits keep the version but require a fresh approval for the new revision', async t => {
  const f = await fixture(t)
  const first = await f.ask()
  const updated = await f.provider.updatePage(f.page.id, { ...f.author, metadata: { edition: 2 } })
  assert.equal(updated?.latestVersion?.id, f.page.latestVersion?.id)
  const next = await f.ask()
  assert.notEqual(next, first)
  assert.equal(await f.ask(), next)
  const stale = await resolveApprovalRequest(f.prisma, first, f.resolver, 'approved')
  assert.equal(stale && 'error' in stale && stale.error, 'DOCUMENT_REVIEW_REQUIRED')
  assert.equal((await f.read()).publishedVersionId, null)
  assert.equal((await getApprovalRequest(f.prisma, first, f.resolver))?.documentPublicationOutcome, 'changed')
  assert.equal(await f.resolve(next), 'effect: published')
  assert.equal((await getApprovalRequest(f.prisma, next, f.resolver))?.documentPublicationOutcome, 'published')
})

dbTest('autosave can reuse the reviewed version number but never its publication approval', async t => {
  const f = await fixture(t)
  const save = (body: string) => f.provider.updatePage(f.page.id, { ...f.author, versionIntent: 'autosave', body })
  const first = (await save('Two'))!.latestVersion!
  const approval = await f.ask()
  const second = (await save('Three'))!.latestVersion!
  assert.equal(second.versionNumber, first.versionNumber)
  assert.equal(second.id, first.id)
  assert.equal(second.draftRevision, (first.draftRevision ?? 0) + 1)
  const stale = await resolveApprovalRequest(f.prisma, approval, f.resolver, 'approved')
  assert.equal(stale && 'error' in stale && stale.error, 'DOCUMENT_REVIEW_REQUIRED')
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
  const stale = await resolveApprovalRequest(f.prisma, approval, f.resolver, 'approved')
  assert.equal(stale && 'error' in stale && stale.error, 'DOCUMENT_REVIEW_REQUIRED')
  assert.equal((await f.read()).publishedVersionId, null)
})
