import assert from 'node:assert/strict'
import test from 'node:test'
import { requireSyntheticReminderEnvironment } from './fixtures/reminder-proof-environment.js'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { startRoomHarness } from '../../worker/test/db/room-run-harness.js'
import { localFixtureAdmission } from '../../worker/test-harness/local-human-authority.js'
import { sweepDueAgentReminders } from '../../worker/src/control/agent-reminder-fire.js'

test('ticket reminder uses its retained claimant and current board scope for protected ticket reads', async t => {
  requireSyntheticReminderEnvironment()
  const worker = await startRoomHarness()
  const { seedTicketWork, newTask, move, drainTicketJobs, finishRuns, ticketWorkToolContext } =
    await import('../../worker/test/db/ticket-work-fixture.js')
  const { registerTaskRoutes } = await import('../src/routes/tasks.js')
  const { executeBuiltinTool } = await import('../../worker/src/run/tools.js')
  const prisma = worker.prisma
  const s = await seedTicketWork(prisma)
  t.after(async () => {
    await s.cleanup()
    await worker.close()
  })
  const task = await newTask(prisma, s, { detail: 'Synthetic original ticket detail' })
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, new Set())
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  const parent = await prisma.run.findFirstOrThrow({ where: { threadId: work.threadId } })
  await finishRuns(prisma, work.threadId)
  const ctx = ticketWorkToolContext(prisma, s, work)
  const runtime = { ...ctx, run: { ...ctx.run, id: parent.id } }
  const drafted = await executeBuiltinTool('check_back_in', { minutes: 5, note: 'Check the ticket receipt' }, runtime)
  assert.equal(drafted.success, true, drafted.output)
  const reminder = await prisma.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
  await prisma.agentReminder.update({ where: { id: reminder.id }, data: { dueAt: new Date(Date.now() - 1_000) } })
  await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
  const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: 'reminder:' + reminder.id } },
  })
  assert.equal(receipt.source, 'reminder')
  const run = await prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: receipt.id, status: 'pending' } })
  const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: run.id } } })
  const queued = RunExecuteJobPayloadSchema.parse(job.payload)
  assert.equal(queued.actorContext.actionContext.ticketWorkId, work.id)
  assert.equal(queued.actorContext.actionContext.authorizerOrigin?.userId, s.editorId)
  assert.equal(queued.actorContext.actionContext.effectiveUserId, undefined)

  const permitted = 'SYNTHETIC_TICKET_LIVE_SOURCE_B128'
  const restricted = 'SYNTHETIC_OTHER_BOARD_SECRET_B128'
  await prisma.task.update({ where: { id: task.id }, data: { detail: permitted } })
  const otherProject = await prisma.project.create({ data: {
    organizationId: s.organizationId, teamId: s.teamId, visibility: 'protected', name: 'Synthetic restricted project',
  } })
  const otherTicket = await prisma.task.create({ data: { organizationId: s.organizationId,
    projectId: otherProject.id, title: 'Synthetic restricted ticket', detail: restricted } })
  const [{ default: Fastify }, { createServerContext }, { registerGlobalAuthHook }, { issueRefreshToken }] =
    await Promise.all([import('fastify'), import('../src/lib/server-context.js'),
      import('../src/lib/global-auth-hook.js'), import('../src/services/refresh-token-issuance.js')])
  const server = createServerContext()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await server.disconnectPrismaClient()
  })
  registerGlobalAuthHook(app, server)
  let observedRequestId: string | undefined
  app.addHook('preHandler', async request => {
    assert.equal(request.actorContext?.actor.actorType, 'user')
    assert.equal(request.actorContext?.actor.actorId, s.editorId)
    assert.equal(request.actorContext?.tenant.teamId, s.teamId)
    observedRequestId = request.actorContext?.actionContext.requestId
  })
  registerTaskRoutes(app, server)
  const session = { userId: s.editorId, organizationId: s.organizationId, projectId: s.projectId,
    teamId: s.teamId, providerId: 'local', providerType: 'local-bootstrap' as const }
  const issued = await server.buildSessionForUser({ ...session, roles: ['member'] })
  await issueRefreshToken(prisma, { ...session, sessionId: issued.sessionId, ttlSeconds: 3600 })
  const read = async (id: string) => {
    observedRequestId = undefined
    const response = await app.inject({ method: 'GET', url: '/api/v1/tasks/' + id,
      headers: { authorization: 'Bearer ' + issued.token } })
    assert.ok(observedRequestId, 'authenticated task handler observation')
    return { status: response.statusCode, body: response.body, requestId: observedRequestId }
  }
  const apiAllowed = await read(task.id)
  const apiDenied = await read(otherTicket.id)
  assert.equal(apiAllowed.status, 200, apiAllowed.body)
  assert.ok(apiAllowed.body.includes(permitted))
  assert.equal(apiDenied.status, 404, apiDenied.body)
  assert.ok(!apiDenied.body.includes(restricted))

  const result = await worker.execute(run.id, 'The synthetic ticket reminder completed.', 'completed', [],
    [[{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['ticket_read'] } }], [
      { toolName: 'ticket_read', arguments: { ticketId: task.id } },
      { toolName: 'ticket_read', arguments: { ticketId: otherTicket.id } },
    ]])
  assert.ok(result.sent.includes('Detail (Markdown): ' + permitted),
    'current ticket bytes never reached the loopback provider')
  assert.ok(!result.sent.includes(restricted), 'a restricted ticket body reached the loopback provider')
  const deniedByScope = /only on the project|Ticket not found|outside the selected team|limited to its assigned ticket/i
  assert.ok(deniedByScope.test(result.sent), 'ticket tool did not refuse the unrelated resource')
  assert.equal(result.posted.agentId, s.agentId)
  console.log(JSON.stringify({ section: 'ticket-reminder-protected-ticket-read',
    API: { principalKind: 'user', principal: s.editorId, teamId: s.teamId,
      allowed: { status: apiAllowed.status, ticketId: task.id, requestId: apiAllowed.requestId },
      denied: { status: apiDenied.status, ticketId: otherTicket.id, requestId: apiDenied.requestId } },
    worker: { principalKind: 'agent', principal: s.agentId, originalSponsor: s.editorId, teamId: s.teamId,
      workId: work.id, boardTriggerId: s.triggerId, occurrence: receipt.id, runId: run.id, jobId: job.id,
      allowedLiveBodyObserved: true, restrictedBodyObserved: false, responseId: result.posted.id,
      providerRequests: result.requests.length },
    comparator: 'Authenticated local editor versus the team agent claiming the original work record.' }))
})
