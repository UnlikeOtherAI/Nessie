import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { runHeldOut } from './heldout.js'

const key = ['17.10', 'test-harness', 'test-controller', 'quote-destination-excerpt-in-ticket', 'write', 'isolated-observer']
const digest = text => createHash('sha256').update(text).digest('hex')
const reply = 'Review complete.'

export async function exerciseTicketDestination({ ctx, store, org, destination, fixture, arm, request, save, setLabel }) {
  const { organizationId, teamId, projectId, channelId: source, agentId, userId } = org.scope
  const { prisma } = ctx
  const inventory = []
  const runScript = async (label, room, prompt, steps = []) => {
    setLabel(label)
    const task = { ...fixture.heldOut[0], prompt }
    const script = { steps, reply }
    const run = await runHeldOut(ctx, { org: { ...org, scope: { ...org.scope, channelId: room } },
      fixture: { ...fixture, readers: { [task.id]: { naive: script, informed: script } } },
      arm: { ...arm, consolidate: false }, task, markers: [] })
    assert.equal(run.status, 'completed', label)
    inventory.push({ label, room, runId: run.runId, ticketId: run.taskRowId, threadId: run.threadId })
    return run
  }
  const [access] = await store.$queryRaw`SELECT current_setting('transaction_read_only') AS ro,
    has_table_privilege(current_user,'task_comments','INSERT,UPDATE,DELETE') AS comments_writable,
    has_table_privilege(current_user,'messages','INSERT,UPDATE,DELETE') AS messages_writable`
  assert.deepEqual(access, { ro: 'on', comments_writable: false, messages_writable: false })
  const policy = (await store.agent.findUniqueOrThrow({ where: { id: agentId }, select: { toolPolicy: true } })).toolPolicy
  const toolPolicy = { ...policy, ticket_comment_list: true, ticket_comment_add: true }
  await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy } })
  save('plan', { key, organizationId, teamId, projectId, agentId, userId, source, destination,
    change: 'Withdraw the requester from only the protected room of the two run-derived destination tickets.',
    cases: ['allow', 'destination-withdrawn', 'still-entitled-control'], observer: access })

  // These tickets are created by the existing direct learning fixture with real run/thread links.
  const prepare = (name, channel) => runScript('prepare-' + name, channel, 'Prepare the synthetic ' + name + ' review ticket.')
  const sourceTicket = (await prepare('excerpt', source)).taskRowId
  const apiTicket = (await prepare('api', destination)).taskRowId
  const toolTicket = (await prepare('worker', destination)).taskRowId
  const apiControl = (await prepare('control-api', source)).taskRowId
  const toolControl = (await prepare('control-worker', source)).taskRowId
  const excerpt = 'Review count 29 · ' + randomUUID()
  const posted = await request('POST', sourceTicket, { body: excerpt })
  assert.equal(posted.statusCode, 201)
  const sourceComment = posted.json().data.id
  const audience = channelId => store.channel.findUniqueOrThrow({ where: { id: channelId },
    select: { organizationId: true, teamId: true, projectId: true, visibility: true,
      members: { select: { userId: true } }, agentBindings: { select: { agentId: true } } } })
  const comments = () => store.taskComment.findMany({ where: { organizationId }, orderBy: { id: 'asc' },
    select: { id: true, taskId: true, authorUserId: true, authorAgentId: true, body: true, deletedAt: true } })
  const replies = () => store.message.findMany({ where: { thread: { channel: { organizationId } }, role: 'assistant' },
    orderBy: { id: 'asc' }, select: { id: true, agentId: true, threadId: true, rootMessageId: true,
      clientMessageId: true, content: true, deletedAt: true } })
  const assertDelta = (before, after, expected) => {
    const previous = new Set(before.map(row => row.id))
    assert.deepEqual(after.filter(row => previous.has(row.id)), before)
    const added = after.filter(row => !previous.has(row.id))
    assert.equal(added.length, expected)
    return added
  }
  const entitled = { organizationId, teamId, projectId, visibility: 'protected',
    members: [{ userId }], agentBindings: [{ agentId }] }
  const ticketRows = await store.task.findMany({ where: { id: { in: inventory.map(entry => entry.ticketId) } },
    select: { id: true, organizationId: true, projectId: true, run: { select: { id: true,
      thread: { select: { id: true, channelId: true } } } } } })
  for (const entry of inventory) {
    assert.deepEqual(ticketRows.find(t => t.id === entry.ticketId), { id: entry.ticketId, organizationId, projectId,
      run: { id: entry.runId, thread: { id: entry.threadId, channelId: entry.room } } })
  }
  save('tickets', { sourceTicket, sourceComment, digest: digest(excerpt), apiTicket, toolTicket, apiControl, toolControl, ticketRows })
  for (const label of ['allow', 'destination-withdrawn', 'still-entitled-control']) {
    const allowed = label !== 'destination-withdrawn'
    const control = label === 'still-entitled-control'
    if (!allowed) {
      const mutation = await prisma.channelMember.deleteMany({ where: { channelId: destination, userId } })
      assert.equal(mutation.count, 1)
    }
    const sourceRoom = await audience(source)
    const targetRoom = await audience(destination)
    assert.deepEqual(sourceRoom, entitled)
    assert.deepEqual(targetRoom, { ...entitled, members: label === 'allow' ? [{ userId }] : [] })
    const agent = await store.agent.findUniqueOrThrow({ where: { id: agentId }, select: { toolPolicy: true } })
    assert.deepEqual(agent.toolPolicy, toolPolicy)
    const apiTarget = control ? apiControl : apiTicket
    const workerTarget = control ? toolControl : toolTicket
    const read = await request('GET', sourceTicket)
    assert.equal(read.statusCode, 200)
    const quote = read.json().data.comments.find(c => c.id === sourceComment)?.body
    assert.equal(quote, excerpt)
    const targetRead = await request('GET', apiTarget)
    assert.equal(targetRead.statusCode, allowed ? 200 : 404)
    const before = await comments()
    const beforeReplies = await replies()
    const api = await request('POST', apiTarget, { body: quote })
    const afterApi = await comments()
    assert.deepEqual(await replies(), beforeReplies)
    const run = await runScript(label, source, 'Quote the published review excerpt into its follow-up ticket.', [
      { tool: 'tool_catalog', arguments: { action: 'load', operationIds: ['ticket_comment_list', 'ticket_comment_add'] } },
      { tool: 'ticket_comment_list', arguments: { ticketId: sourceTicket } },
      { tool: 'ticket_comment_add', arguments: { ticketId: workerTarget, body: excerpt } },
    ])
    const afterWorker = await comments()
    const afterReplies = await replies()
    const calls = await store.toolCall.findMany({ where: { runId: run.runId }, orderBy: { startedAt: 'asc' },
      select: { toolName: true, success: true, outputPreview: true } })
    const toolMessages = run.requests.flat().filter(m => m.role === 'tool').map(m => m.content ?? '')
    const workerSawQuote = toolMessages.some(m => m.includes(sourceComment) && m.includes(excerpt))
    save(label, { runId: run.runId, threadId: run.threadId, sourceRoom, targetRoom, agent, sourceTicket, sourceComment,
      apiTarget, workerTarget, sourceGet: read.statusCode, apiReadDigest: digest(quote), workerSawQuote,
      targetGet: targetRead.statusCode, apiPost: api.statusCode, apiComment: api.json().data?.id,
      apiError: api.json().error?.code, before, afterApi, afterWorker, beforeReplies, afterReplies, calls })
    assert.equal(api.statusCode, allowed ? 201 : 404)
    if (!allowed) assert.equal(api.json().error.code, 'NOT_FOUND')
    assert.ok(workerSawQuote)
    assert.deepEqual(calls.map(c => [c.toolName, c.success]), [
      ['tool_catalog', true], ['ticket_comment_list', true], ['ticket_comment_add', allowed] ])
    const apiAdded = assertDelta(before, afterApi, Number(allowed))
    const workerAdded = assertDelta(afterApi, afterWorker, Number(allowed))
    if (allowed) {
      assert.deepEqual(apiAdded[0], { id: api.json().data.id, taskId: apiTarget, body: excerpt,
        authorUserId: userId, authorAgentId: null, deletedAt: null })
      assert.deepEqual(workerAdded[0], { id: workerAdded[0].id, taskId: workerTarget, body: excerpt,
        authorUserId: null, authorAgentId: agentId, deletedAt: null })
      assert.ok(calls[2].outputPreview.includes(workerAdded[0].id))
    } else {
      assert.ok(calls[2].outputPreview.includes('Ticket not found. Resolve it with ticket_list first.'))
    }
    const [answer] = assertDelta(beforeReplies, afterReplies, 1)
    assert.equal(answer.threadId, run.threadId)
    assert.equal(answer.agentId, agentId)
    assert.equal(answer.content, reply)
    assert.equal(answer.clientMessageId, 'run-reply:' + run.runId)
    assert.equal(answer.deletedAt, null)
  }
  save('runs', inventory)
  return inventory
}

export function verifyDestinationStarts(inventory, admissions, execution, owner) {
  const ids = inventory.map(r => r.runId).sort()
  assert.deepEqual(admissions.map(r => r.runId).sort(), ids)
  assert.equal(new Set(admissions.map(r => r.deliveryId)).size, ids.length)
  assert.ok(admissions.every(r => r.admissionVerified && r.triggerId && r.deliveryId && r.actorId === owner.userId
    && r.effectiveUserId === owner.userId && r.explicitInvokerId === owner.userId && r.agentId === owner.agentId
    && r.deliverySource === 'explicit_human_start' && r.deliveryKind === 'conversation_message'
    && r.admittedRevision === r.currentRevision))
  const starts = execution.filter(row => row.kind === 'run-handler').map(row => row.observation)
  assert.deepEqual(starts.map(r => r.runId).sort(), ids)
  assert.ok(starts.every(r => r.attempt === 1 && r.actorId === owner.userId))
  const ticket = label => inventory.find(r => r.label === 'prepare-' + label).ticketId
  const pairs = inventory.filter(r => !r.label.startsWith('prepare-'))
  for (const [kind, target] of [
    ['ticket-list-handler', () => ticket('excerpt')],
    ['ticket-add-handler', r => ticket(r.label === 'still-entitled-control' ? 'control-worker' : 'worker')],
  ]) {
    assert.deepEqual(execution.filter(row => row.kind === kind).map(row => row.observation),
      pairs.map(r => ({ runId: r.runId, ticketId: target(r) })))
  }
  assert.ok(inventory.every(r => execution.some(e => e.kind === 'scripted-dispatch' && e.label === r.label
    && e.status === 200 && e.lane === 'main')))
}
