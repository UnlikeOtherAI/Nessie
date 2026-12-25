import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import {
  canReadKnowledgePageVersion, createNativeKnowledgeProvider, readableKnowledgePage,
  searchNativePagesHybrid, loadSpaceViewer,
  findTransferBasisRefusal,
} from '@nessie/knowledge'
import { resolveDisclosureViewer, resolveLiveEntitlements } from '@nessie/runtime'
import { resolveAgentConversation } from '@nessie/team-admin'
import { dispatchKbTool } from '../../src/run/kb-tool-dispatch.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'
import { prepareScheduledKnowledgeReview } from './knowledge-scheduled-review.js'
import { replyFromPublishedDecision } from './knowledge-published-pa-reply.js'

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
  let readerUser: { id: string } | undefined
  const runIds = [seeded.runId]
  try {
    readerUser = await prisma.user.create({ data: { email: `page-reader-${scope.organizationId}@example.com`,
      displayName: 'Published page reader' } })
    await prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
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
    const privateHome = await resolveAgentConversation(prisma, { agentId: scope.agentId,
      organizationId: scope.organizationId, teamId: scope.teamId, onBehalfOfUserId: scope.userId })
    assert(privateHome)
    const revocableSource = await prisma.channel.create({ data: { organizationId: scope.organizationId,
      projectId: scope.projectId, teamId: scope.teamId, label: 'Private source with revocable membership',
      slug: `revocable-source-${scope.organizationId}`, visibility: 'private',
      members: { create: { userId: scope.userId } },
    } })
    const revocableThread = await prisma.thread.create({ data: { channelId: revocableSource.id } })
    await prisma.message.create({ data: { threadId: revocableThread.id, role: 'user', userId: scope.userId,
      content: 'Original private source material.' } })
    const privateSource = await prisma.channel.findUniqueOrThrow({ where: { id: privateHome.channelId } })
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
    consumedSources.add({ scopeType: 'channel', scopeId: revocableSource.id })
    consumedSources.addPrivateConversationSource({ sourceAuthorUserId: scope.userId,
      sourceChannelId: revocableSource.id })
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
    const exportRefusal = await prisma.$transaction(tx => findTransferBasisRefusal(tx, {
      organizationId: scope.organizationId, pageIds: [page.id], targetSpace: space,
    }))
    assert.equal(exportRefusal?.reason, 'unknown_author', 'current source reading never invents missing release consent')

    const markdown = Buffer.from('# Published file\n\nA public file reference.\n')
    const attachment = await prisma.attachment.create({ data: {
      filename: 'source.md', mime: 'text/markdown', kind: 'file', storageKey: `fixture/${scope.organizationId}`,
      organizationId: scope.organizationId, uploaderId: scope.userId, sizeBytes: BigInt(markdown.byteLength),
    } })
    const fileProvider = createNativeKnowledgeProvider(prisma, {
      readMarkdownAttachment: async id => id === attachment.id ? Readable.from([markdown]) : null,
    })
    const duplicate = await fileProvider.createPage({ authorId: scope.agentId, authorType: 'agent',
      attachmentId: attachment.id, createdBy: scope.agentId, kind: 'file', title: 'Unpublished private duplicate.md',
      organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId, spaceId: space.id,
      basisScopes: [{ scopeType: 'channel', scopeId: privateSource.id }],
      disclosureSources: [{ sourceChannelId: privateSource.id, sourceAuthorUserId: null }],
    })
    const ownerPublishedSink = createConsumedSourceSink()
    const ownerPublished = { ...context, consumedSources: ownerPublishedSink }
    const publishedList = await invoke('kb_list', { spaceId: space.id, publishedOnly: true }, ownerPublished)
    assert(publishedList.includes(page.id))
    assert(!publishedList.includes(duplicate.id), 'unpublished Markdown duplicates are not discovered')
    assert(!publishedList.includes('Private changed title'))
    const publishedRead = await invoke('kb_page_read', { pageId: page.id, publishedOnly: true }, ownerPublished)
    assert(publishedRead.includes('Public baseline'))
    assert(!publishedRead.includes('private-label'))
    assert(!publishedRead.includes('Private changed title'))
    assert(!publishedRead.includes(amended.latestVersion.id))
    const search = await invoke('kb_search', { query: 'orbital', publishedOnly: true }, ownerPublished)
    assert(search.includes(page.id))
    assert(!search.includes('Private changed title'))
    assert.match(await invoke('kb_search', { query: 'comet', publishedOnly: true }, ownerPublished), /No knowledge/)
    assert.equal(ownerPublishedSink.privateConversationSources().length, 0)
    assert(!ownerPublishedSink.admittedVersions!().some(source => source.id === amended.latestVersion?.id))

    const publicAttachment = await prisma.attachment.create({ data: {
      filename: 'public-reference.md', mime: 'text/markdown', kind: 'file',
      storageKey: `fixture/public/${scope.organizationId}`, organizationId: scope.organizationId,
      uploaderId: scope.userId, sizeBytes: BigInt(markdown.byteLength),
    } })
    const publicFileProvider = createNativeKnowledgeProvider(prisma, {
      readMarkdownAttachment: async id => id === publicAttachment.id ? Readable.from([markdown]) : null,
    })
    const publicFile = await publicFileProvider.createPage({
      authorId: scope.userId, authorType: 'user', attachmentId: publicAttachment.id, createdBy: scope.userId,
      kind: 'file', title: 'Public reference.md', organizationId: scope.organizationId,
      projectId: scope.projectId, teamId: scope.teamId, spaceId: space.id,
    })
    const publishedFile = await publicFileProvider.publishPage({
      actorUserId: scope.userId, organizationId: scope.organizationId, pageId: publicFile.id,
    })
    assert(publishedFile?.publishedVersionId)
    const fileList = await invoke('kb_list', { spaceId: space.id, publishedOnly: true }, ownerPublished)
    assert(fileList.includes(publicFile.id))
    assert(fileList.includes('kind=file, status=published'))
    assert(fileList.includes(publishedFile.publishedVersionId))

    const viewer = await loadSpaceViewer(prisma, scope.organizationId,
      { actorType: 'user', actorId: readerUser.id }, { teamId: scope.teamId,
        liveEntitlements: await resolveLiveEntitlements(prisma, {
          organizationId: scope.organizationId, userId: readerUser.id,
        }) })
    const publicSearch = { organizationId: scope.organizationId, viewer, disclosureViewer: reader, spaceId: space.id }
    const keyword = await provider.searchPages({ ...publicSearch, query: 'orbital' })
    assert.equal(keyword.data[0]?.page.id, page.id, JSON.stringify({ keyword, viewer: {
      ...viewer, projectIds: [...viewer.projectIds], visibleAgentIds: [...viewer.visibleAgentIds],
      team: viewer.team ? { ...viewer.team, projectIds: [...viewer.team.projectIds] } : null,
    }, reader, published: amended.publishedVersion }))
    assert.equal(keyword.data[0]?.page.publishedReadOnly, true)
    assert.equal((await provider.searchPages({ ...publicSearch, query: 'private-label' })).data.length, 0)
    assert.equal((await provider.searchPages({ ...publicSearch, query: 'comet' })).data.length, 0)
    const hybrid = await searchNativePagesHybrid(prisma, { ...publicSearch, query: 'orbital', queryEmbedding: null })
    assert.equal(hybrid.data[0]?.page.id, page.id)
    assert.equal(hybrid.data[0]?.page.publishedReadOnly, true)
    assert(!JSON.stringify(hybrid).includes('Secret comet'))
    assert.equal((await searchNativePagesHybrid(prisma, { ...publicSearch,
      query: 'comet', queryEmbedding: null })).data.length, 0)
    await prisma.projectMember.delete({ where: {
      projectId_userId: { projectId: scope.projectId, userId: readerUser.id },
    } })
    const unentitled = await loadSpaceViewer(prisma, scope.organizationId,
      { actorType: 'user', actorId: readerUser.id }, { teamId: scope.teamId,
        liveEntitlements: await resolveLiveEntitlements(prisma, {
          organizationId: scope.organizationId, userId: readerUser.id,
        }) })
    assert.equal((await provider.searchPages({ ...publicSearch, viewer: unentitled, query: 'orbital' })).data.length, 0,
      'selected-team membership alone does not grant this private project document home')
    await prisma.projectMember.create({ data: { projectId: scope.projectId, userId: readerUser.id } })
    const scheduled = await prepareScheduledKnowledgeReview(pipeline, scope, seeded, privateSource.id)
    runIds.push(scheduled.runId)
    const publicSink = scheduled.context.consumedSources
    const scheduledList = await scheduled.invoke('kb_list', { spaceId: space.id })
    assert(!scheduledList.includes(duplicate.id), 'actual owner-captured email discovery excludes unpublished duplicates')
    assert(!scheduledList.includes('Private changed title'))
    assert.match(await scheduled.invoke('kb_page_read', { pageId: page.id, publishedOnly: false }), /Public baseline/)
    const scheduledSearch = await scheduled.invoke('kb_search', { query: 'orbital', publishedOnly: false })
    assert(scheduledSearch.includes(page.id))
    assert(!scheduledSearch.includes('Private changed title'))
    const privateRead = await scheduled.invoke('kb_page_read', {
      pageId: page.id, versionId: amended.latestVersion.id, publishedOnly: false,
    })
    assert(!privateRead.includes('Secret comet'), 'captured ownership and an explicit false never admit a pending draft')
    const unbased = await scheduled.execute('kb_draft_write', { pageId: page.id, body: '<p>Unsafe successor</p>' })
    assert.equal(unbased.success, false, 'a captured owner cannot implicitly consume a private latest draft')
    const metadataEdit = await scheduled.execute('kb_draft_write', { pageId: page.id,
      baseVersionId: published.publishedVersionId, body: '<p>Public revision</p>', title: 'Overwrite metadata' })
    assert.equal(metadataEdit.success, false)
    const blocked = await scheduled.execute('kb_draft_write', { pageId: page.id,
      baseVersionId: published.publishedVersionId,
      body: '<h1>Project decisions</h1><p>Public baseline: orbital launch moved to Friday.</p>' })
    assert.equal(blocked.success, false)
    assert.match(blocked.output, /Ask a document editor to resolve the current draft in Documents/)
    assert.doesNotMatch(blocked.output, /Secret comet|Private changed title/)
    const stillPending = (await provider.getPage(scope.organizationId, page.id))!
    assert.equal(stillPending.latestVersion?.id, amended.latestVersion.id)
    assert.equal(stillPending.latestVersion?.body, amended.latestVersion.body)
    assert.equal(stillPending.publishedVersionId, published.publishedVersionId)
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId: page.id } }), 2)
    const fullMetadataSink = createConsumedSourceSink()
    const fullRead = await invoke('kb_page_read', { pageId: page.id }, { ...context, consumedSources: fullMetadataSink })
    assert(fullRead.includes('Private changed title'))
    assert(fullMetadataSink.privateConversationSources().some(source => source.sourceChannelId === privateSource.id))
    assert.equal(publicSink.privateConversationSources().length, 0)
    assert(!publicSink.admittedVersions!().some(source => source.id === amended.latestVersion?.id),
      'the hidden pending version never entered the scheduled run')

    const clean = await provider.createPage({ organizationId: scope.organizationId, spaceId: space.id,
      title: 'Public launch decisions', body: '<p>Public baseline: orbital launch on Thursday.</p>',
      authorId: scope.userId, authorType: 'user', createdBy: scope.userId })
    const cleanBase = clean.latestVersion!.id
    const unpublished = await dispatchKbTool('kb_page_read', { pageId: clean.id, publishedOnly: true },
      { ...context, consumedSources: createConsumedSourceSink() }, 'kb_page_read')
    assert.match(unpublished!.output, /never been published\. Read it without publishedOnly/)
    await provider.publishPage({ actorUserId: scope.userId, organizationId: scope.organizationId,
      pageId: clean.id, expectedVersionId: cleanBase })
    await scheduled.invoke('kb_draft_write', { pageId: clean.id, baseVersionId: cleanBase,
      body: '<h1>Project decisions</h1><p>Public baseline: orbital launch moved to Friday.</p>' })
    const amendedClean = (await provider.getPage(scope.organizationId, clean.id))!
    assert.equal(amendedClean.latestVersion?.versionNumber, 2)
    assert.equal(amendedClean.publishedVersionId, cleanBase)
    assert.deepEqual(amendedClean.latestVersion?.disclosureSources, [])
    const scheduledReview = await scheduled.invoke('kb_publish_request', { pageId: clean.id, publishedOnly: false })
    assert.match(scheduledReview, /ready for human review/)
    assert(!scheduledReview.includes('Private changed title'))
    await provider.publishPage({ actorUserId: scope.userId, organizationId: scope.organizationId,
      pageId: clean.id, expectedVersionId: amendedClean.latestVersion!.id })
    const finalPage = (await provider.getPage(scope.organizationId, clean.id))!
    const publishedReader = await resolveDisclosureViewer(prisma, scope.organizationId, readerUser.id,
      { teamId: scope.teamId })
    assert.equal((await readableKnowledgePage(provider, finalPage, publishedReader))?.latestVersion?.id,
      amendedClean.latestVersion!.id)
    runIds.push(await replyFromPublishedDecision(pipeline, scope, seeded, clean.id, amendedClean.latestVersion!.id))
    await assert.rejects(provider.updatePage(clean.id, { organizationId: scope.organizationId,
      authorId: scope.agentId, authorType: 'agent', baseVersionId: cleanBase,
      body: '<p>Stale base</p>' }), /Published version changed/)
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId: clean.id } }), 2)
    assert.equal((await readableKnowledgePage(provider, amended, { kind: 'denied' })), null)
    await prisma.channelMember.delete({ where: {
      channelId_userId: { channelId: revocableSource.id, userId: scope.userId },
    } })
    const revoked = await resolveDisclosureViewer(prisma, scope.organizationId, scope.userId, { teamId: scope.teamId })
    assert.equal((await readableKnowledgePage(provider, amended, revoked))?.latestVersion?.id,
      published.publishedVersionId,
      'revoking source authority withholds the draft without hiding the published baseline')
    await prisma.channelMember.create({ data: { channelId: revocableSource.id, userId: scope.userId } })
    await prisma.agentBinding.create({ data: { channelId: revocableSource.id, agentId: scope.agentId } })
    await prisma.channel.update({ where: { id: revocableSource.id }, data: { deletedAt: new Date() } })
    const deletedSource = await resolveDisclosureViewer(prisma, scope.organizationId, scope.userId,
      { teamId: scope.teamId })
    const deletedAgentSource = await resolveDisclosureViewer(prisma, scope.organizationId, null,
      { agentId: scope.agentId, teamId: scope.teamId })
    for (const audience of [deletedSource, deletedAgentSource]) {
      assert(audience.kind === 'user' || audience.kind === 'agent')
      assert(!audience.scopes.some(source => source.scopeType === 'channel' && source.scopeId === revocableSource.id))
      assert.equal(canReadKnowledgePageVersion(amended.latestVersion, audience), false)
    }
    assert.equal((await readableKnowledgePage(provider, amended, deletedSource))?.latestVersion?.id,
      published.publishedVersionId, 'a retained deleted-room membership cannot admit hidden draft metadata')
  } finally {
    try {
      await prisma.queueJob.deleteMany({ where: { payload: {
        path: ['actorContext', 'tenant', 'organizationId'], equals: scope.organizationId,
      } } })
      await cleanupScope(prisma, pipeline.pool, scope, runIds)
    }
    finally {
      if (readerUser) await prisma.user.delete({ where: { id: readerUser.id } })
      await pipeline.stop()
    }
  }
})
