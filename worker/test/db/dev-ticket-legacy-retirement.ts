import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DEV_T3_GRANT } from '@nessie/mcp-manage'
import { TicketTriggerDeliveryPayloadSchema } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { digest, type WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import type { TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { createMockHost, MockThread } from './dev-ticket-migration-host.js'
import { withPausedGoal } from './dev-ticket-move-guards.js'

export async function checkLegacyRetirement(ctx: BuiltinToolRuntimeContext, writer: TicketWriter, writerAt: Date,
  host: ReturnType<typeof createMockHost>, source: MockThread,
  tool: (name: string, args: object, routes?: WorkspaceReader) => Promise<unknown>,
  routes: WorkspaceReader, openBranch: (open: boolean) => void) {
  const db = ctx.prisma
  const { organizationId, projectId, taskId, teamId, agentId, workId, machineId } = writer
  const { instanceId, environmentId, t3ProjectId } = writer.intent
  const grant = await db.toolGrant.findFirstOrThrow({ where: { agentId, roleId: null,
    tool: { organizationId, mcpInstanceId: instanceId, toolId: `mcp:${instanceId}:${DEV_T3_GRANT.name}` } } })
  const { triggerId, threadId, startedByUserId } = await db.agentTicketWork.findUniqueOrThrow({ where: { id: workId } })
  assert.ok(triggerId && startedByUserId)
  const trigger = await db.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  const config = trigger.config as Prisma.InputJsonObject
  const updateRule = (next: Prisma.InputJsonObject) =>
    db.agentTrigger.update({ where: { id: triggerId }, data: { config: next } })
  const original = await db.devThreadLink.findUniqueOrThrow({ where: { id: writer.id } })
  // The settled sibling started one minute before the current writer.
  // Only the current writer can replace this archive in the negative cases.
  const deliveredAt = new Date(+writerAt - 90_000)
  const at = new Date(+writerAt - 30_000)
  const payload = TicketTriggerDeliveryPayloadSchema.parse({ taskId, workId, taskEventId: randomUUID(),
    eventType: 'column_entered', originKind: 'session', outcome: 'pickup', wakeReason: 'pickup' })
  const delivery = await db.agentTriggerDelivery.create({ data: { triggerId, createdAt: deliveredAt,
    deliveredAt, status: 'delivered', source: 'pickup', payload, dedupeKey: randomUUID() } })
  const { launchRevision } = delivery
  assert.equal(launchRevision, trigger.launchRevision)
  const revised = { ...config, instructions: { general: 'Check the replacement before settling.' } }
  assert.notEqual((await updateRule(revised)).launchRevision, launchRevision)
  const run = await db.run.create({ data: { agentId, threadId, ticketWorkId: workId, status: 'completed',
    createdAt: deliveredAt, triggerId, triggerDeliveryId: delivery.id } })
  const old: MockThread = { ...source, threadId: randomUUID(), latestRunId: randomUUID(), archived: true,
    pullRequests: [], worktreePath: '/wt/legacy-retired' }
  host.threads.set(old.threadId, old)
  const id = randomUUID()
  const scope = { id, organizationId, teamId, projectId, taskId, agentId, requestKey: randomUUID() }
  const fingerprint = digest([grant.id, grant.updatedAt.toISOString(), triggerId, launchRevision])
  const intent = { ...writer.intent, grant: fingerprint } as Prisma.InputJsonValue
  await db.devThreadLink.create({ data: { ...scope, environmentId, remoteProjectId: t3ProjectId,
    threadId: old.threadId, runId: run.id, requestDigest: 'old', role: 'implementer', state: 'closed',
    credentialDigest: original.credentialDigest, title: 'Archived work', fencedAt: at, organizeState: {
      archived: true, archivedAt: at.toISOString(), settled: false, settledAt: null,
      snoozed: false, snoozedUntil: null, group: null } } })
  await db.devTicketWriter.create({ data: { ...scope, workId, machineId, sessionId: old.threadId, source: 't3',
    assignmentRevision: writer.assignmentRevision, generation: writer.generation, branch: writer.branch,
    lastRunId: old.latestRunId, worktree: old.worktreePath, intent, createdAt: at, withdrawnAt: at, releasedAt: at } })
  const status = async () => (await ticketReferences(ctx, { references: true })).sessions.find(s => s.sessionId === id)
  const settle = (readRoutes = routes) =>
    tool('dev_thread_organize', { sessionId: id, action: 'settle', retire: true }, readRoutes)
  const check = () => checkTicketSession(db, writer)
  const denied = async () => {
    assert.equal(await status().catch((error: unknown) => {
      if (!(error instanceof Error && error.message === 'No access to this ticket session reference.')) throw error
      return undefined
    }), undefined)
    assert.doesNotMatch(await check(), /archived without settlement/)
    await assert.rejects(settle())
    assert.equal(old.settled, false)
  }
  await updateRule({ ...revised, onAssignment: !config.onAssignment })
  await denied()
  await updateRule(revised)
  await db.agentTriggerDelivery.update({ where: { id: delivery.id },
    data: { payload: { ...payload, taskId: randomUUID() } } })
  await denied()
  await db.agentTriggerDelivery.update({ where: { id: delivery.id },
    data: { payload: { ...payload, workId: randomUUID() } } })
  await denied()
  await db.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { payload } })
  await db.devThreadLink.update({ where: { id }, data: { credentialDigest: 'different' } })
  await denied()
  await db.devThreadLink.update({ where: { id }, data: { credentialDigest: original.credentialDigest } })
  await db.devTicketWriter.update({ where: { id }, data: { machineId: null } })
  await denied()
  await db.devTicketWriter.update({ where: { id }, data: { machineId } })
  await db.devTicketWriter.update({ where: { id }, data: { assignmentRevision: writer.assignmentRevision + 1 } })
  await denied()
  await db.devTicketWriter.update({ where: { id }, data: { assignmentRevision: writer.assignmentRevision } })
  await db.devTicketWriter.update({ where: { id }, data: { branch: 'another-branch' } })
  await denied()
  await db.devTicketWriter.update({ where: { id }, data: { branch: writer.branch } })
  await db.devThreadLink.update({ where: { id: writer.id }, data: { role: 'reviewer' } })
  await denied()
  // In the other ordering, a newer reviewer must not hide the qualifying
  // released implementer between the archive and the current writer.
  await db.devTicketWriter.update({ where: { id }, data: { createdAt: deliveredAt } })
  assert.equal((await status())?.archiveOnly, true)
  await db.devTicketWriter.update({ where: { id }, data: { createdAt: at } })
  await db.devThreadLink.update({ where: { id: writer.id }, data: { role: 'implementer' } })
  const restoreIntent = writer.intent as Prisma.InputJsonValue
  await db.devTicketWriter.update({ where: { id: writer.id }, data: {
    intent: { ...writer.intent, policy: 'different' } as Prisma.InputJsonValue } })
  await denied()
  await db.devTicketWriter.update({ where: { id: writer.id }, data: { intent: restoreIntent } })
  try {
    await db.toolGrant.update({ where: { id: grant.id }, data: { updatedAt: new Date(+grant.updatedAt + 1000) } })
    await denied()
  } finally {
    await db.toolGrant.update({ where: { id: grant.id }, data: { updatedAt: grant.updatedAt } })
  }
  assert.equal((await status())?.archiveOnly, true, 'the original requester still owns this personal assignment')
  await db.agentTicketWork.update({ where: { id: workId }, data: { startedByUserId: null } })
  await denied()
  await db.agentTicketWork.update({ where: { id: workId }, data: { startedByUserId } })
  const task = (data: Prisma.TaskUncheckedUpdateInput) => db.task.update({ where: { id: taskId }, data })
  await task({ assigneeAgentId: null, assigneeUserId: null })
  await denied()
  await task({ assigneeAgentId: agentId })
  await withPausedGoal(db, workId, denied)
  for (const gate of [{ hold: { agentId, runId: ctx.run.id, at: new Date().toISOString() } },
    { deliveryPolicy: { versionId: 'v', provider: 'codex', model: 'review' } }]) {
    await db.agentTicketWork.update({ where: { id: workId }, data: { deliveryReceipt: gate } })
    await denied()
  }
  await db.agentTicketWork.update({ where: { id: workId }, data: { deliveryReceipt: Prisma.DbNull } })
  const view = await status()
  assert.ok(view?.archiveOnly && view.statusOnly && view.superseded && view.archived && !view.settled)
  assert.deepEqual(view.referencedBy, [])
  assert.match(await check(), /archived without settlement/)
  for (const flags of [{}, { imports: true }, { mergedEvidence: true }]) {
    await assert.rejects(tool('dev_thread_read', { sessionId: id, ...flags }))
  }
  const forbiddenActions = async () => {
    for (const action of ['pin', 'unarchive', 'unsettle', 'settle', 'archive']) {
      await assert.rejects(tool('dev_thread_organize', { sessionId: id, action }))
    }
    await assert.rejects(tool('dev_thread_organize', { sessionId: id, action: 'snooze',
      snoozedUntil: new Date(Date.now() + 60_000).toISOString() }))
    await assert.rejects(tool('dev_thread_group', { sessionId: id, action: 'ungroup' }))
    await assert.rejects(tool('dev_thread_organize', { sessionId: id, action: 'reference', ticketId: randomUUID() }),
      /Ticket workspace or grant changed/)
  }
  await forbiddenActions()
  await task({ status: 'done' })
  await forbiddenActions()
  await denied()
  await task({ status: 'review' })
  await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: new Date() } })
  assert.match((await status())?.notice ?? '', /Await the open answer/)
  assert.doesNotMatch(await check(), /archived without settlement/)
  await assert.rejects(settle())
  await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: null } })
  old.pending = 1
  await assert.rejects(settle())
  old.pending = 0
  old.queued = true
  await assert.rejects(settle())
  old.queued = false
  old.pullRequests = [{ url: 'https://github.com/transferred/app/pull/24', state: 'open' }]
  await assert.rejects(settle())
  old.pullRequests = []
  openBranch(true)
  await assert.rejects(settle())
  openBranch(false)
  await assert.rejects(settle(async () => []))
  const writes = () => host.calls.filter(c =>
    c.tool === 't3_thread_organize' && c.args.threadId === old.threadId).length
  // When T3 already settled the thread, even a status refresh must have a
  // current route. Withdraw it between preflight and the locked recheck.
  old.settled = true
  let reads = 0
  await assert.rejects(settle((...args) => ++reads === 1 ? routes(...args) : Promise.resolve([])))
  assert.equal(reads, 2)
  assert.equal((await status())?.settled, false)
  old.settled = false
  assert.equal(writes(), 0)
  assert.equal(old.settled, false)
  await settle()
  await settle()
  assert.equal(writes(), 1)
  assert.equal((await status())?.settled, true)
  assert.doesNotMatch(await check(), /archived without settlement/)
  assert.equal(source.settled, false)
  await task({ assigneeAgentId: null, assigneeUserId: startedByUserId })
  await updateRule(config)
}
