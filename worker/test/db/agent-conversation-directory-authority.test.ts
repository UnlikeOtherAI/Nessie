import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { authorizeContextSources, currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { readContextEvidence, retainContextEvidence } from '../../src/run/execute/context-state-store.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { blocksPrivateConversationWrite } from '../../src/run/execute/private-conversation-write-gate.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runAgentConversationsListTool } from '../../src/run/pa-tools/agent-conversations.js'
import { runMessageHistoryTool } from '../../src/run/pa-tools/message-history.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-directory-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-directory-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('a private conversation directory stays structural until an entitled message read', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'directory-authority')
  const seeded = await seedRun(pipeline.prisma, scope, 'What is the researcher working on?')
  let outsiderId: string | null = null
  try {
    const privateChannel = await pipeline.prisma.channel.create({ data: {
      label: 'Confidential acquisitions', organizationId: scope.organizationId,
      projectId: scope.projectId, slug: `private-${randomUUID()}`,
      teamId: scope.teamId, visibility: 'private',
    } })
    await pipeline.prisma.channelMember.create({ data: {
      channelId: privateChannel.id, role: 'member', userId: scope.userId,
    } })
    const privateThread = await pipeline.prisma.thread.create({ data: {
      agentId: scope.agentId, channelId: privateChannel.id,
      title: 'Acquire Willow before Friday',
    } })
    await pipeline.prisma.message.create({ data: {
      content: 'The private source says to contact Willow.',
      role: 'user', threadId: privateThread.id, userId: scope.userId,
    } })

    const channel = await pipeline.prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
    const consumedSources = createConsumedSourceSink()
    const toolContext = {
      actorContext: seeded.payload.actorContext, agentId: scope.agentId, agentKind: 'shared',
      channel, consumedSources, prisma: pipeline.prisma, run: { id: seeded.runId },
    } as unknown as BuiltinToolRuntimeContext
    const listed = await runAgentConversationsListTool(toolContext, {})
    assert.match(listed.outputPreview, new RegExp(`threadId=${privateThread.id}`))
    assert.match(listed.outputPreview, /Private titles are omitted/)
    assert.doesNotMatch(listed.outputPreview, /Acquire Willow|Confidential acquisitions|contact Willow/)
    assert.deepEqual(consumedSources.privateConversationSources(), [])
    assert(consumedSources.list().some((source) =>
      source.scopeType === 'channel' && source.scopeId === privateChannel.id))

    const runContext = { agent: { id: scope.agentId }, channel, consumedSources,
      run: { id: seeded.runId } } as unknown as RunContext
    await authorizeContextSources(pipeline.deps, seeded.payload, runContext,
      [currentContextSourceReceipt(runContext)])

    const searched = await runAgentConversationsListTool({ ...toolContext,
      consumedSources: createConsumedSourceSink(),
    }, { query: 'Acquire Willow' })
    assert.match(searched.outputPreview, /Search covers public conversations only/)
    assert.doesNotMatch(searched.outputPreview, new RegExp(privateThread.id))
    assert.doesNotMatch(searched.outputPreview, /Acquire Willow|Confidential acquisitions/)

    const readSources = createConsumedSourceSink()
    const read = await runMessageHistoryTool({ ...toolContext, consumedSources: readSources }, {
      threadId: privateThread.id,
    })
    assert.match(read.outputPreview, /The private source says to contact Willow/)
    assert.deepEqual(readSources.privateConversationSources(), [{
      sourceAuthorUserId: scope.userId, sourceChannelId: privateChannel.id,
    }])

    const outsider = await pipeline.prisma.user.create({ data: {
      displayName: 'Outside channel', email: `${randomUUID()}@test.invalid`,
    } })
    outsiderId = outsider.id
    await pipeline.prisma.organizationMember.create({ data: {
      organizationId: scope.organizationId, role: 'member', userId: outsider.id,
    } })
    await pipeline.prisma.teamMember.create({ data: {
      role: 'member', teamId: scope.teamId, userId: outsider.id,
    } })
    const outsiderContext = { ...toolContext, actorContext: {
      ...seeded.payload.actorContext,
      actor: { actorId: outsider.id, actorType: 'user', roles: ['member'] },
      actionContext: { ...seeded.payload.actorContext.actionContext, effectiveUserId: outsider.id },
    } } as BuiltinToolRuntimeContext
    await assert.rejects(runMessageHistoryTool(outsiderContext, {
      threadId: privateThread.id,
    }), /not one you can read/)
  } finally {
    await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId])
    if (outsiderId) await pipeline.prisma.user.delete({ where: { id: outsiderId } }).catch(() => undefined)
    await pipeline.stop()
  }
})

runDatabaseTest('private history with an unknown author remains readable, retains export limits and rechecks access', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'legacy-history-authority')
  const seeded = await seedRun(pipeline.prisma, scope, 'Tell me another joke.')
  const content = 'A previous joke from this private conversation.'
  try {
    await pipeline.prisma.channel.update({ where: { id: scope.channelId }, data: { visibility: 'private' } })
    await pipeline.prisma.message.create({ data: {
      agentId: scope.agentId, content, role: 'assistant', threadId: seeded.threadId,
      disclosureSources: { create: [scope.userId, null].map(sourceAuthorUserId => ({
        organizationId: scope.organizationId, sourceAuthorUserId, sourceChannelId: scope.channelId,
      })) },
    } })
    await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(pipeline.prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(pipeline.prisma, seeded.payload)
      assert(context)
      const toolContext = { actorContext: seeded.payload.actorContext,
        agentId: scope.agentId, agentKind: 'shared', channel: context.channel,
        consumedSources: context.consumedSources, prisma: pipeline.prisma, run: context.run,
      } as unknown as BuiltinToolRuntimeContext
      const history = await runMessageHistoryTool(toolContext, { mine: true, threadId: seeded.threadId })
      assert.match(history.outputPreview, /A previous joke/)
      assert.deepEqual(context.consumedSources.privateConversationSources(), [
        { sourceAuthorUserId: scope.userId, sourceChannelId: scope.channelId },
        { sourceAuthorUserId: null, sourceChannelId: scope.channelId },
      ])
      const receipt = currentContextSourceReceipt(context)
      const evidenceId = await retainContextEvidence({ investigations: [], prisma: pipeline.prisma, runId: seeded.runId,
        payload: { content: history.outputPreview }, sourceReceipts: [receipt] })
      const read = () => readContextEvidence({ prisma: pipeline.prisma, runId: seeded.runId, evidenceId,
        authorize: receipts => authorizeContextSources(pipeline.deps, seeded.payload, context, receipts) })
      assert.deepEqual(await read(), { content: history.outputPreview })
      assert.equal(blocksPrivateConversationWrite({ context, isExternal: true,
        personalMcpOwnerUserId: scope.userId, toolName: 'mcp_publish' }), true,
      'an unknown author still cannot consent to disclosure into a personal account')
      await pipeline.prisma.channelMember.deleteMany({ where: {
        channelId: scope.channelId, userId: scope.userId,
      } })
      await assert.rejects(read(), /revoked/)
    })
  } finally {
    await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId])
    await pipeline.stop()
  }
})
