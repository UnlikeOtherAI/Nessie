import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { resolveApprovalRequest } from '../src/services/approvals.js'
import { createPlatformSkill, createPlatformSkillPage, readPublishedPlatformSkill,
  updatePlatformSkillPage, unpublishPlatformSkill } from '@nessie/knowledge'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { approvalTools } from '../src/mcp/tools/approvals.js'
import { coreApprovalContext, scopes } from './mcp-human-approval-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
type State = {
  skillId: string; revision: number; check: string; digest: string; reviewId: string
  hasUnpublishedChanges: boolean; publishedReleaseId: string | null
  page: { pageId: string; pageRevision: number; versionId: string; publishedVersionId: string | null; body: string }
}
const call = (ctx: McpToolContext, verb: string, input: Record<string, unknown>) =>
  approvalTools().find(tool => tool.name === 'nessie_platform_skill_' + verb)!.run(ctx, input)
const pin = ({ skillId, revision, digest, reviewId, publishedReleaseId }: State) =>
  ({ skillId, revision, digest, reviewId, publishedReleaseId })

dbTest('a paired platform operator saves one working copy, checks it and publishes only that clean bundle', async t => {
  const { context, actor, owner, other, prisma } = await coreApprovalContext(t, [...scopes, 'agents_read'])
  const slug = 'publication-' + randomUUID().slice(0, 8)
  const read = async () => await call(context, 'get', { slug }) as State
  const blocked = async (op: Promise<unknown>, status: number) =>
    assert.equal((await op as { status: number }).status, status)
  await blocked(call(context, 'get', { slug }), 403)
  await prisma.user.updateMany({ where: { id: { in: [owner.id, other.id] } }, data: { superAdmin: true } })
  const skill = await createPlatformSkill(prisma, owner.id,
    { slug, name: 'Release evidence', description: 'Explain changes.', category: 'Authoring' })
  const skillId = skill.id
  try {
    const page = await createPlatformSkillPage(prisma, owner.id, skillId,
      { title: 'SKILL.md', kind: 'document', body: 'Start here.' })
    const save = (s: State, body: string) => call(context, 'write', { skillId, revision: s.revision,
      change: { action: 'save', pageId: page.id, pageRevision: s.page.pageRevision, body } })
    const check = (s: State) => call(context, 'write', { skillId, revision: s.revision, change: { action: 'check' } })
    const draft = await read()
    assert.equal(draft.publishedReleaseId, null)
    assert.equal(draft.hasUnpublishedChanges, true)
    await assert.rejects(call({ ...context, scopes: ['agents_write'] }, 'write', {}), /approvals_write/)
    await Promise.all([save(draft, 'One.'), save(draft, 'Two.')]).then(results => {
      assert.equal(results.filter(x => (x as { status?: number }).status === 409).length, 1)
    })
    await save(await read(), 'Explain the change clearly.')
    const edited = await read()
    assert.equal(edited.page.versionId, draft.page.versionId)
    assert.equal(edited.page.body, 'Explain the change clearly.')
    assert.equal(await prisma.platformSkillVersion.count({ where: { pageId: page.id } }), 1)
    await save(edited, edited.page.body)
    assert.equal((await read()).revision, edited.revision)
    await blocked(check(draft), 409)
    await check(edited)
    const pending = await read()
    assert.equal(pending.check, 'pending')
    await blocked(call(context, 'publish', pin(pending)), 409)
    const result = (state: string) => prisma.catalogContentReview.update({ where: { id: pending.reviewId },
      data: { state, completedAt: new Date(), model: 'fixture' } })
    await result('unavailable')
    await blocked(call(context, 'publish', pin(pending)), 409)
    await result('clean')
    for (const stale of [{ digest: '0'.repeat(64) }, { reviewId: randomUUID() }, { publishedReleaseId: randomUUID() }]) {
      await blocked(call(context, 'publish', { ...pin(pending), ...stale }), 409)
    }
    await blocked(call({ ...context, actorContext: { ...context.actorContext, actionContext: {
      ...context.actorContext.actionContext, agentCredentialId: undefined } } }, 'publish', pin(pending)), 403)
    await blocked(call(context, 'get', { slug, offset: 1, expectedRevision: edited.revision }), 409)
    await blocked(call(context, 'get', { slug, offset: 1, expectedRevision: edited.revision,
      expectedDigest: '0'.repeat(64) }), 409)
    const where = { id: context.actorContext.actionContext.agentCredentialId! }
    const credentials = prisma.agentAccessCredential
    const saved = await credentials.findUniqueOrThrow({ where })
    await credentials.update({ where, data: { scopes: ['agents_read', 'approvals_read'] } })
    await blocked(call(context, 'publish', pin(pending)), 403)
    await credentials.update({ where, data: { scopes: saved.scopes } })
    const request = () => call(context, 'publish', pin(pending)) as Promise<{
      status: string; approvalId: string; published: boolean
    }>
    const [first, second] = await Promise.all([request(), request()])
    assert.equal(first.status, 'awaiting_approval')
    assert.equal(first.approvalId, second.approvalId)
    assert.equal(first.published, false)
    assert.equal((await read()).publishedReleaseId, null)
    const approvalId = first.approvalId
    const human = async () => resolveApprovalRequest(prisma, approvalId, actor, 'approved')
    const attempted = await resolveApprovalRequest(prisma, approvalId, context.actorContext, 'approved')
    assert.ok(attempted && 'error' in attempted && attempted.error === 'APPROVER_REQUIRED')
    const decide = approvalTools().find(tool => tool.name === 'nessie_approval_decide')!
    await blocked(decide.run(context, { approvalId, decision: 'approve' }), 403)
    await credentials.update({ where, data: { revokedAt: new Date() } })
    await blocked(call(context, 'get', { slug }), 403)
    const revoked = await human()
    assert.ok(revoked && 'error' in revoked && revoked.error === 'APPROVER_REQUIRED')
    assert.equal(await prisma.platformSkillRelease.count({ where: { skillId } }), 0)
    await credentials.update({ where, data: { revokedAt: null } })
    const claims = await Promise.all([human(), human()])
    assert.equal(claims.filter(x => x && !('error' in x)).length, 1)
    const live = await read()
    assert.ok(live.publishedReleaseId)
    const receipt = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
    assert.equal(receipt.status, 'approved')
    assert.equal(receipt.resolverId, owner.id)
    assert.ok(receipt.effectCompletedAt)
    assert.equal((receipt.context as { releasedId: string }).releasedId, live.publishedReleaseId)
    assert.equal(live.page.publishedVersionId, edited.page.versionId)
    assert.equal(live.hasUnpublishedChanges, false)
    await blocked(call(context, 'publish', pin(pending)), 409)
    assert.equal(await prisma.platformSkillRelease.count({ where: { skillId } }), 1)
    assert.equal(await prisma.platformSkillAudit.count({ where: { skillId, actorId: owner.id,
      action: 'skill.published_via_mcp' } }), 1)
    await save(live, 'Next draft.')
    const next = await read()
    assert.notEqual(next.page.versionId, live.page.versionId)
    assert.equal(next.page.publishedVersionId, live.page.versionId)
    assert.equal(next.hasUnpublishedChanges, true)
    assert.equal(next.check, 'not_checked')
    assert.equal((await readPublishedPlatformSkill(prisma, { skillId })).body, edited.page.body)
    const published = { slug, view: 'published', releaseId: live.publishedReleaseId }
    const actual = await call(context, 'get', published) as State & { paths: string[] }
    assert.deepEqual(actual.paths, ['SKILL.md'])
    assert.equal(actual.page.body, edited.page.body)
    assert.equal(actual.page.versionId, live.page.versionId)
    await blocked(call(context, 'get', { ...published, offset: 1 }), 409)
    const part = await call(context, 'get', { ...published, offset: 1, versionId: live.page.versionId }) as State
    assert.equal(part.page.body, edited.page.body.slice(1))
    await blocked(call(context, 'publish', { ...pin(pending), revision: next.revision,
      publishedReleaseId: next.publishedReleaseId }), 409)
    await check(next)
    const waiting = await read()
    await prisma.catalogContentReview.update({ where: { id: waiting.reviewId },
      data: { state: 'clean', model: 'fixture', completedAt: new Date() } })
    const pendingApproval = await call(context, 'publish', pin(waiting)) as { approvalId: string }
    const different = await updatePlatformSkillPage(prisma, other.id, skillId, page.id, {
      revision: next.page.pageRevision, body: 'Another editor.' })
    assert.notEqual(different.latestVersion?.id, next.page.versionId)
    const stale = await resolveApprovalRequest(prisma, pendingApproval.approvalId, actor, 'approved')
    assert.ok(stale && 'error' in stale && stale.error === 'PUBLICATION_CHANGED')
    assert.equal((await read()).publishedReleaseId, live.publishedReleaseId)
    await save(await read(), 'Back with the first editor.')
    assert.equal(await prisma.platformSkillVersion.count({ where: { pageId: page.id, activeDraft: true } }), 1)
    const historical = (id: string) => prisma.platformSkillVersion.findUniqueOrThrow({ where: { id } })
    assert.equal((await historical(next.page.versionId)).body, next.page.body)
    assert.equal((await historical(different.latestVersion!.id)).body, 'Another editor.')
    const last = await read()
    await unpublishPlatformSkill(prisma, owner.id, skillId, last.revision)
    await save(await read(), 'Safe after withdrawal.')
    assert.equal((await historical(live.page.versionId)).body, edited.page.body)
    await prisma.user.update({ where: { id: owner.id }, data: { superAdmin: false } })
    await blocked(call(context, 'get', { slug }), 403)
    await blocked(save(last, 'Revoked'), 403)
  } finally {
    await prisma.catalogContentReview.deleteMany({ where: { subjectId: skillId } })
    await prisma.platformSkillAudit.deleteMany({ where: { skillId } })
    await prisma.platformSkill.delete({ where: { id: skillId } })
  }
})

dbTest('migration preserves old drafts and never reopens a withdrawn release', async () => {
  const prisma = new PrismaClient()
  const file = '../prisma/migrations/20261227213400_platform_skill_working_copy/migration.sql'
  const migration = readFileSync(new URL(file, import.meta.url), 'utf8')
  try {
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`CREATE TEMP TABLE platform_skill_pages (
        id text, kind text, published_version_id text) ON COMMIT DROP`
      await tx.$executeRaw`CREATE TEMP TABLE platform_skill_versions (
        id text, page_id text, version_number integer) ON COMMIT DROP`
      await tx.$executeRaw`CREATE TEMP TABLE platform_skill_releases (
        documents jsonb, revoked_at timestamptz) ON COMMIT DROP`
      await tx.$executeRaw`INSERT INTO platform_skill_pages VALUES
        ('one', 'document', 'a'), ('two', 'document', NULL), ('three', 'document', 'e')`
      await tx.$executeRaw`INSERT INTO platform_skill_versions VALUES
        ('a', 'one', 1), ('b', 'one', 2), ('c', 'one', 3), ('d', 'two', 1), ('e', 'three', 1)`
      await tx.$executeRaw`INSERT INTO platform_skill_releases VALUES
        ('{"SKILL.md":{"versionId":"d","pageId":"two"}}', now())`
      for (const sql of migration.split(';').map(s => s.trim()).filter(Boolean)) {
        await tx.$executeRawUnsafe(sql)
      }
      const rows = await tx.$queryRaw<{ id: string; active: boolean }[]>`
        SELECT id, active_draft AS active FROM platform_skill_versions ORDER BY id`
      assert.equal(rows.length, 5)
      assert.deepEqual(rows.filter(r => r.active).map(r => r.id), ['c'])
      await tx.$executeRaw`SAVEPOINT before_duplicate`
      await assert.rejects(tx.$executeRaw`UPDATE platform_skill_versions SET active_draft = true WHERE id = 'b'`,
        /23505|unique/i)
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_duplicate`
    })
  } finally { await prisma.$disconnect() }
})
