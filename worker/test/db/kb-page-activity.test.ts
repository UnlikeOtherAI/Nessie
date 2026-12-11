import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createNativeKnowledgeProvider, ensureAgentDocsSpace, recordKnowledgeChange } from '@nessie/knowledge'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { Prisma } from '@prisma/client'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runKbPageActivityTool } from '../../src/run/pa-tools/knowledge-activity.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-document-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-document-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

/**
 * `kb_page_activity` for an agent (docs/standards/history-reads.md): the page
 * the browser's Activity group reads, with the run's consumed-source sink fed
 * for what it returns. The sink is what stops an agent reading a document's
 * history in one room and repeating it in another, so each case is also about
 * what was stamped and what was not.
 */
runDatabaseTest('kb_page_activity admits the page, leaves out an unreadable version before the limit, and stamps only what it read', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'page-activity')
  const seeded = await seedRun(pipeline.prisma, scope, 'What changed on the pricing page?')
  try {
    const home = await ensureAgentDocsSpace(pipeline.prisma, {
      agentId: scope.agentId, agentName: 'Pricing author', organizationId: scope.organizationId,
      projectId: scope.projectId,
    })
    const provider = createNativeKnowledgeProvider(pipeline.prisma)
    const page = await provider.createPage({
      authorId: scope.userId, authorType: 'user', body: '<p>first</p>', createdBy: scope.userId,
      organizationId: scope.organizationId, projectId: scope.projectId, spaceId: home.spaceId, title: 'Pricing',
    })
    // The page and its first version are the oldest changes, as the later ones assume.
    const created = new Date(Date.now() - 10 * 3_600_000)
    await pipeline.prisma.knowledgePage.update({ where: { id: page.id }, data: { createdAt: created } })
    await pipeline.prisma.knowledgePageVersion.updateMany({ where: { pageId: page.id }, data: { createdAt: created } })
    const version = (versionNumber: number, hoursAgo: number, basisChannelId?: string) =>
      pipeline.prisma.knowledgePageVersion.create({ data: {
        pageId: page.id, versionNumber, body: `<p>version ${versionNumber}</p>`, authorType: 'user',
        authorId: scope.userId, createdAt: new Date(Date.now() - hoursAgo * 3_600_000),
        changeComment: `Save ${versionNumber}`,
        ...(basisChannelId ? { basisScopes: { create: {
          organizationId: scope.organizationId, scopeId: basisChannelId, scopeType: 'channel' } } } : {}),
      } })
    const hiddenRoom = randomUUID()
    // A listed version made from a room the run is in: its basis is part of what the run now holds.
    await version(2, 5, scope.channelId)
    await version(3, 4, hiddenRoom)
    await version(4, 3)
    await recordKnowledgeChange(pipeline.prisma as unknown as Prisma.TransactionClient, {
      organizationId: scope.organizationId, spaceId: home.spaceId, pageId: page.id,
      actor: { id: scope.userId, type: 'user' }, kind: 'page_renamed',
    })

    const channel = await pipeline.prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
    const consumedSources = createConsumedSourceSink()
    const context = {
      actorContext: seeded.payload.actorContext, agentId: scope.agentId, agentKind: 'shared',
      channel, consumedSources, personDisplays: createLivePersonDisplayResolver(), prisma: pipeline.prisma,
      run: { id: seeded.runId },
    } as unknown as BuiltinToolRuntimeContext

    const result = await runKbPageActivityTool(context, { pageId: page.id, limit: 3 })
    const out = result.outputPreview
    assert.match(out, /Activity on document Pricing/)
    // The renamed row, the newest version and version 2 fill the limit; the unreadable version 3
    // took no slot, so the page still holds three changes and there is more behind them.
    assert.match(out, /renamed the document/)
    assert.match(out, /saved version 4 \("Save 4"\)/)
    assert.match(out, /saved version 2 \("Save 2"\)/)
    assert.doesNotMatch(out, /saved version 3/, 'a version the reader may not read is not listed')
    assert.doesNotMatch(out, /Save 3/)
    assert.match(out, /More: pass before=\S+ for older changes\./)
    assert.ok(!out.includes(hiddenRoom))
    const stamps = consumedSources.list().map((entry) => `${entry.scopeType}:${entry.scopeId}`)
    assert.ok(stamps.includes(`agent:${scope.agentId}`), 'the document’s space is stamped after the gate')
    assert.ok(stamps.includes(`channel:${scope.channelId}`), 'the basis of a listed version is stamped')
    assert.ok(!stamps.includes(`channel:${hiddenRoom}`), 'the basis of a version that is not listed is never stamped')
    assert.equal(consumedSources.admittedVersions?.().length ?? 0, 0, 'no body was read, so no body receipt is recorded')

    // The oldest page says how far back the journal answers, in words.
    const next = out.match(/before=(\S+) for older/)?.[1]
    const older = await runKbPageActivityTool(
      context,
      { pageId: page.id, limit: 20, ...(next ? { before: next } : {}) },
    )
    assert.match(older.outputPreview, /created the document/)
    assert.match(
      older.outputPreview,
      /End of history: nothing older is on record\. Changes are kept for as long as the document exists\./,
    )

    // A document older than the journal's window says from which date the journal answers.
    const archive = await provider.createPage({
      authorId: scope.userId, authorType: 'user', body: '<p>old</p>', createdBy: scope.userId,
      organizationId: scope.organizationId, projectId: scope.projectId, spaceId: home.spaceId, title: 'Archive',
    })
    const oldAt = new Date(Date.now() - 90 * 86_400_000)
    await pipeline.prisma.knowledgePage.update({ where: { id: archive.id }, data: { createdAt: oldAt } })
    await pipeline.prisma.knowledgePageVersion.updateMany({ where: { pageId: archive.id }, data: { createdAt: oldAt } })
    const windowed = await runKbPageActivityTool(context, { pageId: archive.id })
    assert.match(
      windowed.outputPreview,
      new RegExp(
        'Saved versions are kept for as long as the document exists\\. '
        + 'Renames, moves, archiving, restoring and publishing are kept for a limited time: '
        + 'none before \\d{4}-\\d{2}-\\d{2} are on record\\.',
      ),
    )
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
})

runDatabaseTest('kb_page_activity refuses another organisation’s page and an unreadable page as missing, with nothing stamped, and refuses a cursor it did not return', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'page-activity-a')
  const other = await seedScope(pipeline.prisma, 'page-activity-b')
  const seeded = await seedRun(pipeline.prisma, scope, 'What changed on it?')
  try {
    const provider = createNativeKnowledgeProvider(pipeline.prisma)
    const foreignHome = await ensureAgentDocsSpace(pipeline.prisma, {
      agentId: other.agentId, agentName: 'Foreign author', organizationId: other.organizationId, projectId: other.projectId,
    })
    const foreign = await provider.createPage({
      authorId: other.userId, authorType: 'user', body: '<p>x</p>', createdBy: other.userId,
      organizationId: other.organizationId, projectId: other.projectId, spaceId: foreignHome.spaceId, title: 'Foreign',
    })
    const channel = await pipeline.prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
    const consumedSources = createConsumedSourceSink()
    const context = {
      actorContext: seeded.payload.actorContext, agentId: scope.agentId, agentKind: 'shared',
      channel, consumedSources, personDisplays: createLivePersonDisplayResolver(), prisma: pipeline.prisma,
      run: { id: seeded.runId },
    } as unknown as BuiltinToolRuntimeContext

    const missing = await runKbPageActivityTool(context, { pageId: randomUUID() })
    const foreignOrg = await runKbPageActivityTool(context, { pageId: foreign.id })
    assert.match(foreignOrg.outputPreview, /Knowledge page not found/)
    assert.equal(foreignOrg.outputPreview.replace(foreign.id, 'ID'), missing.outputPreview.replace(/[0-9a-f-]{36}/, 'ID'))
    assert.deepEqual(consumedSources.list(), [], 'a refused read stamps nothing')
    assert.ok(!foreignOrg.outputPreview.includes('Foreign'))

    const mine = await ensureAgentDocsSpace(pipeline.prisma, {
      agentId: scope.agentId, agentName: 'Mine', organizationId: scope.organizationId, projectId: scope.projectId,
    })
    const own = await provider.createPage({
      authorId: scope.userId, authorType: 'user', body: '<p>x</p>', createdBy: scope.userId,
      organizationId: scope.organizationId, projectId: scope.projectId, spaceId: mine.spaceId, title: 'Mine',
    })
    await assert.rejects(runKbPageActivityTool(context, { pageId: own.id, before: 'not-a-cursor' }),
      /That before cursor is not one kb_page_activity returned\./)
    await pipeline.prisma.knowledgePage.update({ where: { id: own.id }, data: { deletedAt: new Date() } })
    const gone = await runKbPageActivityTool(context, { pageId: own.id })
    assert.match(gone.outputPreview, /Knowledge page not found/, 'a deleted page answers as missing whatever its rows still say')
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, other, []) } finally {
      try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId]) }
      finally { await pipeline.stop() }
    }
  }
})

runDatabaseTest('kb_page_activity is a safe knowledge tool the dispatcher reaches', () => {
  const definition = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === 'kb_page_activity')
  assert.ok(definition)
  assert.equal(definition.safe, true)
  assert.equal(definition.category, 'knowledge')
})
