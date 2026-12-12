import assert from 'node:assert/strict'
import type { MockScenario } from '@nessie/mock-llm'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('an ordinary agent reads earlier work, posts a durable update, and wakes its other conversation', async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.', latencyMs: 0 }] })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: () => scenario })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { runAgentConversationSendTool } = await import('../../src/run/pa-tools/agent-conversation-send.js')
  const { runAgentConversationStartTool } = await import('../../src/run/pa-tools/agent-conversation-start.js')
  const { runMessageHistoryTool } = await import('../../src/run/pa-tools/message-history.js')
  const { loadRunContext } = await import('../../src/run/execute/lifecycle.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'conversation-update')
  try {
    await prisma.agentBinding.create({ data: { agentId: scope.agentId, channelId: scope.channelId } })
    const destination = await prisma.thread.create({ data: {
      channelId: scope.channelId, agentId: scope.agentId, title: 'Earlier release review',
      startedByUserId: scope.userId,
    } })
    const prior = 'Kontrola už hotová. Zbývá ověřit tlačítko na telefonu.'
    await prisma.message.create({ data: {
      threadId: destination.id, agentId: scope.agentId, role: 'assistant', content: prior,
    } })
    const seeded = await seedRun(prisma, scope, 'Mrkni na předchozí kontrolu a pošli tam update, pls.')
    await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
    const load = (id: string) => ({ text: '', latencyMs: 0, toolCalls: [{
      toolCallId: `load-${id}`, toolName: 'tool_catalog', arguments: { action: 'load', operationIds: [id] },
    }] })
    const call = (id: string, args: Record<string, unknown>) => ({ text: '', latencyMs: 0, toolCalls: [{
      toolCallId: `call-${id}`, toolName: id, arguments: args,
    }] })
    const answer = (text: string) => Array.from({ length: 10 }, () => ({ text, latencyMs: 0 }))
    const update = 'Telefon je ověřený. Zkontroluj prosím ještě klávesnici.'
    scenario = parseScenario({ name: 'read-and-update', turns: [
      load('agent_conversations_list'), call('agent_conversations_list', {}),
      load('message_history'), call('message_history', { threadId: destination.id }),
      load('agent_conversation_send'), call('agent_conversation_send', {
        conversation: destination.id, message: update, requestReply: true,
      }), ...answer('Poslal jsem aktualizaci do předchozí konverzace a požádal o kontrolu klávesnice.'),
    ] })
    await pipeline.enqueueRun(seeded.payload)
    await executeRunJob(pipeline.deps, seeded.payload, { attempt: 1, maxAttempts: 3 })
    const calls = await prisma.toolCall.findMany({ where: { runId: seeded.runId },
      select: { toolName: true, success: true, outputPreview: true } })
    for (const name of ['agent_conversations_list', 'message_history', 'agent_conversation_send']) {
      const result = calls.find((entry) => entry.toolName === name)
      assert.ok(result?.success, `${name} must succeed durably: ${JSON.stringify(result)}`)
    }
    assert.ok(calls.find((entry) => entry.toolName === 'message_history')?.outputPreview?.includes(prior))
    const posted = await prisma.message.findFirstOrThrow({ where: {
      threadId: destination.id, content: update,
    } })
    assert.equal(posted.role, 'assistant')
    assert.equal(posted.agentId, scope.agentId)
    assert.equal(posted.userId, null)
    const targetRun = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: posted.id } })
    const job = await prisma.queueJob.findFirstOrThrow({
      where: { topic: 'run.execute', payload: { path: ['runId'], equals: targetRun.id } },
    })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    assert.equal(payload.interactive, false)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, scope.userId)
    assert.equal(payload.actorContext.actionContext.purpose, 'agent.conversation')
    scenario = parseScenario({ name: 'recipient-answer', turns: answer('Klávesnice zkontrolována, ovládání funguje.') })
    await executeRunJob(pipeline.deps, payload, { attempt: 1, maxAttempts: 3 })
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: targetRun.id } })).status, 'completed')
    assert.ok(await prisma.message.findFirst({ where: {
      threadId: destination.id, role: 'assistant', content: 'Klávesnice zkontrolována, ovládání funguje.',
    } }))

    // Retries exercise the real receipt and transaction, rather than a mocked successful response.
    const runContext = await loadRunContext(prisma, seeded.payload)
    assert.ok(runContext)
    const toolContext = {
      agentId: scope.agentId, agentKind: 'shared', actorContext: seeded.payload.actorContext,
      channel: { ...runContext.channel, owningTeamId: scope.teamId }, prisma,
      run: { id: seeded.runId, messageId: seeded.messageId, threadId: seeded.threadId },
      runContext, consumedSources: runContext.consumedSources, realtimeTransport: pipeline.deps.realtimeTransport,
      toolCallId: 'informational-update',
    } as Parameters<typeof runAgentConversationSendTool>[0]
    const info = { conversation: destination.id, message: 'FYI: the review is complete.' }
    await Promise.all([
      runAgentConversationSendTool(toolContext, info), runAgentConversationSendTool(toolContext, info),
    ])
    assert.equal(await prisma.message.count({ where: { threadId: destination.id, content: info.message } }), 1)
    assert.equal(await prisma.run.count({ where: { threadId: destination.id } }), 1)
    await assert.rejects(runAgentConversationSendTool(toolContext, { ...info, requestReply: true }), /different update/)
    const exhausted = await prisma.message.create({ data: {
      threadId: seeded.threadId, agentId: scope.agentId, role: 'assistant', content: 'Fourth handoff',
      metadata: { agentConversationDelivery: { hop: 4 } },
    } })
    await assert.rejects(runAgentConversationSendTool({ ...toolContext,
      run: { ...toolContext.run, messageId: exhausted.id } }, info), /chain has reached its limit/)
    const startContext = { ...toolContext, toolCallId: 'start-replay' }
    const startArgs = { agent: scope.agentId, channel: scope.channelId, title: 'Follow-up review',
      message: 'Please review the change once.' }
    const first = await runAgentConversationStartTool(startContext, startArgs)
    const second = await runAgentConversationStartTool(startContext, startArgs)
    const firstReceipt = JSON.parse(first.outputPreview.split('\n')[0]!) as { threadId: string }
    assert.equal(JSON.parse(second.outputPreview).threadId, firstReceipt.threadId)
    assert.equal(await prisma.thread.count({ where: { channelId: scope.channelId, title: startArgs.title } }), 1)
    assert.equal(await prisma.run.count({ where: { threadId: firstReceipt.threadId } }), 1)
    await assert.rejects(runAgentConversationStartTool(startContext, { ...startArgs, message: 'Changed brief' }),
      /different conversation/)
    const tester = await prisma.agent.create({ data: {
      name: 'Release tester', model: 'mock-model', provider: 'openai',
      organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId,
      ownerUserId: scope.userId, systemPrompt: 'Review the requested change.',
    } })
    await prisma.agentBinding.create({ data: { agentId: tester.id, channelId: scope.channelId } })
    const testConversation = await prisma.thread.create({ data: {
      channelId: scope.channelId, agentId: tester.id, title: 'Tester review', startedByUserId: scope.userId,
    } })
    const request = await runAgentConversationSendTool({ ...toolContext, toolCallId: 'ask-tester' }, {
      conversation: testConversation.id, message: 'Ověř to prosím i na mobilu.', requestReply: true,
    })
    const requestId = (JSON.parse(request.outputPreview) as { messageId: string }).messageId
    const testerRun = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: requestId } })
    assert.equal(testerRun.agentId, tester.id)
    const testerJob = await prisma.queueJob.findFirstOrThrow({
      where: { topic: 'run.execute', payload: { path: ['runId'], equals: testerRun.id } },
    })
    scenario = parseScenario({ name: 'tester-answer', turns: answer('Ověřeno na mobilu, žádné překrytí.') })
    await executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(testerJob.payload),
      { attempt: 1, maxAttempts: 3 })
    assert.ok(await prisma.message.findFirst({ where: {
      threadId: testConversation.id, role: 'assistant', agentId: tester.id, content: 'Ověřeno na mobilu, žádné překrytí.',
    } }))
    const closed = await prisma.channel.create({ data: {
      organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId,
      label: 'Someone else’s private room', slug: 'private-review', visibility: 'private',
    } })
    const hidden = await prisma.thread.create({ data: { channelId: closed.id, agentId: scope.agentId } })
    await assert.rejects(runAgentConversationSendTool(toolContext, { ...info, conversation: hidden.id }), /unavailable/)
    await assert.rejects(
      runAgentConversationSendTool(toolContext, { ...info, conversation: seeded.threadId }), /current conversation/,
    )
    await prisma.agent.update({ where: { id: scope.agentId }, data: { visibility: 'private' } })
    await runMessageHistoryTool(toolContext, { threadId: destination.id })
    assert.ok(runContext.consumedSources.list().some((entry) =>
      entry.scopeType === 'agent' && entry.scopeId === scope.agentId))
    // Restricted prior work keeps its source when the agent sends an update into a public room.
    await prisma.channelMember.create({ data: { channelId: closed.id, userId: scope.userId } })
    runContext.consumedSources.add({ scopeType: 'channel', scopeId: closed.id })
    runContext.consumedSources.addPrivateConversationSource({
      sourceChannelId: closed.id, sourceAuthorUserId: scope.userId,
    })
    const restricted = await runAgentConversationSendTool({ ...toolContext, toolCallId: 'restricted-update' }, info)
    const receipt = JSON.parse(restricted.outputPreview) as { messageId: string }
    assert.ok(await prisma.messageBasisScope.findFirst({ where: {
      messageId: receipt.messageId, scopeId: closed.id, scopeType: 'channel',
    } }))
    assert.ok(await prisma.messageDisclosureSource.findFirst({ where: {
      messageId: receipt.messageId, sourceChannelId: closed.id, sourceAuthorUserId: scope.userId,
    } }))
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: scope.organizationId, userId: scope.userId } },
      data: { deactivatedAt: new Date() },
    })
    await assert.rejects(runAgentConversationSendTool(toolContext, info), /not active/)
  } finally {
    const runs = await prisma.run.findMany({
      where: { agent: { organizationId: scope.organizationId } }, select: { id: true },
    })
    await cleanupScope(prisma, pipeline.pool, scope, runs.map((run) => run.id))
    await pipeline.stop()
    await server.close()
  }
})
