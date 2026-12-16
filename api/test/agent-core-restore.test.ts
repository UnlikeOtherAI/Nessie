import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { setTimeout as pause } from 'node:timers/promises'
import test from 'node:test'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { CoreDocumentArchivedError, ensureCanonicalAgentCore,
  readCanonicalAgentCore, restoreArchivedAgentCoreDocument } from '@nessie/knowledge'
import { emailReplyFixture } from '../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { draftFixture, fixture } from './agent-core-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('an archived required source is read-only until an explicit, idempotent human restore preserves its history', async t => {
  const f = await fixture(t)
  await f.files.delete(f.version.attachmentId!, f.org.id, f.input.attribution)
  await f.prisma.knowledgePage.update({ where: { id: f.style.pageId }, data: { status: 'archived' } })
  const run = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id, status: 'running' } })
  const snapshot = await f.prisma.runCoreDocumentSnapshot.create({ data: { runId: run.id,
    versionId: f.version.id, role: 'working_rules' } })
  const before = await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } })
  const oldVersions = await f.prisma.knowledgePageVersion.findMany({ where: { pageId: f.style.pageId } })
  const attachments = await f.prisma.attachment.count({ where: { organizationId: f.org.id } })
  const opening = t.mock.method(f.files, 'openStream')
  await assert.rejects(ensureCanonicalAgentCore(f.prisma, f.provider, f.files, f.input), CoreDocumentArchivedError)
  await assert.rejects(readCanonicalAgentCore(f.prisma, f.files, f.input), CoreDocumentArchivedError)
  const read = await f.read()
  assert.equal(read.statusCode, 200, read.body)
  assert.deepEqual(read.json().data.core, { state: 'restore_required', canRestore: true,
    files: [{ filename: 'personality.md', role: 'working_rules', pageId: f.style.pageId, versionId: f.version.id }] })
  assert.equal(read.json().data.coreDocuments, undefined)
  assert.equal(opening.mock.callCount(), 0, 'archive detection opens neither approved source')
  opening.mock.restore()
  assert.deepEqual(await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } }), before)
  assert.deepEqual(await f.prisma.knowledgePageVersion.findMany({ where: { pageId: f.style.pageId } }), oldVersions)
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), attachments)
  const stale = await f.restore({ ...f.body, expectedPublishedVersionId: randomUUID() })
  assert.equal(stale.statusCode, 409, stale.body)
  const restored = await Promise.all([f.restore(), f.restore()])
  assert.deepEqual(restored.map(response => response.statusCode), [204, 204])
  const current = await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } })
  assert.equal(current.status, 'published')
  assert.equal(current.revision, before.revision + 1)
  assert.equal(current.publishedVersionId, before.publishedVersionId)
  assert.deepEqual(await f.prisma.knowledgePageVersion.findMany({ where: { pageId: f.style.pageId } }), oldVersions,
    'the restore action neither rewrites versions nor reconstructs source bytes')
  const loaded = await f.read()
  assert.equal(loaded.statusCode, 200, loaded.body)
  assert.equal(loaded.json().data.core.state, 'active')
  assert.equal(loaded.json().data.coreDocuments.find((row: { role: string }) => row.role === 'working_rules').markdown, '')
  assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: f.style.pageId } }), 2,
    'only the subsequent normal read repairs the provably empty source')
  assert.deepEqual(await f.prisma.runCoreDocumentSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } }), snapshot)
})

dbTest('restore keeps original human authority, current team membership, exact role and retained-page boundaries', async t => {
  const f = await fixture(t)
  await f.prisma.knowledgePage.update({ where: { id: f.style.pageId }, data: { status: 'archived' } })
  const denied = await prepareActorHumanAuthority(createUoaHumanAdmission(f.prisma), {
    actor: { actorId: f.other.id, actorType: 'user', roles: [] },
    tenant: { organizationId: f.org.id, teamId: f.team.id }, actionContext: { requestId: randomUUID() } })
  assert.equal(denied.decision.status, 'allowed')
  f.setActor(denied.actorContext!)
  const view = await f.read()
  assert.equal(view.statusCode, 200, view.body)
  assert.equal(view.json().data.core.canRestore, false)
  assert.equal((await f.restore()).statusCode, 403, 'another member cannot repair a person-owned agent')
  f.setActor(f.actor)
  assert.equal((await f.restore({ ...f.body, role: 'identity' })).statusCode, 409)
  const member = await f.prisma.organizationMember.findUniqueOrThrow({ where: {
    organizationId_userId: { organizationId: f.org.id, userId: f.owner.id } } })
  await f.prisma.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: new Date() } })
  assert.equal((await f.restore()).statusCode, 403, 'the original prepared receipt cannot defeat revocation')
  await f.prisma.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: null } })
  let racingRestore: ReturnType<typeof f.restore> | undefined
  try {
    await f.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${f.agent.id}), hashtext('agent_core_migration'))`
      const [holder] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      racingRestore = f.restore()
      // Fastify's thenable injection starts on await/then, not construction.
      void racingRestore.then(() => undefined)
      let blocked = false
      const deadline = Date.now() + 5_000
      while (!blocked && Date.now() < deadline) {
        const [row] = await tx.$queryRaw<Array<{ blocked: boolean }>>`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE ${holder!.pid}::integer = ANY(pg_blocking_pids(pid))) AS blocked`
        blocked = row!.blocked
        if (!blocked) await pause(20)
      }
      assert.equal(blocked, true, 'restore passed preflight and is waiting on the canonical source lock')
      await tx.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: new Date() } })
    }, { timeout: 15_000 })
  } finally { await racingRestore }
  assert.equal((await racingRestore)!.statusCode, 403, 'authority lost while waiting is refused under the lock')
  assert.equal((await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } })).status, 'archived')
  await f.prisma.organizationMember.update({ where: { id: member.id }, data: { deactivatedAt: null } })
  await f.prisma.knowledgePage.update({ where: { id: f.style.pageId }, data: { deletedAt: new Date() } })
  await assert.rejects(restoreArchivedAgentCoreDocument(f.prisma, { ...f.body,
    agentId: f.agent.id, organizationId: f.org.id, actor: f.editActor }), /instructions were removed/)
  assert.equal((await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.style.pageId } })).status, 'archived')
})

dbTest('the restore-required response retains exact published-version disclosure restrictions', async t => {
  const f = await fixture(t)
  await f.prisma.knowledgePage.update({ where: { id: f.style.pageId }, data: { status: 'archived' } })
  const privateChannel = await f.prisma.channel.create({ data: { organizationId: f.org.id,
    projectId: f.project.id, teamId: f.team.id, label: 'Private source', slug: `private-${randomUUID()}`,
    visibility: 'private' } })
  await f.prisma.knowledgePageVersionDisclosureSource.create({ data: { versionId: f.version.id,
    organizationId: f.org.id, sourceChannelId: privateChannel.id, sourceAuthorUserId: f.other.id } })
  const response = await f.read()
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().data, { space: { canRead: false } },
    'role names and page/version references never escape through the repair state')
})

for (const action of ['publish_draft', 'keep_published']) {
  dbTest(`About resolves only the reviewed core draft with ${action} and retains history`, async t => {
    const f = await draftFixture(t)
    const { prisma, pageId, versionId, draft } = f
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: f.agent.id } })
    const read = await f.read()
    assert.equal(read.statusCode, 200, read.body)
    const { core, coreDocuments } = read.json().data
    assert.equal(core.state, 'draft_pending')
    assert.equal(core.canEdit, true)
    assert.equal(core.files[0].draft.versionId, draft.id)
    assert.equal(core.files[0].draft.versionNumber, 9)
    assert.equal(core.files[0].publishedVersionNumber, 4)
    assert.equal(coreDocuments.find((d: { pageId: string }) => d.pageId === pageId).markdown, '')
    const save = await f.save()
    assert.equal(save.statusCode, 409, save.body)
    assert.match(save.body, /AGENT_CORE_DRAFT_PENDING/)
    assert.match(save.body, /v4.*v9.*About/)
    for (const field of ['expectedPublishedVersionId', 'expectedLatestVersionId', 'pageId']) {
      const stale = await f.reconcile({ action, [field]: randomUUID() })
      assert.equal(stale.statusCode, 409, stale.body)
      assert.match(stale.body, /AGENT_CORE_STALE/)
    }
    const snapshot = () => prisma.knowledgePage.findUniqueOrThrow({ where: { id: pageId },
      include: { versions: { orderBy: { versionNumber: 'asc' } } } })
    await prisma.knowledgePageVersionBasisScope.createMany({ data: [
      { organizationId: f.org.id, versionId, scopeType: 'organization', scopeId: f.org.id },
      { organizationId: f.org.id, versionId: draft.id, scopeType: 'user', scopeId: f.owner.id },
    ] })
    const before = await snapshot()
    assert.equal(before.publishedVersionId, versionId)
    const response = await f.reconcile({ action })
    assert.equal(response.statusCode, 204, response.body)
    assert.equal((await f.reconcile({ action })).statusCode, 204)
    assert.equal((await f.reconcile({ action: action === 'publish_draft' ? 'keep_published' : 'publish_draft' })).statusCode, 409)
    const after = await snapshot()
    assert.equal(after.openVersionId, null)
    assert.deepEqual(after.versions.slice(0, 2), before.versions)
    assert.equal(after.versions.length, action === 'publish_draft' ? 2 : 3)
    assert.equal(after.publishedVersionId, after.versions.at(-1)!.id)
    const lineage = await prisma.knowledgePageVersionBasisScope.findMany({
      where: { versionId: after.publishedVersionId! }, select: { scopeId: true } })
    assert.deepEqual(lineage.map(scope => scope.scopeId).sort(), action === 'publish_draft' ? [f.org.id, f.owner.id].sort() : [f.org.id])
    if (action === 'keep_published') {
      const receipt = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: pageId, action: 'kb.page.updated' } })
      assert.ok(!JSON.stringify(receipt.metadata).includes(draft.id))
      assert.equal((receipt.metadata as Record<string, string>).expectedLatestVersionHash,
        createHash('sha256').update(draft.id).digest('hex'))
      assert.equal((await f.reconcile({ action, expectedLatestVersionId: randomUUID() })).statusCode, 409)
      assert.equal(after.versions.at(-1)!.versionNumber, 10)
      assert.notEqual(after.versions.at(-1)!.attachmentId, before.versions[0]!.attachmentId)
    }
    const result = await readCanonicalAgentCore(prisma, f.files, f.input)
    assert.equal(result?.speakingStyle, action === 'publish_draft' ? 'Draft words' : '')
    assert.deepEqual(result?.documents.find(d => d.role === 'identity'), f.core.documents.find(d => d.role === 'identity'))
    assert.deepEqual(await prisma.agent.findUniqueOrThrow({ where: { id: f.agent.id } }), agent)
    assert.equal((await f.read()).json().data.core.state, 'active')
    assert.equal(await prisma.auditLog.count({ where: { resourceId: pageId, action: 'kb.page.updated' } }), 1)
  })
}

dbTest('only a human editor who can read the draft can resolve either way', async t => {
  const f = await draftFixture(t)
  const denied = await prepareActorHumanAuthority(createUoaHumanAdmission(f.prisma), {
    actor: { actorId: f.other.id, actorType: 'user', roles: [] },
    tenant: { organizationId: f.org.id, teamId: f.team.id }, actionContext: { requestId: randomUUID() } })
  f.setActor(denied.actorContext!)
  assert.equal((await f.read()).json().data.core.canEdit, false)
  assert.equal((await f.reconcile()).statusCode, 403)
  f.setActor({ ...f.actor, actor: { ...f.actor.actor, actorType: 'agent', actorId: f.agent.id } })
  assert.equal((await f.reconcile()).statusCode, 403)
  f.setActor(f.actor)
  await f.prisma.knowledgePageVersionBasisScope.create({ data: { versionId: f.draft.id,
    organizationId: f.org.id, scopeType: 'user', scopeId: f.other.id } })
  const read = await f.read()
  assert.equal(read.json().data.core.files[0].draft, null)
  assert.ok(!read.body.includes(f.draft.id) && !read.body.includes('Draft words'))
  const save = await f.save()
  assert.equal(save.statusCode, 409)
  assert.doesNotMatch(save.body, /v9/)
  for (const action of ['publish_draft', 'keep_published']) assert.equal((await f.reconcile({ action })).statusCode, 403)
})

dbTest('reconciliation refuses a draft without a Markdown attachment and leaves both versions alone', async t => {
  const f = await draftFixture(t)
  const attachmentId = f.draft.attachmentId!
  await f.prisma.attachment.update({ where: { id: attachmentId },
    data: { filename: 'invalid.bin', mime: 'application/octet-stream' } })
  const response = await f.reconcile()
  assert.equal(response.statusCode, 409, response.body)
  assert.match(response.body, /AGENT_CORE_RECONCILE_CONFLICT/)
  const page = await f.prisma.knowledgePage.findUniqueOrThrow({ where: { id: f.pageId } })
  assert.equal(page.publishedVersionId, f.versionId)
  assert.equal(page.openVersionId, f.draft.id)
})

dbTest('paired credentials cannot choose either instruction version through HTTP', async t => {
  const f = await draftFixture(t)
  for (const machine of [{ agentCredentialId: randomUUID() }, { machinePurpose: 'agent.reminder' as const }]) {
    f.setActor({ ...f.actor, actionContext: { ...f.actor.actionContext, ...machine } })
    assert.equal((await f.read()).json().data.core.canEdit, false)
    for (const action of ['publish_draft', 'keep_published']) assert.equal((await f.reconcile({ action })).statusCode, 403)
  }
})

for (const effect of ['deny', 'allow'] as const) {
  dbTest('draft publication respects ' + (effect === 'deny' ? 'explicit denies' : 'required approval'), async t => {
    const f = await draftFixture(t)
    await f.prisma.policyRule.create({ data: { organizationId: f.org.id, scope: 'agent', scopeId: f.agent.id,
      resourceType: 'knowledge_page', action: 'approve', effect, createdBy: f.owner.id,
      ...(effect === 'allow' ? { conditions: { requiresApproval: true } } : {}),
      bindings: { create: { actorType: 'user', actorId: f.owner.id } } } })
    const result = await f.reconcile()
    assert.equal(result.statusCode, 403, result.body)
    assert.equal((await f.read()).json().data.core.state, 'draft_pending')
  })
}

for (const action of ['publish_draft', 'keep_published']) {
  dbTest('missing blank v4 remains reviewable until ' + action, async t => {
    const f = await draftFixture(t)
    await f.files.delete(f.version.attachmentId!, f.org.id, f.input.attribution)
    const opening = t.mock.method(f.files, 'openStream')
    const stored = t.mock.method(f.files, 'store')
    const result = await f.read()
    assert.equal(result.statusCode, 200, result.body)
    const { core } = result.json().data
    assert.equal(core.state, 'draft_pending')
    assert.equal(core.canEdit, true)
    assert.equal(core.files[0].draft.versionId, f.draft.id)
    assert.equal(stored.mock.callCount(), 0)
    assert.equal((await f.save()).statusCode, 409)
    const response = await f.reconcile({ action })
    assert.equal(response.statusCode, 204, response.body)
    assert.ok(opening.mock.calls.every(call => call.arguments[0] !== f.version.attachmentId))
    const resultCore = await readCanonicalAgentCore(f.prisma, f.files, f.input)
    assert.equal(resultCore?.speakingStyle, action === 'publish_draft' ? 'Draft words' : '')
  })
}

dbTest('a newer draft during staging defeats reconciliation and rolls back the scoped copy', async t => {
  const f = await draftFixture(t)
  const { files, prisma, pageId, input } = f
  const next = await files.store({ ...input, body: Readable.from(['Newer']), filename: 'personality.md',
    mime: 'text/markdown', scope: { projectId: f.project.id, teamId: f.team.id, spaceId: f.style.spaceId } })
  const original = files.store.bind(files)
  const remove = t.mock.method(files, 'delete')
  let staged: string | undefined
  t.mock.method(files, 'store', async (request: Parameters<typeof original>[0]) => {
    assert.deepEqual(request.scope, { projectId: f.project.id, teamId: f.team.id, spaceId: f.style.spaceId })
    const result = await original(request)
    staged = result.attachment.id
    await f.provider.addFileVersion({ ...input, pageId, attachmentId: next.attachment.id,
      expectedLatestVersionId: f.draft.id })
    return result
  })
  const response = await f.reconcile({ action: 'keep_published' })
  assert.equal(response.statusCode, 409, response.body)
  assert.match(response.body, /AGENT_CORE_STALE/)
  assert.ok(staged)
  assert.deepEqual(remove.mock.calls[0]?.arguments[3], {
    projectId: f.project.id, teamId: f.team.id, spaceId: f.style.spaceId })
  assert.equal(await prisma.attachment.findUnique({ where: { id: staged } }), null)
  const page = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: pageId } })
  assert.equal(page.publishedVersionId, f.versionId)
  assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId } }), 3)
})

dbTest('a refused store closes the published stream before consumption', async t => {
  const f = await draftFixture(t)
  const source = f.core.documents.find(doc => doc.role === 'identity')!
  const staged = await f.files.store({ ...f.input, filename: 'AGENTS.md', mime: 'text/markdown', body: Readable.from(['x']) })
  const draft = await f.provider.addFileVersion({ ...f.input, pageId: source.pageId, attachmentId: staged.attachment.id })
  const opened = t.mock.method(f.files, 'openStream')
  t.mock.method(f.files, 'store', async () => { throw new Error('No capacity') })
  const result = await f.reconcile({ role: 'identity', action: 'keep_published', pageId: source.pageId,
    expectedPublishedVersionId: source.versionId, expectedLatestVersionId: draft!.id })
  assert.equal(result.statusCode, 500)
  assert.equal((await opened.mock.calls[0]!.result)?.stream.destroyed, true)
})

dbTest('HTTP reconciliation uses real agent access across team and organisation boundaries', async t => {
  const f = await draftFixture(t, true)
  const foreign = await emailReplyFixture(t)
  const project = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Other project' } })
  const team = await f.prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
  await f.prisma.teamMember.create({ data: { teamId: team.id, userId: f.owner.id } })
  const other = await prepareActorHumanAuthority(createUoaHumanAdmission(f.prisma), {
    ...f.actor, tenant: { organizationId: f.org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  assert.equal(other.decision.status, 'allowed')
  for (const actor of [foreign.actor, other.actorContext!]) {
    f.setActor(actor)
    for (const action of ['publish_draft', 'keep_published']) assert.equal((await f.reconcile({ action })).statusCode, 404)
  }
  f.setActor(f.actor)
  const allowed = await f.reconcile()
  assert.equal(allowed.statusCode, 204, allowed.body)
})
