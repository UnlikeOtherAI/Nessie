import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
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
  const { context, owner, other, prisma } = await coreApprovalContext(t, [...scopes, 'agents_read'])
  const slug = 'publication-' + randomUUID()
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
    const published = await call(context, 'publish', pin(pending)) as { publishedReleaseId: string }
    const live = await read()
    assert.ok(live.publishedReleaseId)
    assert.equal(live.publishedReleaseId, published.publishedReleaseId)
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
    await blocked(call(context, 'publish', { ...pin(pending), revision: next.revision,
      publishedReleaseId: next.publishedReleaseId }), 409)
    const different = await updatePlatformSkillPage(prisma, other.id, skillId, page.id, {
      revision: next.page.pageRevision, body: 'Another editor.' })
    assert.notEqual(different.latestVersion?.id, next.page.versionId)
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
