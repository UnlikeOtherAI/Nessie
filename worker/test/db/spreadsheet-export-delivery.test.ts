import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { originalHumanAuthorId } from '@nessie/runtime'
import { ensureSharedAgentDm } from '@nessie/team-admin'
import { parseChannelId, parseThreadId, withActionContext } from '@nessie/schemas'
import { conversationTurnLineage } from '../../src/run/execute/private-conversation-lineage.js'

import { runSendMessageTool } from '../../src/run/pa-tools/message-delivery.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { answerOf, seedSpreadsheetRun, type SpreadsheetFixture } from './spreadsheet-fixture.js'
import { runDatabaseTest } from './support.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'

const actingContext = async (fixture: SpreadsheetFixture): Promise<BuiltinToolRuntimeContext> => ({
  ...fixture.context,
  actorContext: await prepareLocalFixtureActor(fixture.prisma, {
    ...fixture.context.actorContext,
    actionContext: { ...fixture.context.actorContext.actionContext, effectiveUserId: fixture.userId },
  }),
  realtimeTransport: {
    ...fixture.context.realtimeTransport,
    publishWs: async () => undefined as never,
  },
})

const createSheet = async (fixture: SpreadsheetFixture): Promise<string> => {
  const result = await executeBuiltinTool('sheet_create', {
    spaceId: fixture.spaceId, title: 'Linen costs',
  }, fixture.context)
  assert.equal(result.success, true, result.output)
  // Project-visible documents require the delegated human's actual project membership.
  await fixture.prisma.projectMember.create({
    data: { projectId: fixture.projectId, userId: fixture.userId },
  })
  return answerOf<{ pageId: string }>(result).pageId
}

type ExportAnswer = { attachmentId: string; downloadUrl: string; error?: string; posted?: boolean }
const exportAnswer = (result: AgenticToolResult): ExportAnswer =>
  JSON.parse(result.output.replace(/^Tool error: /, '')) as ExportAnswer

for (const destination of ['threadId', 'channelId'] as const) {
  runDatabaseTest(`sheet_export posts to a ${destination} as the actual delegated requester`, async (t) => {
    const fixture = await seedSpreadsheetRun(`sheet-export-${destination}`)
    t.after(fixture.cleanup)
    const context = await actingContext(fixture)
    const pageId = await createSheet(fixture)
    const result = await executeBuiltinTool('sheet_export', {
      pageId,
      postTo: { [destination]: destination === 'threadId' ? context.run.threadId : context.channel.id },
      // Model arguments cannot select an attachment owner.
      uploaderId: randomUUID(),
    }, context)
    assert.equal(result.success, true, result.output)
    const answer = exportAnswer(result)
    assert.equal(answer.posted, true)
    const attachment = await fixture.prisma.attachment.findUniqueOrThrow({
      where: { id: answer.attachmentId },
      select: { uploaderId: true, executorCommandId: true, messageId: true },
    })
    assert.equal(attachment.uploaderId, fixture.userId)
    assert.equal(attachment.executorCommandId, null)
    assert.ok(attachment.messageId)
    const message = await fixture.prisma.message.findUniqueOrThrow({ where: { id: attachment.messageId } })
    assert.equal(message.userId, null)
    assert.equal(message.role, 'assistant')
    assert.equal(message.agentId, fixture.agentId)
    assert.equal(message.onBehalfOfUserId, null, 'a shared agent is not a PA presence')
    assert.equal(await fixture.prisma.queueJob.count({
      where: { idempotencyKey: `orchestrate:${message.id}` },
    }), 0, 'artifact output must not enqueue a new human turn')
    assert.equal((message.metadata as { delegatedFromRunId: string }).delegatedFromRunId, fixture.runId)
  })
}

runDatabaseTest('a refused export post is correctable and retains the saved file; a corrected call posts', async (t) => {
  const fixture = await seedSpreadsheetRun('sheet-export-refusal')
  t.after(fixture.cleanup)
  const context = await actingContext(fixture)
  const pageId = await createSheet(fixture)
  const result = await executeBuiltinTool('sheet_export', {
    pageId, postTo: { threadId: context.run.threadId, channelId: context.channel.id },
  }, context)
  assert.equal(result.success, false, result.output)
  assert.equal(result.correctable, true)
  const answer = exportAnswer(result)
  assert.equal(answer.posted, false)
  assert.match(answer.error ?? '', /Provide only one of threadId, channelId, or targetUserId/)
  assert.equal(answer.downloadUrl, `/api/attachments/${answer.attachmentId}`)
  const pending = await fixture.prisma.attachment.findUniqueOrThrow({ where: { id: answer.attachmentId } })
  assert.equal(pending.uploaderId, fixture.userId)
  assert.equal(pending.messageId, null)

  const corrected = await executeBuiltinTool('sheet_export', {
    pageId, postTo: { threadId: context.run.threadId },
  }, context)
  assert.equal(corrected.success, true, corrected.output)
  const sent = exportAnswer(corrected)
  assert.equal(sent.posted, true)
  assert.notEqual(sent.attachmentId, answer.attachmentId)
  assert.ok((await fixture.prisma.attachment.findUniqueOrThrow({ where: { id: sent.attachmentId } })).messageId)
})

runDatabaseTest('export delivery retains the existing private source basis and content-free realtime event', async (t) => {
  const fixture = await seedSpreadsheetRun('sheet-export-disclosure')
  t.after(fixture.cleanup)
  const context = await actingContext(fixture)
  const events: Array<{ data: { restricted?: boolean; contentPreview?: string } }> = []
  context.realtimeTransport.publishWs = async (_scopes, event) => {
    events.push(event as typeof events[number])
    return undefined as never
  }
  const sink = createConsumedSourceSink()
  sink.add({ scopeType: 'user', scopeId: fixture.userId })
  context.consumedSources = sink
  const pageId = await createSheet(fixture)
  const result = await executeBuiltinTool('sheet_export', { pageId, postTo: { threadId: context.run.threadId } }, context)
  assert.equal(result.success, true, result.output)
  const answer = exportAnswer(result)
  const attachment = await fixture.prisma.attachment.findUniqueOrThrow({ where: { id: answer.attachmentId } })
  assert.ok(attachment.messageId)
  assert.ok(await fixture.prisma.messageBasisScope.findFirst({
    where: { messageId: attachment.messageId, scopeType: 'user', scopeId: fixture.userId },
  }))
  assert.equal(events[0]?.data.restricted, true)
  assert.equal(events[0]?.data.contentPreview, undefined)
})

runDatabaseTest('export ownership never lets send_message claim a foreign or already-linked file', async (t) => {
  const fixture = await seedSpreadsheetRun('sheet-export-claim')
  const otherUser = await fixture.prisma.user.create({ data: { displayName: 'Other requester', email: `${randomUUID()}@example.test` } })
  t.after(async () => {
    try { await fixture.prisma.user.deleteMany({ where: { id: otherUser.id } }) } finally { await fixture.cleanup() }
  })
  const context = await actingContext(fixture)
  const pageId = await createSheet(fixture)
  const exported = await executeBuiltinTool('sheet_export', { pageId }, context)
  assert.equal(exported.success, true, exported.output)
  const answer = exportAnswer(exported)
  await fixture.prisma.attachment.update({ where: { id: answer.attachmentId }, data: { uploaderId: otherUser.id } })
  const before = await fixture.prisma.message.count({ where: { threadId: context.run.threadId } })
  const send = () => runSendMessageTool(context, {
    attachmentIds: [answer.attachmentId], content: 'The saved workbook.', threadId: context.run.threadId,
  })
  await assert.rejects(send, /Each attachment must be one of your own still-unlinked uploads/)
  assert.equal(await fixture.prisma.message.count({ where: { threadId: context.run.threadId } }), before)
  await fixture.prisma.attachment.update({
    where: { id: answer.attachmentId },
    data: {
      uploaderId: fixture.userId, executorCommandId: randomUUID(),
      contentDigest: 'a'.repeat(64), contentByteLength: 1,
    },
  })
  await assert.rejects(send, /Each attachment must be one of your own still-unlinked uploads/)
  assert.equal(await fixture.prisma.message.count({ where: { threadId: context.run.threadId } }), before)
  await fixture.prisma.attachment.update({
    where: { id: answer.attachmentId },
    data: { executorCommandId: null, contentDigest: null, contentByteLength: null },
  })
  await send()
  await assert.rejects(send, /Each attachment must be one of your own still-unlinked uploads/)
  assert.equal(await fixture.prisma.message.count({ where: { threadId: context.run.threadId } }), before + 1)
})

runDatabaseTest('a selected-team export cannot post into a sibling team even for an organisation owner', async (t) => {
  const fixture = await seedSpreadsheetRun('sheet-export-team')
  t.after(fixture.cleanup)
  const context = await actingContext(fixture)
  const project = await fixture.prisma.project.create({
    data: { organizationId: fixture.organizationId, name: 'Sibling project' },
  })
  const team = await fixture.prisma.team.create({ data: { projectId: project.id, name: 'Sibling team' } })
  const channel = await fixture.prisma.channel.create({
    data: {
      organizationId: fixture.organizationId, projectId: project.id, teamId: team.id,
      label: 'Sibling room', slug: `sibling-${randomUUID()}`, type: 'standard', visibility: 'public',
    },
  })
  const thread = await fixture.prisma.thread.create({ data: { channelId: channel.id, title: 'General' } })
  const pageId = await createSheet(fixture)
  const result = await executeBuiltinTool('sheet_export', { pageId, postTo: { threadId: thread.id } }, context)
  assert.equal(result.success, false, result.output)
  const answer = exportAnswer(result)
  assert.match(answer.error ?? '', /Thread not found or not visible/)
  assert.equal(await fixture.prisma.message.count({ where: { threadId: thread.id } }), 0)
  const pending = await fixture.prisma.attachment.findUniqueOrThrow({ where: { id: answer.attachmentId } })
  assert.equal(pending.messageId, null)
})

runDatabaseTest('a restricted source refuses export before storing an attachment', async (t) => {
  const fixture = await seedSpreadsheetRun('sheet-export-restricted')
  t.after(fixture.cleanup)
  const page = await fixture.prisma.knowledgePage.create({
    data: {
      organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId,
      spaceId: fixture.restrictedSpaceId, title: 'Private payroll', kind: 'spreadsheet', createdBy: fixture.agentId,
    },
  })
  const result = await executeBuiltinTool('sheet_export', {
    pageId: page.id, postTo: { threadId: fixture.context.run.threadId },
  }, fixture.context)
  assert.equal(result.success, false)
  assert.equal(await fixture.prisma.attachment.count({ where: { organizationId: fixture.organizationId } }), 0)
})

runDatabaseTest('an export without a person cannot invent a requester for posting', async (t) => {
  const fixture = await seedSpreadsheetRun('sheet-export-no-person')
  t.after(fixture.cleanup)
  const pageId = await createSheet(fixture)
  const result = await executeBuiltinTool('sheet_export', {
    pageId, postTo: { threadId: fixture.context.run.threadId }, uploaderId: fixture.userId,
  }, fixture.context)
  assert.equal(result.success, false, result.output)
  assert.equal(result.correctable, true)
  const answer = exportAnswer(result)
  assert.match(answer.error ?? '', /requires a user actor context/)
  const attachment = await fixture.prisma.attachment.findUniqueOrThrow({ where: { id: answer.attachmentId } })
  assert.equal(attachment.uploaderId, null)
  assert.equal(attachment.messageId, null)
})


runDatabaseTest('an export in the requester’s agent conversation retains lineage and cannot self-trigger', async (t) => {
  const fixture = await seedSpreadsheetRun('sheet-export-authorship')
  t.after(fixture.cleanup)
  const context = await actingContext(fixture)
  const pageId = await createSheet(fixture)
  const channelId = await ensureSharedAgentDm(fixture.prisma, {
    agentId: fixture.agentId, agentName: 'Analyst', organizationId: fixture.organizationId,
    projectId: fixture.projectId, teamId: fixture.teamId, userId: fixture.userId,
  })
  const thread = await fixture.prisma.thread.create({ data: {
    channelId, agentId: fixture.agentId, startedByUserId: fixture.userId,
  } })
  const request = await fixture.prisma.message.create({ data: {
    threadId: thread.id, userId: fixture.userId, role: 'user', content: 'Compare the quotes and attach the workbook.',
  } })
  await fixture.prisma.run.update({ where: { id: fixture.runId }, data: { threadId: thread.id } })
  context.channel = { ...context.channel, id: parseChannelId(channelId) }
  context.run = { ...context.run, threadId: parseThreadId(thread.id), messageId: request.id }
  context.actorContext = withActionContext(context.actorContext, {
    channelId: parseChannelId(channelId), threadId: parseThreadId(thread.id),
  })
  const sink = createConsumedSourceSink()
  sink.add({ scopeType: 'channel', scopeId: channelId })
  sink.addPrivateConversationSource({ sourceChannelId: channelId, sourceAuthorUserId: fixture.userId })
  context.consumedSources = sink
  const events: Array<{ data: { role?: string; agentId?: string } }> = []
  context.realtimeTransport.publishWs = async (_scopes, event) => {
    events.push(event as typeof events[number])
    return undefined as never
  }
  const result = await executeBuiltinTool('sheet_export', { pageId, postTo: { threadId: thread.id } }, context)
  assert.equal(result.success, true, result.output)
  const answer = exportAnswer(result)
  const attachment = await fixture.prisma.attachment.findUniqueOrThrow({ where: { id: answer.attachmentId } })
  assert.equal(attachment.uploaderId, fixture.userId)
  assert.ok(attachment.messageId)
  const message = await fixture.prisma.message.findUniqueOrThrow({ where: { id: attachment.messageId },
    include: { basisScopes: true, disclosureSources: true } })
  assert.equal(message.role, 'assistant')
  assert.equal(message.agentId, fixture.agentId)
  assert.equal(message.userId, null)
  assert.equal(message.onBehalfOfUserId, null)
  assert.equal(originalHumanAuthorId(message), null, 'generated output is never raw human authority')
  assert.equal((message.metadata as { delegatedFromRunId: string }).delegatedFromRunId, fixture.runId)
  const lineage = conversationTurnLineage(message, { id: channelId, visibility: 'private' })
  assert.deepEqual(lineage.disclosureSources.map(({ sourceChannelId, sourceAuthorUserId }) =>
    ({ sourceChannelId, sourceAuthorUserId })), [
    { sourceChannelId: channelId, sourceAuthorUserId: fixture.userId },
  ])
  assert.equal(await fixture.prisma.queueJob.count({
    where: { idempotencyKey: `orchestrate:${message.id}` },
  }), 0)
  assert.equal(events[0]?.data.agentId, fixture.agentId)
  assert.equal(events[0]?.data.role, 'assistant')
  // Explicit send_message still has its existing delegated-human wake contract.
  await runSendMessageTool(context, { content: 'A separate delegated request.', threadId: thread.id })
  const delegated = await fixture.prisma.message.findFirstOrThrow({
    where: { threadId: thread.id, role: 'user', metadata: { path: ['delegatedFromRunId'], equals: fixture.runId } },
  })
  assert.equal(delegated.userId, fixture.userId)
  assert.equal(await fixture.prisma.queueJob.count({
    where: { idempotencyKey: `orchestrate:${delegated.id}` },
  }), 1)
})
