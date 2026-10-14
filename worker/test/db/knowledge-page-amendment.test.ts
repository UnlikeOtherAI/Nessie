import assert from 'node:assert/strict'
import {
  canReadKnowledgePageVersion, createNativeKnowledgeProvider, readableKnowledgePage,
  searchNativePagesHybrid, loadSpaceViewer,
} from '@nessie/knowledge'
import { resolveDisclosureViewer } from '@nessie/runtime'
import { dispatchKbTool } from '../../src/run/kb-tool-dispatch.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-document-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-document-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('actual KB dispatch amends the same published page and preserves source-safe reading and review', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'same-page-amendment')
  const seeded = await seedRun(prisma, scope, 'Doplň rozhodnutí do našeho existujícího dokumentu, prosím.')
  const readerUser = await prisma.user.create({ data: { email: `page-reader-${scope.organizationId}@example.com` } })
  try {
    const provider = createNativeKnowledgeProvider(prisma)
    const space = await provider.createSpace({
      createdBy: scope.userId, name: 'Project decisions', organizationId: scope.organizationId,
      projectId: scope.projectId, teamId: scope.teamId, visibility: 'project',
    })
    const page = await provider.createPage({
      authorId: scope.userId, authorType: 'user', body: '<h1>Project decisions</h1><p>Public baseline: orbital launch.</p>',
      createdBy: scope.userId, organizationId: scope.organizationId, projectId: scope.projectId,
      spaceId: space.id, teamId: scope.teamId, title: 'Project decisions',
    })
    const published = await provider.publishPage({
      actorUserId: scope.userId, organizationId: scope.organizationId, pageId: page.id,
    })
    assert(published?.publishedVersionId)
    const privateSource = await prisma.channel.create({ data: {
      label: 'Private author room', organizationId: scope.organizationId, projectId: scope.projectId,
      teamId: scope.teamId, visibility: 'private', members: { create: { userId: scope.userId } },
    } })
    const channel = { ...await prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } }),
      owningTeamId: scope.teamId }
    const consumedSources = createConsumedSourceSink()
    const context = { actorContext: seeded.payload.actorContext, agentId: scope.agentId, agentKind: 'shared',
      channel, consumedSources, prisma, realtimeTransport: pipeline.deps.realtimeTransport,
      run: { id: seeded.runId, threadId: seeded.threadId, originatingUserId: scope.userId },
    } as unknown as BuiltinToolRuntimeContext
    const invoke = async (name: string, args: Record<string, unknown>, toolContext = context) => {
      const dispatched = dispatchKbTool(name, args, toolContext, name)
      assert(dispatched, `${name} is registered`)
      const result = await dispatched
      assert.equal(result.success, true, result.output)
      return result.output
    }
    assert.match(await invoke('kb_list', { spaceId: space.id }), /kind=document, status=published/)
    assert.match(await invoke('kb_page_read', { pageId: page.id }), /orbital launch/)
    consumedSources.add({ scopeType: 'channel', scopeId: privateSource.id })
    consumedSources.addPrivateConversationSource({ sourceAuthorUserId: null, sourceChannelId: privateSource.id })
    await invoke('kb_draft_write', { pageId: page.id,
      body: '<h1>Private draft heading</h1><p>Secret comet budget. Launch postponed.</p>',
      title: 'Private changed title', summary: 'Private summary', labels: ['private-label'],
    })
    const amended = await provider.getPage(scope.organizationId, page.id)
    assert(amended?.latestVersion)
    assert.equal(amended.id, page.id)
    assert.equal(amended.status, 'draft')
    assert.equal(amended.publishedVersionId, published.publishedVersionId)
    assert.equal(await prisma.knowledgePage.count({ where: { spaceId: space.id } }), 1)
    assert.equal(amended.latestVersion.authorId, scope.agentId)
    assert.equal(amended.latestVersion.authorType, 'agent')
    assert(amended.latestVersion.disclosureSources.some(source => source.sourceAuthorUserId === null))
    const review = await invoke('kb_publish_request', { pageId: page.id })
    assert.match(review, /ready for human review/)
    assert(review.includes(`pageId=${page.id}`))
    assert.equal(await prisma.approvalRequest.count({ where: { runId: seeded.runId } }), 0,
      'private title and reason never enter the broader approval records')

    await prisma.organizationMember.create({ data: {
      organizationId: scope.organizationId, userId: readerUser.id, role: 'member',
    } })
    await prisma.teamMember.create({ data: { teamId: scope.teamId, userId: readerUser.id } })
    await prisma.projectMember.create({ data: { projectId: scope.projectId, userId: readerUser.id } })
    const owner = await resolveDisclosureViewer(prisma, scope.organizationId, scope.userId, { teamId: scope.teamId })
    const reader = await resolveDisclosureViewer(prisma, scope.organizationId, readerUser.id, { teamId: scope.teamId })
    assert.equal((await readableKnowledgePage(provider, amended, owner))?.publishedReadOnly, undefined)
    const projected = await readableKnowledgePage(provider, amended, reader)
    assert(projected?.publishedReadOnly)
    assert.equal(projected.latestVersion?.id, published.publishedVersionId)
    assert.equal(projected.title, 'Project decisions')
    assert.equal(projected.summary, null)
    assert.equal(projected.metadata, null)
    assert.deepEqual(projected.labels, [])
    assert(!JSON.stringify(projected).includes('Private changed title'))
    assert(!JSON.stringify(projected).includes('Secret comet'))
    assert.equal(canReadKnowledgePageVersion(amended.latestVersion, reader), false)
    assert.equal(canReadKnowledgePageVersion(amended.latestVersion, owner), true)

    const viewer = await loadSpaceViewer(prisma, scope.organizationId,
      { actorType: 'user', actorId: readerUser.id }, { teamId: scope.teamId })
    const publicSearch = { organizationId: scope.organizationId, viewer, disclosureViewer: reader, spaceId: space.id }
    const keyword = await provider.searchPages({ ...publicSearch, query: 'orbital' })
    assert.equal(keyword.data[0]?.page.id, page.id)
    assert.equal(keyword.data[0]?.page.publishedReadOnly, true)
    assert.equal((await provider.searchPages({ ...publicSearch, query: 'private-label' })).data.length, 0)
    assert.equal((await provider.searchPages({ ...publicSearch, query: 'comet' })).data.length, 0)
    const hybrid = await searchNativePagesHybrid(prisma, { ...publicSearch, query: 'orbital', queryEmbedding: null })
    assert.equal(hybrid.data[0]?.page.id, page.id)
    assert.equal(hybrid.data[0]?.page.publishedReadOnly, true)
    assert(!JSON.stringify(hybrid).includes('Secret comet'))
    assert.equal((await searchNativePagesHybrid(prisma, { ...publicSearch,
      query: 'comet', queryEmbedding: null })).data.length, 0)
    const publicSink = createConsumedSourceSink()
    const publicContext = { ...context, consumedSources: publicSink, actorContext: {
      ...seeded.payload.actorContext, actor: { actorType: 'user' as const, actorId: readerUser.id, roles: ['member'] },
      actionContext: { ...seeded.payload.actorContext.actionContext, effectiveUserId: readerUser.id },
    } }
    assert.match(await invoke('kb_page_read', { pageId: page.id }, publicContext), /Public baseline/)
    const unbased = await dispatchKbTool('kb_draft_write', { pageId: page.id, body: '<p>Unsafe successor</p>' },
      publicContext, 'unbased')!
    assert.equal(unbased.success, false, 'an unread private latest draft cannot be used implicitly')
    const metadataEdit = await dispatchKbTool('kb_draft_write', { pageId: page.id,
      baseVersionId: published.publishedVersionId, body: '<p>Public revision</p>', title: 'Overwrite metadata' },
    publicContext, 'metadata')!
    assert.equal(metadataEdit.success, false)
    await invoke('kb_draft_write', { pageId: page.id, baseVersionId: published.publishedVersionId,
      body: '<h1>Project decisions</h1><p>Public baseline: orbital launch moved to Friday.</p>' }, publicContext)
    const branched = await provider.getPage(scope.organizationId, page.id)
    assert(branched?.latestVersion)
    assert.equal(branched.latestVersion.versionNumber, 3)
    assert.equal(branched.publishedVersionId, published.publishedVersionId)
    assert.deepEqual(branched.latestVersion.disclosureSources, [])
    assert.equal(publicSink.privateConversationSources().length, 0)
    assert(!publicSink.admittedVersions!().some(source => source.id === amended.latestVersion?.id),
      'the hidden pending version never entered this amendment context')
    assert.match(await invoke('kb_publish_request', { pageId: page.id }, publicContext), /ready for human review/)
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId: page.id } }), 3)
    const history = await provider.listVersions(scope.organizationId, page.id)
    assert.deepEqual(history.find(version => version.id === amended.latestVersion?.id)?.disclosureSources,
      amended.latestVersion.disclosureSources, 'the original private draft and unknown-source marker remain intact')
    await assert.rejects(provider.publishPage({ actorUserId: scope.userId,
      organizationId: scope.organizationId, pageId: page.id, expectedVersionId: amended.latestVersion.id }),
    /draft changed since you reviewed/)
    assert.equal((await provider.getPage(scope.organizationId, page.id))?.publishedVersionId,
      published.publishedVersionId)
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId: page.id } }), 3)
    await provider.publishPage({ actorUserId: scope.userId, organizationId: scope.organizationId,
      pageId: page.id, expectedVersionId: branched.latestVersion.id })
    const finalPage = await provider.getPage(scope.organizationId, page.id)
    assert(finalPage)
    assert.equal((await readableKnowledgePage(provider, finalPage, reader))?.latestVersion?.id,
      branched.latestVersion.id)
    await assert.rejects(provider.updatePage(page.id, { organizationId: scope.organizationId,
      authorId: scope.agentId, authorType: 'agent', baseVersionId: published.publishedVersionId,
      body: '<p>Stale base</p>' }), /Published version changed/)
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId: page.id } }), 3)
    assert.equal((await readableKnowledgePage(provider, amended, { kind: 'denied' })), null)
    await prisma.channelMember.delete({ where: {
      channelId_userId: { channelId: privateSource.id, userId: scope.userId },
    } })
    const revoked = await resolveDisclosureViewer(prisma, scope.organizationId, scope.userId, { teamId: scope.teamId })
    assert.equal((await readableKnowledgePage(provider, amended, revoked))?.latestVersion?.id,
      published.publishedVersionId,
      'revoking source authority withholds the draft without hiding the published baseline')
  } finally {
    try { await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await prisma.user.delete({ where: { id: readerUser.id } }); await pipeline.stop() }
  }
})
