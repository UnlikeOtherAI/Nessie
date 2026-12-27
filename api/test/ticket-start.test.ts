import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { goalHash, loadTaskTicketWork, ticketStartSnapshot, updateGoal } from '@nessie/team-admin'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { readMcpTaskAssignees } from '../src/mcp/task-assignees.js'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { withRoutes } from './fixtures/ticket-work-routes.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a Start request cannot adopt a newer assignment to the same agent', async () => {
  let ticketId: string | undefined
  let originalAgentId: string | undefined
  let otherAgentId: string | undefined
  let raced = false
  await withRoutes(async ({ app, as, prisma, s }) => {
    as(s.editor.id, ['owner'])
    originalAgentId = s.cto.id
    otherAgentId = s.reviewer.id
    const task = await prisma.task.create({ data: { organizationId: s.organization.id, projectId: s.project.id,
      assigneeAgentId: originalAgentId, assignmentRevision: 7, assignmentTriggerIds: [s.trigger.id], title: 'Start race' } })
    await prisma.agentTrigger.update({ where: { id: s.trigger.id },
      data: { config: { boardId: s.board.id, onAssignment: true } } })
    const url = `/api/v1/tasks/${task.id}/work/start/${s.trigger.id}`
    const review = await app.inject({ method: 'POST', url: url + '/confirmation' })
    assert.equal(review.statusCode, 200, review.body)
    ticketId = task.id
    const response = await app.inject({ method: 'POST', url, payload: review.json().data.confirmation })
    assert.equal(raced, true)
    assert.equal(response.statusCode, 409)
    assert.equal(response.json().error.code, 'TICKET_START_CHANGED')
    assert.equal(await prisma.taskEvent.count({ where: { taskId: ticketId, eventType: 'work_start_confirmed' } }), 0)
  }, async (prisma) => {
    if (raced || !ticketId || !originalAgentId || !otherAgentId) return
    raced = true
    await prisma.task.update({ where: { id: ticketId },
      data: { assigneeAgentId: otherAgentId, assignmentRevision: 8 } })
    await prisma.task.update({ where: { id: ticketId },
      data: { assigneeAgentId: originalAgentId, assignmentRevision: 9 } })
  })
})

dbTest('Configure without starting, then admit one ticket — one receipt across concurrent presses and retries', async () => {
  await withRoutes(async ({ app, as, prisma, s }) => {
    as(s.editor.id, ['owner'])
    const organizationId = s.organization.id
    const task = await prisma.task.create({ data: { organizationId, projectId: s.project.id,
      assigneeAgentId: s.cto.id, title: 'Review only this ticket', purpose: 'One test', detail: 'Before' } })
    await prisma.agentTrigger.update({ where: { id: s.trigger.id },
      data: { config: { boardId: s.board.id, onAssignment: false, pickup: null, admission: 'manual' } } })
    const url = `/api/v1/tasks/${task.id}/work/start/${s.trigger.id}`
    const review = () => app.inject({ method: 'POST', url: url + '/confirmation' })
    const post = (payload: object) => app.inject({ method: 'POST', url, payload })
    const count = () => prisma.taskEvent.count({ where: { taskId: task.id, eventType: 'work_start_confirmed' } })
    const response = await review()
    assert.equal(response.statusCode, 200, response.body)
    const { confirmation, preview } = response.json().data
    assert.equal(preview.title, task.title)
    const otherTab = (await review()).json().data.confirmation
    assert.notEqual(otherTab.nonce, confirmation.nonce)
    assert.equal((await post({})).statusCode, 409)
    assert.equal((await post({ ...confirmation, nonce: randomUUID() })).statusCode, 409)
    assert.equal((await app.inject({ method: 'POST', url, payload: confirmation,
      headers: { 'x-test-untrusted': 'yes' } })).statusCode, 404)
    assert.equal(await count(), 0)
    const presses = await Promise.all([post(confirmation), post(confirmation)])
    presses.push(await post(confirmation))
    for (const result of presses) assert.equal(result.statusCode, 202, result.body)
    assert.equal(new Set(presses.map(r => r.json().data.eventId)).size, 1)
    assert.equal(await count(), 1)
    const eventId = presses[0]!.json().data.eventId
    const event = await prisma.taskEvent.findUniqueOrThrow({ where: { id: eventId } })
    assert.equal(event.eventType, 'work_start_confirmed')
    assert.equal(await prisma.queueJob.count({ where: { payload: { path: ['taskEventId'], equals: eventId } } }), 1)
    const context = AuthorizedActionContextSchema.parse({ actor: { actorId: s.editor.id, actorType: 'user' },
      actionContext: { requestId: randomUUID() }, tenant: { organizationId, teamId: s.teamId } })
    const spec = { schemaVersion: 1, objective: 'Review', criteria: [{ id: 'result', requirement: 'Review' }] }
    const bytes = JSON.stringify({ specification: spec })
    const budgetRootRunId = randomUUID()
    const work = await prisma.agentTicketWork.create({ data: {
      goalRevision: 1, goalMetadata: { budgetRootRunId, cursor: 0, noProgressTurns: 0, pausedAt: null,
        suspension: null, settledRunIds: [], evidence: [], revisions: [{ revision: 1, spec, bytes,
          sha256: goalHash(bytes), authorizedByUserId: s.editor.id, admittedAt: new Date().toISOString(),
          sourceLineage: { sourceRunId: budgetRootRunId, sourceMessageId: randomUUID(), basis: [], privateSources: [] },
        }] },
      agentId: s.cto.id, organizationId, projectId: s.project.id, taskId: task.id,
      triggerId: s.trigger.id, threadId: s.workingRecord.threadId, startedByUserId: s.editor.id,
      startedByEventId: event.id, status: 'active', startedAt: new Date(),
    } })
    const pickup = async () => (await app.inject({ method: 'GET',
      url: `/api/v1/tasks/${task.id}/work` })).json().data.records[0]
    assert.equal((await pickup()).startedByEventId, eventId)
    as(s.member.id, ['member'])
    assert.equal((await pickup()).startedByEventId, undefined)
    as(s.editor.id, ['owner'])
    const generation = async () => (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).startGeneration
    assert.equal(await generation(), task.startGeneration + 1)
    const stopped = await updateGoal(prisma, context, { kind: 'ticket_work', id: work.id },
      { action: 'stop', revision: 1 })
    assert.equal(stopped.state, 'cancelled')
    assert.equal(await generation(), task.startGeneration + 2)
    assert.equal((await post(otherTab)).statusCode, 409, 'Stop cannot revive the second tab')
    assert.equal((await post(confirmation)).json().data.eventId, event.id, 'same press is a receipt only')
    assert.equal(await count(), 1)
    assert.equal((await post((await review()).json().data.confirmation)).statusCode, 202)
  })
})

dbTest('Reject stale or borrowed authority — brief, Eval, rule, editor, epic and project scope', async t => {
  await withRoutes(async ({ app, as, prisma, s }) => {
    as(s.editor.id, ['owner'])
    const organizationId = s.organization.id
    const projectId = s.project.id
    const task = await prisma.task.create({ data: { organizationId, projectId,
      assigneeAgentId: s.cto.id, assignmentTriggerIds: [s.trigger.id], title: 'Before' } })
    await prisma.agentTrigger.update({ where: { id: s.trigger.id },
      data: { config: { boardId: s.board.id, onAssignment: true } } })
    const url = `/api/v1/tasks/${task.id}/work/start/${s.trigger.id}`
    const review = () => app.inject({ method: 'POST', url: url + '/confirmation' })
    const challenge = async () => {
      const response = await review()
      assert.equal(response.statusCode, 200, response.body)
      return response.json().data.confirmation
    }
    const post = (payload: object) => app.inject({ method: 'POST', url, payload })
    const first = await challenge()
    const clock = t.mock.method(Date, 'now', () => first.expires + 1)
    try { assert.equal((await post(first)).statusCode, 409) } finally { clock.mock.restore() }
    as(s.editor.id, ['owner'], randomUUID())
    assert.equal((await post(first)).statusCode, 404)
    as(s.member.id, ['owner'])
    assert.equal((await post(first)).statusCode, 409)
    as(s.outsider.id)
    assert.equal((await review()).statusCode, 404)
    as(s.editor.id, ['owner'])
    await prisma.task.update({ where: { id: task.id }, data: { detail: 'Edited' } })
    assert.equal((await post(first)).statusCode, 409)
    await prisma.task.update({ where: { id: task.id }, data: { detail: null } })
    assert.equal((await post(first)).statusCode, 409, 'restoring a brief cannot revive the original proof')
    const second = await challenge()
    await prisma.taskEval.create({ data: { organizationId, taskId: task.id, sequence: 1, title: 'New Eval' } })
    assert.equal((await post(second)).statusCode, 409)
    await prisma.taskEval.deleteMany({ where: { taskId: task.id } })
    assert.equal((await post(second)).statusCode, 409, 'adding then deleting an Eval invalidates the original proof')
    await prisma.taskEval.create({ data: { organizationId, taskId: task.id, sequence: 2, title: 'Links',
      links: [{ url: '/first' }, { url: '/first', label: 'Next' }, null, { url: 'file:///invalid' }] } })
    assert.deepEqual((await review()).json().data.preview.evals[0].links,
      [{ url: '/first', label: '' }, { url: '/first', label: 'Next' }])
    const third = await challenge()
    await prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: { config: { boardId: s.board.id, onAssignment: true, instructions: { general: 'New task' } } } })
    assert.equal((await post(third)).statusCode, 409)
    const type = await prisma.taskType.create({ data: { organizationId, projectId, boardId: s.board.id,
      role: 'epic', name: 'Epic', normalizedName: 'epic', icon: 'epic', position: 0 } })
    const scope = { organizationId, teamId: s.teamId, projectId, agentId: s.cto.id,
      userId: s.editor.id, taskId: task.id, triggerId: s.trigger.id }
    const chip = () => loadTaskTicketWork(prisma, { ...scope, viewerUserId: s.editor.id, isOrganizationAdmin: true })
    assert.equal((await chip()).startableAssignmentTriggers?.length, 1)
    assert.ok(await ticketStartSnapshot(prisma, scope))
    await prisma.task.update({ where: { id: task.id }, data: { status: 'done' } })
    assert.equal((await chip()).startableAssignmentTriggers, undefined, 'no Run now on an end column')
    await prisma.task.update({ where: { id: task.id }, data: { status: 'assigned', typeId: type.id } })
    assert.equal((await chip()).startableAssignmentTriggers, undefined)
    assert.equal(await ticketStartSnapshot(prisma, scope), null)
    assert.equal((await review()).statusCode, 404)
    assert.equal(await prisma.taskEvent.count({ where: { taskId: task.id } }), 0)
  })
})

dbTest('the app and paired MCP resolve the same eligible CTO without giving setup launch authority', async () => {
  await withRoutes(async ({ app, s, prisma, as }) => {
    await prisma.agentBinding.create({ data: { agentId: s.cto.id, channelId: s.room.id } })
    const directory = createUoaIdentityDirectory({ loadPage: async () => { throw new Error('Local team') } })
    for (const [actorId, role] of [[s.editor.id, 'admin'], [s.member.id, 'member']] as const) {
      as(actorId, [role])
      const response = await app.inject({ method: 'GET', url: '/api/v1/agents' })
      assert.equal(response.statusCode, 200, response.body)
      const picker = response.json().data.find((agent: { id: string }) => agent.id === s.cto.id)
      assert.ok(picker, role)
      const choices = await readMcpTaskAssignees(prisma, AuthorizedActionContextSchema.parse({
        actor: { actorId, actorType: 'user', roles: [role] },
        actionContext: { requestId: randomUUID() }, tenant: { organizationId: s.organization.id, teamId: s.teamId },
      }), directory)
      assert.deepEqual(choices.agents.find(agent => agent.id === s.cto.id), { id: picker.id, name: picker.name })
    }
  })
})

dbTest('Run now refuses an external ticket or a managed home board at the view, preview and snapshot', async () => {
  await withRoutes(async ({ app, as, prisma, s }) => {
    as(s.editor.id, ['owner'])
    const organizationId = s.organization.id
    const projectId = s.project.id
    const userId = s.editor.id
    const task = await prisma.task.create({ data: { organizationId, projectId, title: 'Native', assigneeAgentId: s.cto.id } })
    await prisma.agentTrigger.update({ where: { id: s.trigger.id },
      data: { config: { boardId: s.board.id, admission: 'manual' } } })
    const connection = await prisma.boardSourceConnection.create({ data: { organizationId, ownerUserId: userId,
      provider: 'linear', externalAccountId: randomUUID() } })
    const source = await prisma.boardSource.create({ data: { organizationId, projectId, provider: 'linear',
      createdByUserId: userId, connectionId: connection.id, name: 'External', container: {}, containerKey: randomUUID() } })
    const scope = { organizationId, teamId: s.teamId, projectId, agentId: s.cto.id,
      userId, taskId: task.id, triggerId: s.trigger.id }
    const review = () => app.inject({ method: 'POST',
      url: `/api/v1/tasks/${task.id}/work/start/${s.trigger.id}/confirmation` })
    assert.equal((await review()).statusCode, 200)
    const refused = async () => {
      assert.equal(await ticketStartSnapshot(prisma, scope), null)
      const chip = await loadTaskTicketWork(prisma, { ...scope, viewerUserId: userId, isOrganizationAdmin: true })
      assert.equal(chip.startableAssignmentTriggers, undefined)
      assert.equal((await review()).statusCode, 404)
    }
    await prisma.taskExternalLink.create({ data: { organizationId, taskId: task.id, sourceId: source.id,
      externalId: 'EXT', externalKey: 'EXT', externalUrl: 'https://example.test/EXT' } })
    await refused()
    await prisma.taskExternalLink.delete({ where: { taskId: task.id } })
    await prisma.board.update({ where: { id: s.board.id }, data: { managedSourceId: source.id } })
    await refused()
  })
})
