import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { loadTaskTicketWork, ticketStartSnapshot } from '@nessie/team-admin'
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
    assert.equal(await prisma.taskEvent.count({ where: { taskId: ticketId, eventType: 'work_start_requested' } }), 0)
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
    const count = () => prisma.taskEvent.count({ where: { taskId: task.id, eventType: 'work_start_requested' } })
    const response = await review()
    assert.equal(response.statusCode, 200, response.body)
    const { confirmation, preview } = response.json().data
    assert.equal(preview.title, task.title)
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
    const second = await challenge()
    await prisma.taskEval.create({ data: { organizationId, taskId: task.id, sequence: 1, title: 'New Eval' } })
    assert.equal((await post(second)).statusCode, 409)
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
    await prisma.task.update({ where: { id: task.id }, data: { typeId: type.id } })
    assert.equal((await chip()).startableAssignmentTriggers, undefined)
    assert.equal(await ticketStartSnapshot(prisma, scope), null)
    assert.equal((await review()).statusCode, 404)
    assert.equal(await prisma.taskEvent.count({ where: { taskId: task.id } }), 0)
  })
})

dbTest('the app and paired MCP resolve the same eligible CTO without giving setup launch authority', async () => {
  await withRoutes(async ({ app, s, prisma, as }) => {
    as(s.editor.id, ['owner'])
    await prisma.agentBinding.create({ data: { agentId: s.cto.id, channelId: s.room.id } })
    const url = `/api/v1/tasks/projects/${s.project.id}/setup/read`
    const payload = { agentId: s.cto.id, boardId: s.board.id, columnIds: [s.doing.id] }
    const report = await app.inject({ method: 'POST', url, payload })
    assert.equal(report.statusCode, 200, report.body)
    const setup = report.json().data
    const directory = createUoaIdentityDirectory({ loadPage: async () => { throw new Error('Local team') } })
    const choices = await readMcpTaskAssignees(prisma, AuthorizedActionContextSchema.parse({
      actor: { actorId: s.editor.id, actorType: 'user', roles: ['owner'] },
      actionContext: { requestId: randomUUID() }, tenant: { organizationId: s.organization.id, teamId: s.teamId },
    }), directory)
    assert.deepEqual(setup.agent, choices.agents.find(agent => agent.id === s.cto.id))
    assert.equal(setup.board.id, s.board.id)
    assert.equal(setup.authorisedToLaunch, false)
    assert.equal(setup.reference, undefined)
    for (const wrong of [{ columnIds: [randomUUID()] }, { boardId: randomUUID() },
      { resume: { id: randomUUID(), version: 1 } }]) {
      assert.equal((await app.inject({ method: 'POST', url, payload: { ...payload, ...wrong } })).statusCode, 404)
    }
    as(s.outsider.id)
    assert.equal((await app.inject({ method: 'POST', url, payload })).statusCode, 404)
  })
})
