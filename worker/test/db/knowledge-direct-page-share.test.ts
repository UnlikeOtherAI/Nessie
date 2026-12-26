import assert from 'node:assert/strict'
import { createNativeKnowledgeProvider, ensureMyDocsSpace, removePageShare, upsertPageShare } from '@nessie/knowledge'
import { viewerSatisfiesBasis } from '@nessie/runtime'
import { authorizeContextSources, currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { authorizeExactSpacePublication } from '../../src/run/execute/exact-space-publication.js'
import { blocksExactSpaceEgress } from '../../src/run/execute/private-conversation-write-gate.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runKbListTool, runKbPageReadTool } from '../../src/run/pa-tools/knowledge.js'
import { ACCESS_DENIED_MESSAGE } from '../../src/run/pa-tools/knowledge-page-gate.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { seedRun, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'

process.env['NESSIE_MODEL_PROVIDER'] ??= 'openai'
process.env['NESSIE_MODEL_API_KEY'] ??= 'unavailable-knowledge-share-fixture'
process.env['OPENAI_API_KEY'] ??= 'unavailable-knowledge-share-fixture'
process.env['NESSIE_MODEL_BASE_URL'] ??= 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('direct page receipt is specific to the grant, reader, version and placement', async t => {
  const { prisma, scope, authorId, fire, queuedPayload } = await setupTriggerResources(t)
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const { payload, runId } = await seedRun(prisma, scope, 'Read this shared document.', 'member')
  const { organizationId, teamId, projectId, userId, agentId } = scope
  const { spaceId } = await ensureMyDocsSpace(prisma, { organizationId, teamId, projectId, userId: authorId })
  const documents = createNativeKnowledgeProvider(prisma)
  const create = (title: string, restricted = false) => documents.createPage({ organizationId, projectId, spaceId,
    authorId, authorType: 'user', createdBy: authorId, title, body: '<p>Page comparison sample</p>',
    ...(restricted ? { basisScopes: [{ scopeType: 'user', scopeId: authorId }] } : {}) })
  const original = await prisma.attachment.create({ data: { organizationId, uploaderId: authorId,
    filename: 'source.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sizeBytes: 128n, kind: 'file', storageKey: 'fixture/' + runId } })
  const page = await documents.createPage({ organizationId, projectId, spaceId, authorId,
    authorType: 'user', createdBy: authorId, title: 'Imported sample', body: '<p>Page comparison sample</p>',
    attachmentId: original.id })
  const sibling = await create('Sibling')
  const restricted = await create('Restricted version', true)
  const grant = (pageId: string) => upsertPageShare(prisma, { organizationId, pageId, spaceId,
    granteeUserId: userId, grantedByUserId: authorId, access: 'view' })
  const { share } = await grant(page.id)
  await grant(restricted.id)
  const room = await prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
  const channel = { ...room, owningTeamId: teamId }
  const consumedSources = createConsumedSourceSink()
  const tool = { actorContext: payload.actorContext, agentId, agentKind: 'shared', channel, consumedSources,
    prisma, run: { id: runId } } as unknown as BuiltinToolRuntimeContext
  const context = { agent: { id: agentId }, channel, consumedSources, run: tool.run } as unknown as RunContext
  const read = async (id: string) => (await runKbPageReadTool(tool, { pageId: id })).outputPreview
  assert.equal(await read(sibling.id), ACCESS_DENIED_MESSAGE)
  assert.equal(await read(restricted.id), ACCESS_DENIED_MESSAGE)
  assert.match((await runKbListTool(tool, { spaceId })).outputPreview, /do not have access/)
  assert.deepEqual(consumedSources.list(), [])
  assert.match(await read(page.id), /Page comparison sample/)
  await assert.rejects(runKbPageReadTool(tool, { pageId: page.id, action: 'search', query: 'sample' }),
    /Section controls apply to uploaded files/)
  assert.equal(await prisma.documentExtraction.count({ where: { attachmentId: original.id } }), 0)
  const receipt = currentContextSourceReceipt(context)
  const direct = { scopeType: 'knowledge_page_share', scopeId: share.id }
  assert.deepEqual(receipt.basis, [direct])
  assert.deepEqual(receipt.versions.map(v => [v.id, v.knowledgeSpaceId, v.knowledgePageShare]),
    [[page.latestVersion!.id, spaceId, { id: share.id, teamId }]])
  const recheck = () => authorizeContextSources(pipeline.deps, payload, context, [receipt])
  const atCommit = () => prisma.$transaction(tx => authorizeExactSpacePublication(tx, receipt,
    { organizationId, teamId, userId, organizationRole: 'member' }))
  await recheck()
  await atCommit()
  const edited = await documents.updatePage(page.id, { organizationId, authorId, authorType: 'user',
    body: '<p>Page comparison sample, second pass</p>', expectedRevision: page.revision })
  assert.equal(edited?.latestVersion?.draftRevision, 1)
  await recheck()
  await atCommit()
  assert.equal(blocksExactSpaceEgress({ context, isExternal: true, toolName: 'web_fetch' }), true)
  assert.equal(viewerSatisfiesBasis([direct], { kind: 'user', userId, scopes: [] },
    new Set(['knowledge_page_share:' + share.id])), false)
  const machineThread = await prisma.thread.create({ data: { channelId: channel.id } })
  const delivery = await fire(machineThread.id, 'webhook', 'team')
  const machineRun = await prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.id } })
  const machine = await queuedPayload(machineRun.id)
  assert.equal(machine.actorContext.actor.actorType, 'agent')
  assert.equal((await runKbPageReadTool({ ...tool, actorContext: machine.actorContext,
    run: { ...tool.run, id: machine.runId, threadId: machine.threadId } }, { pageId: page.id })).outputPreview,
  ACCESS_DENIED_MESSAGE)
  await removePageShare(prisma, { organizationId, pageId: page.id, granteeUserId: userId, actorUserId: authorId })
  assert.equal(await read(page.id), ACCESS_DENIED_MESSAGE)
  await assert.rejects(recheck(), /document version was revoked/)
  await assert.rejects(atCommit(), /document share was revoked/)
  await grant(page.id)
  await assert.rejects(recheck(), /document version was revoked/)
  await assert.rejects(atCommit(), /document share was revoked/)
})
