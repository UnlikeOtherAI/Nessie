import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { waitForBlockedWriter } from './agent-core-fixture.js'
import { mcpUoaFixture } from './support/mcp-uoa-fixture.js'
import { boardCallFixture } from './mcp-board-create-fixture.js'
import { resolveApprovalRequest } from '../src/services/approvals.js'
import { createPlatformSkill, createPlatformSkillPage, readPublishedPlatformSkill,
  updatePlatformSkillPage, unpublishPlatformSkill } from '@nessie/knowledge'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { approvalTools } from '../src/mcp/tools/approvals.js'
import { coreApprovalContext, paired, scopes } from './mcp-human-approval-fixture.js'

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

async function assertPublicationCard(prisma: PrismaClient, approvalId: string, userId: string) {
  const stored = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
  const alerts = await prisma.userAlert.findMany({ where: { approvalRequestId: approvalId } })
  assert.deepEqual(alerts.map(item => item.userId), [userId])
  const messageId = alerts[0]!.messageId
  assert.ok(messageId)
  const card = await prisma.message.findUniqueOrThrow({ where: { id: messageId } })
  const { approvalGate } = card.metadata as { approvalGate: { toolName: string; approvalId: string; status: string } }
  assert.equal(approvalGate.approvalId, approvalId)
  assert.equal(approvalGate.status, 'pending')
  assert.equal(approvalGate.toolName, 'nessie_platform_skill_publish')
  assert.equal(stored.toolName, approvalGate.toolName)
  return messageId
}

dbTest('a paired platform operator saves one working copy, checks it and publishes only that clean bundle', async t => {
  const { context, actor, owner, other, prisma } = await coreApprovalContext(t, [...scopes, 'agents_read'])
  const slug = 'publication-' + randomUUID().slice(0, 8)
  const read = async () => await call(context, 'get', { slug }) as State
  const blocked = async (op: Promise<unknown>, status: number) =>
    assert.equal((await op as { status: number }).status, status)
  await blocked(call(context, 'get', { slug }), 403)
  await prisma.user.updateMany({ where: { id: { in: [owner.id, other.id] } }, data: { superAdmin: true } })
  const category = await prisma.platformSkillCategory.create({ data: { name: slug, slug } })
  const skill = await createPlatformSkill(prisma, owner.id,
    { slug, name: 'Release evidence', description: 'Explain changes.', categoryId: category.id })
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
    const rename = (name: string) => prisma.platformSkillCategory.update({ where: { id: category.id },
      data: { name, revision: { increment: 1 } } })
    await rename(slug + ' renamed')
    assert.equal((await read()).revision, edited.revision)
    assert.notEqual((await read()).digest, edited.digest)
    await blocked(call(context, 'get', { slug, offset: 1, expectedRevision: edited.revision,
      expectedDigest: edited.digest }), 409)
    await rename(slug)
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
    const events: { scopes: unknown; event: string; data: unknown }[] = []
    context.realtime = { publishWs: async (targets, event) => {
      events.push({ scopes: targets, event: event.event, data: event.data })
      return {} as never
    } }
    const request = () => call(context, 'publish', pin(pending)) as Promise<{
      status: string; approvalId: string; published: boolean
    }>
    const [first, second] = await Promise.all([request(), request()])
    assert.equal(first.status, 'awaiting_approval')
    assert.equal(first.approvalId, second.approvalId)
    assert.equal(first.published, false)
    assert.equal((await read()).publishedReleaseId, null)
    const approvalId = first.approvalId
    const originalCard = await assertPublicationCard(prisma, approvalId, owner.id)
    const alert = await prisma.userAlert.findFirstOrThrow({ where: { approvalRequestId: approvalId } })
    const message = await prisma.message.findUniqueOrThrow({ where: { id: originalCard } })
    assert.deepEqual(events, [{ scopes: [{ kind: 'channel', channelId: alert.channelId }],
      event: 'message.new', data: { channelId: alert.channelId, threadId: message.threadId,
        messageId: originalCard, restricted: true, role: 'assistant' } }])
    const dropAlert = () => prisma.userAlert.deleteMany({ where: { approvalRequestId: approvalId } })
    await dropAlert()
    assert.equal((await request()).approvalId, approvalId)
    assert.equal(await assertPublicationCard(prisma, approvalId, owner.id), originalCard)
    assert.equal(events.length, 1, 'Repairing the alert pointer does not announce a duplicate card')
    // Simulate the gap between committing the pending request and creating the first alert.
    await dropAlert()
    await prisma.message.delete({ where: { id: originalCard } })
    const retries = await Promise.all([request(), request()])
    assert.ok(retries.every(r => r.approvalId === approvalId))
    assert.equal(events.length, 2, 'Concurrent recovery announces the replacement only once')
    assert.notEqual(await assertPublicationCard(prisma, approvalId, owner.id), originalCard)
    assert.equal(await prisma.message.count({ where: { metadata: {
      path: ['approvalGate', 'approvalId'], equals: approvalId } } }), 1)
    const human = async () => resolveApprovalRequest(prisma, approvalId, actor, 'approved')
    await credentials.update({ where, data: { accessScopes: ['approvals_read', 'agents_read'] } })
    const downgraded = await human()
    assert.ok(downgraded && 'error' in downgraded && downgraded.error === 'APPROVER_REQUIRED')
    await credentials.update({ where, data: { accessScopes: saved.accessScopes } })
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
    const timeout = await call(context, 'publish', pin(waiting)) as { approvalId: string }
    const timedOutCard = await assertPublicationCard(prisma, timeout.approvalId, owner.id)
    await prisma.approvalRequest.update({ where: { id: timeout.approvalId }, data: { expiresAt: new Date(0) } })
    const timedOut = await resolveApprovalRequest(prisma, timeout.approvalId, actor, 'rejected')
    assert.ok(timedOut && 'error' in timedOut && timedOut.error === 'EXPIRED')
    assert.ok('expiredNow' in timedOut && timedOut.expiredNow)
    assert.equal(timedOut.approval.status, 'expired')
    const expiredMessage = await prisma.message.findUniqueOrThrow({ where: { id: timedOutCard } })
    assert.equal((expiredMessage.metadata as { approvalGate: { status: string } }).approvalGate.status, 'expired')
    const renamed = await call(context, 'publish', pin(waiting)) as { approvalId: string }
    assert.notEqual(renamed.approvalId, timeout.approvalId)
    await rename(slug + ' changed')
    const rejected = await resolveApprovalRequest(prisma, renamed.approvalId, actor, 'approved')
    assert.ok(rejected && 'error' in rejected && rejected.error === 'PLATFORM_SKILL_CHANGED')
    assert.ok('expiredNow' in rejected && rejected.expiredNow)
    assert.equal(rejected.approval.status, 'expired')
    assert.equal((await read()).publishedReleaseId, live.publishedReleaseId)
    await rename(slug)
    const pendingApproval = await call(context, 'publish', pin(waiting)) as { approvalId: string }
    assert.notEqual(pendingApproval.approvalId, renamed.approvalId)
    const different = await updatePlatformSkillPage(prisma, other.id, skillId, page.id, {
      revision: next.page.pageRevision, body: 'Another editor.' })
    assert.notEqual(different.latestVersion?.id, next.page.versionId)
    const stale = await resolveApprovalRequest(prisma, pendingApproval.approvalId, actor, 'approved')
    assert.ok(stale && 'error' in stale && stale.error === 'PLATFORM_SKILL_CHANGED')
    assert.ok('expiredNow' in stale && stale.expiredNow)
    assert.equal(stale.approval.status, 'expired')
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
    await prisma.platformSkillCategory.delete({ where: { id: category.id } })
  }
})

dbTest('a standing UOA connection publishes from the selected team only with live custody', async t => {
  const { prisma, user, org, identity: home, input, proof } = await mcpUoaFixture(t)
  const externalTeamId = randomUUID()
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Publishing' } })
  const team = await prisma.team.create({ data: { projectId: project.id,
    externalOrgId: home.organizationId, externalTeamId } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.user.update({ where: { id: user.id }, data: { superAdmin: true } })
  await prisma.agent.create({ data: { name: 'Personal Assistant', agentKind: 'personal_assistant',
    systemManaged: true, organizationId: org.id, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
  await prisma.uoaAssuranceCredential.update({ where: { id: proof.id }, data: {
    kind: 'agent_grant', allTeams: true, agentGrantRequestId: randomUUID() } })
  const teamRoles = { [externalTeamId]: 'admin' }
  const selected = { ...home, teamId: externalTeamId }
  const human = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['admin'] },
    tenant: { organizationId: org.id, teamId: team.id, projectId: project.id },
    actionContext: { requestId: randomUUID(), effectiveUserId: user.id,
      uoaIdentity: selected, uoaTeamRoles: teamRoles },
  })
  const connection = await paired(prisma, AuthorizedActionContextSchema.parse({ ...human,
    tenant: { organizationId: org.id, teamId: input.teamId, projectId: input.projectId },
    actionContext: { ...human.actionContext, uoaIdentity: home },
  }), [...scopes, 'agents_read'])
  const agentCredentialId = connection.actorContext.actionContext.agentCredentialId!
  await prisma.agentAccessCredential.update({ where: { id: agentCredentialId }, data: { allTeams: true } })
  const actorContext = AuthorizedActionContextSchema.parse({ ...human,
    actionContext: { ...human.actionContext, agentCredentialId } })
  const { context } = boardCallFixture({ prisma, org, project, team, user },
    { actorContext, scopes: connection.scopes })
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000), entitlements: {
    kind: 'uoa' as const, organizationId: org.id, userId: user.id, organizationRole: 'admin',
    teamIds: [team.id], teamRoles,
  } }
  const admission: HumanAuthorityAdmission = Object.assign(async () => allowed, {
    prepare: async () => ({ decision: allowed, receipt: {} as HumanAuthorityReceipt }),
    consume: async () => allowed,
  })
  context.humanAuthority = admission
  let expired = false
  const signIn = Object.assign(async () => allowed, {
    prepare: admission.prepare,
    consume: async () => expired ? { status: 'expired' as const } : allowed,
  })
  const operator = (await prepareActorHumanAuthority(signIn, AuthorizedActionContextSchema.parse({
    ...human, actionContext: { ...human.actionContext,
      uoaIdentity: { ...selected, assuranceCredentialId: randomUUID() } },
  }))).actorContext!
  // An obsolete, separately approved team grant must not shadow the standing grant.
  const old = await prisma.uoaAssuranceCredential.create({ data: {
    ...proof, id: randomUUID(), assuranceId: randomUUID(), teamId: externalTeamId,
    kind: 'agent_grant', agentGrantRequestId: randomUUID(), revokedAt: new Date(),
  } })
  await prisma.agentAccessCredentialTeam.create({ data: { credentialId: agentCredentialId,
    teamId: team.id, projectId: project.id, uoaIdentity: { ...selected, assuranceCredentialId: old.id } } })
  const slug = 'selected-' + randomUUID().slice(0, 8)
  const category = await prisma.platformSkillCategory.create({ data: { name: slug, slug } })
  const skill = await createPlatformSkill(prisma, user.id, {
    slug, name: 'Selected guidance', categoryId: category.id, description: 'Use in the selected workspace.',
  })
  const skillId = skill.id
  try {
    await createPlatformSkillPage(prisma, user.id, skillId,
      { title: 'SKILL.md', kind: 'document', body: 'Check the selected workspace.' })
    const draft = await call(context, 'get', { slug }) as State
    assert.equal(draft.skillId, skillId)
    await call(context, 'write', { skillId, revision: draft.revision, change: { action: 'check' } })
    const checked = await call(context, 'get', { slug }) as State
    await prisma.catalogContentReview.update({ where: { id: checked.reviewId },
      data: { state: 'clean', completedAt: new Date(), model: 'fixture' } })
    const { approvalId } = await call(context, 'publish', pin(checked)) as { approvalId: string }
    await assertPublicationCard(prisma, approvalId, user.id)
    const decide = (value: 'approved' | 'rejected' = 'approved') =>
      resolveApprovalRequest(prisma, approvalId, operator, value)
    const custody = (revokedAt: Date | null) => prisma.uoaAssuranceCredential.update({
      where: { id: proof.id }, data: { revokedAt } })
    expired = true
    const rejected = await decide('rejected')
    assert.ok(rejected && 'error' in rejected && rejected.error === 'APPROVER_REQUIRED')
    // The archive rejection precedes the skill's normal authority recheck.
    const changeCategory = (archivedAt: Date | null) => prisma.platformSkillCategory.update({
      where: { id: category.id }, data: { archivedAt } })
    await changeCategory(new Date())
    const signedOut = await decide()
    assert.ok(signedOut && 'error' in signedOut && signedOut.error === 'APPROVER_REQUIRED')
    assert.equal(await prisma.platformSkillRelease.count({ where: { skillId } }), 0)
    await assertPublicationCard(prisma, approvalId, user.id)
    await changeCategory(null)
    expired = false
    let pending: ReturnType<typeof decide> | undefined
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`
      pending = decide()
      await waitForBlockedWriter(tx)
      expired = true
    })
    const late = await pending!
    assert.ok(late && 'error' in late && late.error === 'APPROVER_REQUIRED')
    assert.equal(await prisma.platformSkillRelease.count({ where: { skillId } }), 0)
    assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })).status, 'pending')
    await assertPublicationCard(prisma, approvalId, user.id)
    expired = false
    // Revoke the standing grant while the release is waiting on its custody lock.
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM uoa_assurance_credentials WHERE id = ${proof.id}::uuid FOR UPDATE`
      pending = decide()
      await waitForBlockedWriter(tx)
      await tx.uoaAssuranceCredential.update({ where: { id: proof.id }, data: { revokedAt: new Date() } })
      // The feed takes the paired credential after custody. The blocked
      // decision must not own a conflicting lock on that second row.
      await tx.agentAccessCredential.update({ where: { id: agentCredentialId }, data: { revokedAt: new Date() } })
    })
    const revoked = await pending!
    assert.ok(revoked && 'error' in revoked && revoked.error === 'APPROVER_REQUIRED')
    assert.equal(await prisma.platformSkillRelease.count({ where: { skillId } }), 0)
    await prisma.agentAccessCredential.update({ where: { id: agentCredentialId }, data: { revokedAt: null } })
    const custodyOnly = await decide()
    assert.ok(custodyOnly && 'error' in custodyOnly && custodyOnly.error === 'APPROVER_REQUIRED')
    await custody(null)
    const approved = await decide()
    assert.ok(approved && !('error' in approved))
    assert.equal(await prisma.platformSkillRelease.count({ where: { skillId } }), 1)
  } finally {
    await prisma.catalogContentReview.deleteMany({ where: { subjectId: skillId } })
    await prisma.platformSkillAudit.deleteMany({ where: { skillId } })
    await prisma.platformSkill.delete({ where: { id: skillId } })
    await prisma.platformSkillCategory.delete({ where: { id: category.id } })
    await prisma.uoaAssuranceCredential.delete({ where: { id: old.id } })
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
