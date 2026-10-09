import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import { hashJsonValue } from '@deep/agent'
import { createNativeKnowledgeProvider, ensureAgentDocsSpace } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'

import { authorizeContextSources, currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { runKbListTool, runKbPageReadTool } from '../../src/run/pa-tools/knowledge.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-document-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-document-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('an admitted Markdown report retains its canonical source hash through provider revalidation', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'markdown-authority')
  const seeded = await seedRun(pipeline.prisma, scope, 'Correct the report I saved.')
  try {
    const home = await ensureAgentDocsSpace(pipeline.prisma, {
      agentId: scope.agentId, agentName: 'Report author', organizationId: scope.organizationId,
      projectId: scope.projectId,
    })
    const markdown = '# Saved report\n\nThe verified supplier is Willow.\n'
    const bytes = Buffer.from(markdown, 'utf8')
    const attachment = await pipeline.prisma.attachment.create({ data: {
      filename: 'saved-report.md', kind: 'file', mime: 'text/markdown', organizationId: scope.organizationId,
      sizeBytes: BigInt(bytes.byteLength), storageKey: `fixture/${randomUUID()}`, uploaderId: scope.userId,
    } })
    const openStream = async (id: string, organizationId: string) => id === attachment.id
      && organizationId === scope.organizationId
      ? { attachment, stream: Readable.from([bytes]) }
      : null
    const provider = createNativeKnowledgeProvider(pipeline.prisma, {
      readMarkdownAttachment: async (id, organizationId) =>
        (await openStream(id, organizationId))?.stream ?? null,
    })
    const page = await provider.createPage({
      attachmentId: attachment.id, authorId: scope.agentId, authorType: 'agent',
      createdBy: scope.agentId, kind: 'file', organizationId: scope.organizationId,
      projectId: scope.projectId, spaceId: home.spaceId, title: 'saved-report.md',
    })
    await provider.publishPage({ actorUserId: scope.userId, organizationId: scope.organizationId, pageId: page.id })
    const version = await pipeline.prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: page.id } })
    assert(version.sourceContentHash)
    assert.notEqual(version.sourceContentHash, hashJsonValue(version.body),
      'Markdown source bytes and the derived HTML body have different fingerprints')

    const consumedSources = createConsumedSourceSink()
    const channel = await pipeline.prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
    const context = { agent: { id: scope.agentId }, channel, consumedSources,
      run: { id: seeded.runId } } as unknown as RunContext
    const toolContext = {
      actorContext: seeded.payload.actorContext, agentId: scope.agentId, agentKind: 'shared',
      channel, consumedSources, prisma: pipeline.prisma, run: { id: seeded.runId },
    } as unknown as BuiltinToolRuntimeContext
    const result = await runKbPageReadTool(toolContext, { pageId: page.id }, {
      files: { openStream } as unknown as FileService,
    })
    assert.match(result.outputPreview, /The verified supplier is Willow/)
    const receipt = currentContextSourceReceipt(context)
    assert.deepEqual(receipt.versions.filter((source) => source.kind === 'knowledge_version'), [{
      hash: version.sourceContentHash, id: version.id, kind: 'knowledge_version',
      version: String(version.versionNumber),
    }])
    const authorize = () => authorizeContextSources(
      pipeline.deps as ExecutionDependencies, seeded.payload, context, [receipt],
    )
    await authorize()

    await pipeline.prisma.knowledgePageVersion.update({ where: { id: version.id },
      data: { sourceContentHash: '0'.repeat(64) } })
    await assert.rejects(authorize(), /document version was revoked/)
    await pipeline.prisma.knowledgePageVersion.update({ where: { id: version.id },
      data: { sourceContentHash: version.sourceContentHash } })
    await pipeline.prisma.knowledgePage.update({ where: { id: page.id }, data: { deletedAt: new Date() } })
    await assert.rejects(authorize(), /document version was revoked/)
    await pipeline.prisma.knowledgePage.update({ where: { id: page.id }, data: { deletedAt: null } })

    const siblingProject = await pipeline.prisma.project.create({ data: {
      organizationId: scope.organizationId, name: `Sibling ${randomUUID()}`,
    } })
    const siblingTeam = await pipeline.prisma.team.create({ data: {
      name: `Sibling ${randomUUID()}`, projectId: siblingProject.id,
    } })
    const siblingContext = { ...context, channel: { ...channel, owningTeamId: siblingTeam.id,
      teamId: siblingTeam.id } } as RunContext
    await assert.rejects(authorizeContextSources(
      pipeline.deps, seeded.payload, siblingContext, [receipt],
    ), /revoked|authority/)
    await authorize()
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
})

runDatabaseTest('listing legacy drafts retains their real body hashes without showing their bodies', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'legacy-list-authority')
  const seeded = await seedRun(pipeline.prisma, scope, 'Find our handover checklist.')
  try {
    const home = await ensureAgentDocsSpace(pipeline.prisma, {
      agentId: scope.agentId, agentName: 'Hotel assistant', organizationId: scope.organizationId,
      projectId: scope.projectId,
    })
    const provider = createNativeKnowledgeProvider(pipeline.prisma)
    const body = '<p>Check arrivals and room readiness.</p>'
    const page = await provider.createPage({
      authorId: scope.agentId, authorType: 'agent', body, createdBy: scope.agentId,
      organizationId: scope.organizationId, projectId: scope.projectId,
      spaceId: home.spaceId, title: 'Duty manager handover',
    })
    const version = await pipeline.prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: page.id } })
    assert.equal(version.sourceContentHash, null)
    const tree = await provider.listPages({ organizationId: scope.organizationId, spaceId: home.spaceId })
    const listed = tree.find(item => item.id === page.id)
    assert(listed?.latestVersion)
    assert.equal(listed.latestVersion.body, null)
    assert.equal(listed.latestVersion.bodyIntegrityHash, hashJsonValue(body))

    const consumedSources = createConsumedSourceSink()
    const channel = await pipeline.prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
    const context = { agent: { id: scope.agentId }, channel, consumedSources,
      run: { id: seeded.runId } } as unknown as RunContext
    const toolContext = {
      actorContext: seeded.payload.actorContext, agentId: scope.agentId, agentKind: 'shared',
      channel, consumedSources, prisma: pipeline.prisma, run: { id: seeded.runId },
    } as unknown as BuiltinToolRuntimeContext
    const result = await runKbListTool(toolContext, { spaceId: home.spaceId })
    assert.match(result.outputPreview, /Duty manager handover/)
    assert.doesNotMatch(result.outputPreview, /Check arrivals/)
    const receipt = currentContextSourceReceipt(context)
    assert(receipt.versions.some(source => source.id === version.id && source.hash === hashJsonValue(body)))
    const authorize = () => authorizeContextSources(
      pipeline.deps as ExecutionDependencies, seeded.payload, context, [receipt],
    )
    await authorize()
    await pipeline.prisma.knowledgePageVersion.update({ where: { id: version.id },
      data: { body: '<p>Changed after listing.</p>' } })
    await assert.rejects(authorize(), /document version was revoked/)
    await pipeline.prisma.knowledgePageVersion.update({ where: { id: version.id }, data: { body } })
    await pipeline.prisma.knowledgePage.update({ where: { id: page.id }, data: { deletedAt: new Date() } })
    await assert.rejects(authorize(), /document version was revoked/)
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
})
