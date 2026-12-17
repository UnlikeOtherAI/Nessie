import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { readCanonicalAgentCore } from '@nessie/knowledge'
import { draftFixture, waitForBlockedWriter } from './agent-core-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a member can publish a private agent’s reviewed draft under default policies', async t => {
  const f = await draftFixture(t, true)
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { visibility: 'private' } })
  assert.equal((await f.read()).json().data.core.canEdit, true)
  const result = await f.reconcile()
  assert.equal(result.statusCode, 204, result.body)
  assert.equal((await readCanonicalAgentCore(f.prisma, f.files, f.input))?.speakingStyle, 'Draft words')
})

for (const action of ['publish_draft', 'keep_published']) {
  dbTest(`About rejects a stale ${action} decision on the same draft id`, async t => {
    const f = await draftFixture(t, true)
    const file = await f.files.store({ ...f.input, filename: 'personality.md', mime: 'text/markdown',
      body: Readable.from(['Revised draft']) })
    const edited = await f.provider.addFileVersion({ ...f.input, pageId: f.pageId, attachmentId: file.attachment.id,
      expectedLatestVersionId: f.draft.id, expectedDraftRevision: 0 })
    assert.equal(edited?.id, f.draft.id)
    assert.equal(edited?.draftRevision, 1)
    const stale = await f.reconcile({ action, expectedDraftRevision: 0 })
    assert.equal(stale.statusCode, 409, stale.body)
    assert.match(stale.body, /AGENT_CORE_STALE/)
    const fresh = (await f.read()).json().data.core.files[0].draft
    assert.equal(fresh.draftRevision, 1)
    const decided = await f.reconcile({ action, expectedDraftRevision: fresh.draftRevision })
    assert.equal(decided.statusCode, 204, decided.body)
    assert.equal((await readCanonicalAgentCore(f.prisma, f.files, f.input))?.speakingStyle,
      action === 'publish_draft' ? 'Revised draft' : '')
  })
}

dbTest('unmapped and unknown pages are stale before private page or policy lookup', async t => {
  const f = await draftFixture(t)
  const scope = { organizationId: f.org.id, projectId: f.project.id, teamId: f.team.id,
    createdBy: f.other.id, visibility: 'private' as const }
  const space = await f.prisma.knowledgeSpace.create({ data: { ...scope, name: 'Other member', userId: f.other.id } })
  const page = await f.prisma.knowledgePage.create({ data: { ...scope, spaceId: space.id, title: 'Private' } })
  const pages = t.mock.method(f.provider, 'getPage')
  const spaces = t.mock.method(f.provider, 'getSpace')
  for (const pageId of [randomUUID(), page.id]) {
    const result = await f.reconcile({ pageId })
    assert.equal(result.statusCode, 409, result.body)
    assert.match(result.body, /AGENT_CORE_STALE/)
  }
  assert.equal(pages.mock.callCount(), 0)
  assert.equal(spaces.mock.callCount(), 0)
})

dbTest('a publication deny committed while About waits for the core lock wins', async t => {
  const f = await draftFixture(t)
  let result: ReturnType<typeof f.reconcile> | undefined
  try {
    await f.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${f.agent.id}), hashtext('agent_core_migration'))`
      result = f.reconcile()
      void result.then(() => undefined)
      await waitForBlockedWriter(tx)
      await tx.policyRule.create({ data: { organizationId: f.org.id, scope: 'agent', scopeId: f.agent.id,
        resourceType: 'knowledge_page', action: 'approve', effect: 'deny', createdBy: f.owner.id,
        bindings: { create: { actorType: 'user', actorId: f.owner.id } } } })
    })
  } finally { await result }
  assert.equal((await result)!.statusCode, 403)
  assert.equal((await f.read()).json().data.core.state, 'draft_pending')
})

dbTest('keep waits for exclusive ownership of the staged copy before binding it', async t => {
  const f = await draftFixture(t)
  const store = f.files.store.bind(f.files)
  const staged = Promise.withResolvers<string>()
  const locked = Promise.withResolvers<void>()
  t.mock.method(f.files, 'store', async (request: Parameters<typeof store>[0]) => {
    const result = await store(request)
    staged.resolve(result.attachment.id)
    await locked.promise
    return result
  })
  const keep = f.reconcile({ action: 'keep_published' }).then(response => {
    staged.reject(new Error('Keep finished before staging'))
    return response
  })
  try {
    const id = await staged.promise
    await f.prisma.$transaction(async tx => {
      // KEY SHARE permits the non-key binding UPDATE, but conflicts with the
      // ownership reader's FOR UPDATE. An ordinary update alone fails this test.
      await tx.$queryRaw`SELECT id FROM attachments WHERE id = ${id}::uuid FOR KEY SHARE`
      locked.resolve()
      await waitForBlockedWriter(tx)
    })
  } finally { locked.resolve(); await keep }
  assert.equal((await keep).statusCode, 204)
})

dbTest('About can keep blank v4 when only the storage object is gone', async t => {
  const f = await draftFixture(t)
  const where = { id: f.version.attachmentId! }
  const attachment = await f.prisma.attachment.findUniqueOrThrow({ where })
  await f.storage.delete(attachment.storageKey)
  const result = await f.read()
  assert.equal(result.statusCode, 200, result.body)
  const { core, coreDocuments } = result.json().data
  assert.equal(core.files[0].draft.versionId, f.draft.id)
  assert.equal(coreDocuments.find((d: { pageId: string }) => d.pageId === f.pageId).markdown, '')
  assert.ok(await f.prisma.attachment.findUnique({ where }))
  await assert.rejects(readCanonicalAgentCore(f.prisma, f.files, f.input), /Markdown attachment bytes not found/)
  assert.equal((await f.reconcile({ action: 'keep_published' })).statusCode, 204)
  assert.equal((await readCanonicalAgentCore(f.prisma, f.files, f.input))?.speakingStyle, '')
})

dbTest('private v9 gates About, real history, download and reconciliation of readable v11', async t => {
  const f = await draftFixture(t, true)
  const { prisma, pageId, org, owner } = f
  const room = await prisma.channel.create({ data: { organizationId: org.id, projectId: f.project.id,
    teamId: f.team.id, visibility: 'private', slug: randomUUID(), label: 'Sources' } })
  const membership = { channelId: room.id, userId: owner.id }
  await prisma.channelMember.create({ data: membership })
  await prisma.knowledgePageVersionDisclosureSource.create({ data: { versionId: f.draft.id,
    organizationId: org.id, sourceChannelId: room.id, sourceAuthorUserId: f.other.id } })
  assert.equal((await f.reconcile({ action: 'keep_published' })).statusCode, 204)
  const copy = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId, versionNumber: 10 } })
  const file = await f.files.store({ ...f.input, filename: 'personality.md', mime: 'text/markdown',
    body: Readable.from(['Readable v11']) })
  const draft = await f.provider.addFileVersion({ ...f.input, pageId, attachmentId: file.attachment.id,
    expectedLatestVersionId: copy.id })
  assert.ok(draft)
  assert.equal(draft.versionNumber, 11)
  const pair = { expectedPublishedVersionId: copy.id, expectedLatestVersionId: draft.id }
  const versions = `/api/v1/knowledge/pages/${pageId}/versions`
  const download = versions + '/' + draft.id + '/download'
  await prisma.channelMember.deleteMany({ where: membership })
  assert.equal(await prisma.knowledgePageVersionDisclosureSource.count({
    where: { versionId: { in: [copy.id, draft.id] } } }), 0)
  for (const url of [versions, download]) {
    const denied = await f.app.inject({ url })
    assert.equal(denied.statusCode, 403, denied.body)
    assert.match(denied.body, /VERSION_SOURCE_RESTRICTED/)
  }
  const core = (await f.read()).json().data.core
  assert.equal(core.canEdit, true)
  assert.equal(core.files[0].draft, null)
  for (const action of ['publish_draft', 'keep_published']) {
    assert.equal((await f.reconcile({ ...pair, action })).statusCode, 403)
  }
  await prisma.channelMember.create({ data: membership })
  assert.equal((await f.read()).json().data.core.files[0].draft.versionId, draft.id)
  assert.equal((await f.app.inject({ url: versions })).statusCode, 200)
  assert.equal((await f.app.inject({ url: download })).body, 'Readable v11')
  assert.equal((await f.reconcile(pair)).statusCode, 204)
})
