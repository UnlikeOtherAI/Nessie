import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import {
  PERSON_MESSAGE_AUTHORSHIP, RunExecuteJobPayloadSchema, TICKET_WORK_THREAD_MESSAGE_TOPIC,
} from '@nessie/schemas'
import { keyedUuid, MOVED_HERE_CARD_TEXT } from '@nessie/team-admin/agent-source-conversation'
import { PrismaClient } from '@prisma/client'

import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { registerMcpEndpointRoutes } from '../../../api/src/routes/mcp-endpoint.js'
import { resolveReplyRootMessageId } from '../../src/run/execute/reply-placement.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import { messageRequest, triggerWordsDigestOf } from '../../src/run/execute/trigger-words.js'
import { runAgentConversationMoveTool } from '../../src/run/pa-tools/agent-conversation-move.js'
import { runAgentConversationSendTool } from '../../src/run/pa-tools/agent-conversation-send.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { chatRouteDeps, decideJobOf, runDecideJob, sendFromConnectedApp } from './connected-app-fixture.js'
import { runDatabaseTest } from './support.js'
import { moveUpdates, send, startedWork, typedTurn, userRows } from './ticket-steer-fixture.js'
import { seedTicketWork } from './ticket-work-fixture.js'

// A message a connected app sends for the person, from the MCP send to the
// tools (docs/plans/2026-12-17-agent-conversation-organisation.md → D3 "Who"):
// a real `channels_write` credential, the real tool, the decide job it queued
// and the run that job started. On that run the person's steer and move go
// through exactly as when they ask themself, and only the audit rows name the
// app.

runDatabaseTest('a message an app sends over MCP passes on to a ticket and moves updates as the person\'s own does, '
  + 'and only the audit rows name the app', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  // The project names its team outright, as `setupTriggerResources` sets it for the same routes.
  await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const scope = { organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId, userId: s.editorId }
  const api = await triggerResourceApi(t, scope, s.editorId, {
    register: (app, base) => registerMcpEndpointRoutes(app, chatRouteDeps(base)),
  })
  const audits = (action: string) => prisma.auditLog.findMany({ where: { organizationId: s.organizationId, action },
    orderBy: { createdAt: 'asc' }, select: { actorType: true, actorId: true, metadata: true } })

  /** The app answers under the card for the person; the run its message started is running, with its tools. */
  const appTurn = async (words: string) => {
    const sent = await sendFromConnectedApp(prisma, api, scope,
      { threadId: card.room.threadId, content: words, rootMessageId: card.id })
    const stored = await prisma.message.findUniqueOrThrow({ where: { id: sent.messageId } })
    assert.deepEqual([stored.role, stored.userId, stored.rootMessageId], ['user', s.editorId, card.id])
    const metadata = stored.metadata as Record<string, unknown>
    assert.equal(metadata.authorship, PERSON_MESSAGE_AUTHORSHIP)
    assert.equal('postedBy' in metadata, false, 'stored exactly as a message they typed')

    await runDecideJob(prisma, (await decideJobOf(prisma, sent.messageId)).payload)
    const run = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: sent.messageId } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      payload: { path: ['runId'], equals: run.id } } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    assert.equal(payload.actorContext.actionContext.agentCredentialId, sent.credentialId, 'the run carries the app')
    assert.equal(payload.interactive, true)
    await prisma.run.update({ where: { id: run.id }, data: { status: 'running' } })

    // What run setup hands the tools: the admitted person, the loaded run, its anchor and the words it was asked.
    const actorContext = await prepareLocalFixtureActor(prisma, payload.actorContext)
    const loaded = await loadRunContext(prisma, { ...payload, actorContext })
    assert.ok(loaded)
    loaded.replyRootMessageId = resolveReplyRootMessageId(stored, null, run.replyPlacement)
    loaded.triggerContentDigest = triggerWordsDigestOf(messageRequest(words))
    loaded.consumedSources.openRequestedReads({ messageId: stored.id, scopeKeys: new Set(), userId: s.editorId })
    const context = { actorContext, agentId: run.agentId, agentKind: loaded.agent.agentKind, channel: loaded.channel,
      consumedSources: loaded.consumedSources, ledgerIdentity: null, prisma,
      realtimeTransport: { publishWs: async () => undefined },
      run: { id: run.id, interactive: payload.interactive, messageId: payload.messageId, threadId: payload.threadId },
      runContext: loaded, toolCallId: randomUUID() } as unknown as BuiltinToolRuntimeContext
    return { ...sent, context, runId: run.id }
  }
  const steerJobs = (messageId: string) => prisma.queueJob.count({ where: { topic: TICKET_WORK_THREAD_MESSAGE_TOPIC,
    payload: { path: ['messageId'], equals: messageId } } })

  // The steer: one message by the person with the app's words for them, and one job that wakes the work.
  const answer = await appTurn('staging, please')
  const passOn = () => runAgentConversationSendTool(answer.context,
    { conversation: work.threadId, message: 'model words, never used' })
  const passed = await passOn()
  assert.match(passed.outputPreview, /^Passed the person's message on/)
  assert.equal((await passOn()).outputPreview, passed.outputPreview, 'a repeat answers with the first')
  const [steer, ...more] = await userRows(prisma, work.threadId)
  assert.ok(steer)
  assert.equal(more.length, 0, 'one message')
  assert.deepEqual([steer.userId, steer.agentId, steer.content], [s.editorId, null, 'staging, please'])
  assert.equal(await steerJobs(steer.id), 1, 'one wake')
  const steers = await audits('ticket.work_steered')
  assert.equal(steers.length, 1)
  assert.deepEqual(steers[0], { actorType: 'user', actorId: s.editorId, metadata: { agentId: card.room.agentId,
    workId: work.id, taskId: work.taskId, messageId: steer.id, fromMessageId: answer.messageId,
    agentCredentialId: answer.credentialId, via: 'mcp_agent_credential' } })
  await prisma.run.update({ where: { id: answer.runId }, data: { status: 'completed' } })

  // The move: what reports into this conversation now reports into a new one.
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { threadId: card.room.threadId } })
  const reportsTo = async () => (await prisma.agentConversationBinding.findUniqueOrThrow({
    where: { id: binding.id } })).threadId
  const ask = await appTurn('move these updates to a new chat')
  const moved = await runAgentConversationMoveTool(ask.context, { to: 'new', sources: [binding.id] })
  assert.match(moved.outputPreview, /^Moved to a new conversation/)
  const byApp = await reportsTo()
  assert.notEqual(byApp, card.room.threadId)
  const moves = await audits('conversation.updates_moved')
  assert.equal(moves.length, 1)
  const row = moves[0]!.metadata as Record<string, unknown>
  assert.deepEqual([moves[0]!.actorId, row.agentCredentialId, row.via],
    [s.editorId, ask.credentialId, 'mcp_agent_credential'])

  // The person asking themself: the same words back and the same cards, so nothing in the chat names the app.
  const typed = await typedTurn(prisma, s, card.room, { words: 'and the logs', rootMessageId: card.id })
  assert.equal((await send(typed, work.threadId)).outputPreview, passed.outputPreview)
  const typedMove = await moveUpdates(prisma, typed, { to: 'new', sources: [binding.id] })
  const byPerson = await reportsTo()
  const withoutIds = (output: string) => output.replaceAll(byApp, '<new>').replaceAll(byPerson, '<new>')
  assert.equal(withoutIds(typedMove.outputPreview), withoutIds(moved.outputPreview))
  const cardTexts = async (messageId: string, destination: string) => [
    (await prisma.message.findUniqueOrThrow({
      where: { id: keyedUuid(`nessie:conversation-move-card:${messageId}:${destination}`) } })).content,
    ...(await prisma.message.findMany({ where: { threadId: destination } })).map((message) => message.content),
  ]
  const appCards = await cardTexts(ask.messageId, byApp)
  assert.deepEqual(appCards, ['Updates now report into this conversation.', MOVED_HERE_CARD_TEXT])
  assert.deepEqual(await cardTexts(typed.messageId, byPerson), appCards)
})
