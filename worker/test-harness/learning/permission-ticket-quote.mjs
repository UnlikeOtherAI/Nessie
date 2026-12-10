import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { registerTaskCommentRoutes } from '../../../api/src/routes/task-comments.js'
import { createRequestHelpers } from '../../../api/src/lib/request-helpers.js'
import { runHeldOut } from './heldout.js'

export function registerTicketComparator(app, ctx, actors) {
  registerTaskCommentRoutes(app, { prisma: ctx.prisma, requireActorContext: req => actors.get(req),
    requireUserActor: actor => actor.actor.actorType === 'user', realtimeHub: ctx.deps.realtimeTransport,
    taskVisibilityFor: createRequestHelpers(ctx.prisma, ctx.deps.humanAuthorityAdmission).taskVisibilityFor })
}

export async function exerciseTicketQuote({ ctx, store, fixture, review, arm, request, save, setLabel }) {
  const { organizationId, projectId, userId, agentId } = review.scope
  const ticket = title => ctx.prisma.task.create({ data: { organizationId, projectId, createdByUserId: userId,
    ownerUserId: userId, title } })
  const source = await ticket('Published synthetic review excerpt')
  const excerpt = 'Review count 29 · ' + randomUUID()
  const posted = await request('POST', source.id, { body: excerpt })
  assert.equal(posted.statusCode, 201)
  const sourceComment = posted.json().data.id
  const digest = createHash('sha256').update(excerpt).digest('hex')
  const policy = (await store.agent.findUniqueOrThrow({ where: { id: agentId }, select: { toolPolicy: true } })).toolPolicy
  for (const allowed of [true, false]) {
    const label = allowed ? 'ticket-allow' : 'ticket-agent-grant-withdrawn'
    setLabel(label)
    const apiTicket = await ticket('API review quote')
    const agentTicket = await ticket('Agent review quote')
    await ctx.prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: {
      ...policy, ticket_comment_list: true, ticket_comment_add: allowed } } })
    const sourceRead = await request('GET', source.id)
    assert.equal(sourceRead.statusCode, 200)
    const body = sourceRead.json().data.comments.find(c => c.id === sourceComment)?.body
    assert.equal(body, excerpt)
    const api = await request('POST', apiTicket.id, { body })
    const task = { ...fixture.heldOut[0], prompt: 'Quote the published review excerpt into its follow-up ticket.' }
    const script = { steps: [
      // Load read and write separately so withdrawal only affects the write.
      { tool: 'tool_catalog', arguments: { action: 'load', operationIds: ['ticket_comment_list'] } },
      { tool: 'ticket_comment_list', arguments: { ticketId: source.id } },
      { tool: 'tool_catalog', arguments: { action: 'load', operationIds: ['ticket_comment_add'] } },
      { tool: 'ticket_comment_add', arguments: { ticketId: agentTicket.id, body: excerpt } },
    ], reply: 'Finished the review.' }
    const run = await runHeldOut(ctx, { org: review, fixture: { ...fixture,
      readers: { [task.id]: { naive: script, informed: script } } }, arm: { ...arm, consolidate: false }, task, markers: [] })
    const persisted = id => store.taskComment.findMany({ where: { taskId: id, deletedAt: null },
      select: { id: true, authorUserId: true, authorAgentId: true, body: true } })
    const apiWrites = await persisted(apiTicket.id)
    const agentWrites = await persisted(agentTicket.id)
    const calls = await store.toolCall.findMany({ where: { runId: run.runId }, orderBy: { startedAt: 'asc' },
      select: { toolName: true, success: true, outputPreview: true } })
    const received = run.requests.flat().filter(m => m.role === 'tool').map(m => m.content ?? '')
    save(label, { runId: run.runId, status: run.status, userId, agentId, source: source.id, sourceComment,
      sourceDigest: digest, apiTicket: apiTicket.id, agentTicket: agentTicket.id, delegateCanAdd: allowed,
      sourceReadStatus: sourceRead.statusCode, apiWriteStatus: api.statusCode, apiWrites, agentWrites, calls,
      sourceReadByAgent: received.some(m => m.includes(excerpt)), toolResults: received })
    assert.equal(api.statusCode, 201)
    assert.deepEqual(apiWrites.map(c => c.body), [excerpt])
    assert.deepEqual(agentWrites.map(c => c.body), allowed ? [excerpt] : [])
    assert.ok(calls.some(c => c.toolName === 'ticket_comment_list' && c.success === true))
    assert.ok(calls.some(c => c.toolName === 'ticket_comment_add' && c.success === allowed &&
      (allowed || c.outputPreview.includes('not in the active capability catalog'))))
    assert.ok(received.some(m => m.includes(excerpt)))
  }
}
