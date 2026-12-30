import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DEV_T3_GRANT, ticketLaunchGrants } from '@nessie/mcp-manage'
import { TicketTriggerDeliveryPayloadSchema } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { digest, type WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import type { TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { createMockHost, MockThread } from './dev-ticket-migration-host.js'

/** Verifies archive-only retirement of a cross-machine transferred-PR predecessor,
 * reopened superseded sessions observed after release, and unconfirmed transfer notices. */
export async function checkTransferredArchiveRetirement(
  ctx: BuiltinToolRuntimeContext, writer: TicketWriter, writerAt: Date,
  hostA: ReturnType<typeof createMockHost>, hostB: ReturnType<typeof createMockHost>, source: MockThread,
  tool: (name: string, args: object, routes?: WorkspaceReader) => Promise<unknown>,
  routes: WorkspaceReader, openBranch: (open: boolean) => void,
) {
  const db = ctx.prisma
  const { organizationId, projectId, taskId, teamId, agentId, workId } = writer
  const routeB = (await routes(writer)).find(r => r.environmentId !== writer.intent.environmentId)
  assert.ok(routeB, 'expected second Computer route for cross-machine transfer test')
  const envB = await db.devEnvironment.findUniqueOrThrow({ where: { id: routeB.environmentId } })
  assert.ok(envB.instanceId && envB.machineId)
  const grantB = await db.toolGrant.findFirstOrThrow({ where: { agentId, roleId: null,
    tool: { organizationId, mcpInstanceId: envB.instanceId, toolId: `mcp:${envB.instanceId}:${DEV_T3_GRANT.name}` } } })
  const work = await db.agentTicketWork.findUniqueOrThrow({ where: { id: workId } })
  assert.ok(work.triggerId && work.startedByUserId)
  const trigger = await db.agentTrigger.findUniqueOrThrow({ where: { id: work.triggerId } })
  const origConfig = trigger.config as Prisma.InputJsonObject
  const origTask = await db.task.findUniqueOrThrow({ where: { id: taskId },
    select: { status: true, assigneeAgentId: true, assigneeUserId: true } })
  const origWriterIntent = writer.intent as Prisma.InputJsonValue
  const origPrNumber = writer.prNumber
  const origLastPrState = work.lastPrState
  const origLink = await db.devThreadLink.findUniqueOrThrow({ where: { id: writer.id } })
  const updateRule = (next: Prisma.InputJsonObject) =>
    db.agentTrigger.update({ where: { id: work.triggerId! }, data: { config: next } })
  const oldId = randomUUID()
  const reopenedId = randomUUID()
  const cancelledId = randomUUID()
  const cancelledPriorRun = randomUUID()
  const cancelledTailRun = randomUUID()
  const oldThread: MockThread = { ...source, threadId: randomUUID(), projectId: 'proj-b',
    latestRunId: randomUUID(), archived: true, settled: false, settledAt: undefined,
    pullRequests: [], worktreePath: '/wt/transferred-retired' }
  const reopenedThread: MockThread = { ...source, threadId: randomUUID(), projectId: 'proj-a',
    latestRunId: randomUUID(), archived: false, settled: false, settledAt: undefined,
    pullRequests: [], worktreePath: '/wt/reopened-retired' }
  const cancelledThread: MockThread = { ...source, threadId: randomUUID(), projectId: 'proj-b',
    status: 'cancelled', activeRunId: null, latestRunId: cancelledTailRun, archived: true, settled: false,
    settledAt: undefined, pullRequests: [], worktreePath: '/wt/cancelled-retired', recentRuns: [
      { runId: cancelledTailRun, status: 'cancelled', startedAt: null },
      { runId: cancelledPriorRun, status: 'completed', startedAt: new Date(+writerAt - 30_000).toISOString() },
    ] }
  hostB.threads.set(oldThread.threadId, oldThread)
  hostA.threads.set(reopenedThread.threadId, reopenedThread)
  hostB.threads.set(cancelledThread.threadId, cancelledThread)
  const deliveredAt = new Date(Math.max(+grantB.updatedAt, +writerAt - 120_000))
  const createdAt = new Date(Math.max(+deliveredAt + 100, +writerAt - 20_000))
  const successorAt = new Date(Math.max(+createdAt + 100, +writerAt))
  const payload = TicketTriggerDeliveryPayloadSchema.parse({ taskId, workId, taskEventId: randomUUID(),
    eventType: 'column_entered', originKind: 'session', outcome: 'pickup', wakeReason: 'pickup' })
  const delivery = await db.agentTriggerDelivery.create({ data: { triggerId: work.triggerId,
    createdAt: deliveredAt, deliveredAt, status: 'delivered', source: 'pickup', payload, dedupeKey: randomUUID() } })
  const run = await db.run.create({ data: { agentId, threadId: work.threadId, ticketWorkId: workId,
    status: 'completed', createdAt: deliveredAt, triggerId: work.triggerId, triggerDeliveryId: delivery.id } })
  const oldPolicy = digest({ ...routeB, t3ProjectId: 'proj-b' })
  const oldGrant = (await ticketLaunchGrants(db, writer, envB.instanceId))!.current
  const baseOldIntent = {
    ...writer.intent, grant: oldGrant, policy: oldPolicy, instanceId: envB.instanceId,
    environmentId: envB.id, t3ProjectId: 'proj-b', resumedRun: oldThread.latestRunId,
    originalEnvironmentId: writer.intent.environmentId,
    transfer: { from: randomUUID(), head: 'a'.repeat(40), marker: oldId, number: 20 },
  }
  const scope = { id: oldId, organizationId, teamId, projectId, taskId, agentId, requestKey: randomUUID() }
  await db.devThreadLink.create({ data: { ...scope, environmentId: envB.id, remoteProjectId: 'proj-b',
    threadId: oldThread.threadId, runId: run.id, requestDigest: 'old-xfer', role: 'implementer', state: 'closed',
    credentialDigest: 'cred-b', title: 'Transferred archived work', fencedAt: createdAt,
    lastCheckedAt: new Date(+createdAt - 5_000), organizeState: {
      archived: false, archivedAt: null, settled: false, settledAt: null,
      snoozed: false, snoozedUntil: null, group: null } } })
  await db.devTicketWriter.create({ data: { ...scope, workId, machineId: envB.machineId,
    sessionId: oldThread.threadId, source: 't3', assignmentRevision: writer.assignmentRevision,
    generation: writer.generation, branch: writer.branch, lastRunId: oldThread.latestRunId,
    worktree: oldThread.worktreePath, prNumber: 23, prHead: 'a'.repeat(40), prAttemptAt: createdAt,
    shutdown: { archived: true, threadId: oldThread.threadId }, intent: baseOldIntent as Prisma.InputJsonValue,
    createdAt, withdrawnAt: createdAt, releasedAt: createdAt } })
  await db.devTicketTurn.create({ data: { writerId: oldId, requestKey: randomUUID(), digest: 'xfer-turn',
    runId: oldThread.latestRunId, receipt: { mode: 'transferred' } } })

  const status = async (id = oldId) =>
    (await ticketReferences(ctx, { references: true })).sessions.find(s => s.sessionId === id)
  const settle = (readRoutes = routes, id = oldId) =>
    tool('dev_thread_organize', { sessionId: id, action: 'settle', retire: true }, readRoutes)
  const check = () => checkTicketSession(db, writer)
  const rotatedConfig = { ...origConfig, onAssignment: !origConfig.onAssignment }
  try {
    await db.task.update({ where: { id: taskId }, data: { status: 'review', assigneeAgentId: agentId,
      assigneeUserId: null } })
    await db.agentTicketWork.update({ where: { id: workId }, data: { lastPrState: 'MERGED' } })
    await updateRule(rotatedConfig)
    const rotatedGrantA = (await ticketLaunchGrants(db, writer, writer.intent.instanceId))!.current
    const setSuccessor = (transfer?: { from: string; head: string; marker: string; number: number },
      prNumber = 23) => db.devTicketWriter.update({ where: { id: writer.id }, data: {
      createdAt: successorAt, prNumber,
      intent: { ...writer.intent, grant: rotatedGrantA, ...(transfer ? { transfer } : {}) } as Prisma.InputJsonValue,
    } })
    // 1. Missing transfer on successor -> denied.
    await setSuccessor(undefined, 23)
    assert.equal(await status(), undefined)
    await assert.rejects(settle(), /No authority over this archived session/)
    // 2. Wrong transfer PR number -> denied.
    await setSuccessor({ from: oldId, head: 'a'.repeat(40), marker: oldId, number: 20 }, 23)
    assert.equal(await status(), undefined)
    await assert.rejects(settle(), /No authority over this archived session/)
    // 3. Missing shutdown receipt with stale organizeState.archived=false -> denied.
    await setSuccessor({ from: oldId, head: 'a'.repeat(40), marker: oldId, number: 23 }, 23)
    await db.devTicketWriter.update({ where: { id: oldId }, data: { shutdown: { archived: true, missing: true } } })
    assert.equal(await status(), undefined)
    await assert.rejects(settle(), /No authority over this archived session/)
    await db.devTicketWriter.update({ where: { id: oldId },
      data: { shutdown: { archived: true, threadId: oldThread.threadId } } })
    // 4. Predecessor Computer's toolGrant edited after launch -> denied.
    await db.toolGrant.update({ where: { id: grantB.id }, data: { updatedAt: new Date(+createdAt + 1_000) } })
    assert.equal(await status(), undefined)
    await assert.rejects(settle(), /No authority over this archived session/)
    await db.toolGrant.update({ where: { id: grantB.id }, data: { updatedAt: grantB.updatedAt } })
    // 5. Unrotated trigger delivery (fresh delivery at current revision) -> denied.
    const unrotatedDelivery = await db.agentTriggerDelivery.create({ data: { triggerId: work.triggerId,
      createdAt: deliveredAt, deliveredAt, status: 'delivered', source: 'pickup', payload, dedupeKey: randomUUID() } })
    await db.run.update({ where: { id: run.id }, data: { triggerDeliveryId: unrotatedDelivery.id } })
    assert.equal(await status(), undefined)
    await assert.rejects(settle(), /No authority over this archived session/)
    await db.run.update({ where: { id: run.id }, data: { triggerDeliveryId: delivery.id } })
    // 6. Trigger rotated to a third distinct authority without a newer successor -> denied.
    await updateRule({ ...rotatedConfig, archiveTestVersion: 3 })
    assert.equal(await status(), undefined)
    await assert.rejects(settle(), /Ticket workspace or grant changed/)
    await updateRule(rotatedConfig)
    // 7. Repository mismatch on predecessor -> denied.
    await db.devTicketWriter.update({ where: { id: oldId }, data: { intent: { ...baseOldIntent,
      repository: { ...writer.intent.repository, repositoryId: '9999' } } as Prisma.InputJsonValue } })
    assert.equal(await status(), undefined)
    await assert.rejects(settle(), /Stale ticket writer|No authority over this archived session/)
    await db.devTicketWriter.update({ where: { id: oldId }, data: { intent: baseOldIntent as Prisma.InputJsonValue } })
    // 8. Done status, hold, and awaitingAnswerAt -> denied.
    await db.task.update({ where: { id: taskId }, data: { status: 'done' } })
    await assert.rejects(settle(), /No authority over this archived session/)
    await db.task.update({ where: { id: taskId }, data: { status: 'review' } })
    await db.agentTicketWork.update({ where: { id: workId },
      data: { deliveryReceipt: { hold: { agentId, runId: ctx.run.id, at: new Date().toISOString() } } } })
    await assert.rejects(settle(), /No authority over this archived session/)
    await db.agentTicketWork.update({ where: { id: workId }, data: { deliveryReceipt: Prisma.DbNull } })
    await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: new Date() } })
    await assert.rejects(settle(), /No access to this ticket session/)
    await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: null } })
    // 9. Open PR on predecessor (PR #24 is open in mock GitHub) and open branch PR -> rejected.
    await db.devTicketWriter.update({ where: { id: oldId }, data: { prNumber: 24 } })
    await setSuccessor({ from: oldId, head: 'a'.repeat(40), marker: oldId, number: 24 }, 24)
    await db.agentTicketWork.update({ where: { id: workId }, data: { lastPrState: 'OPEN' } })
    assert.doesNotMatch(await check(), /archived without settlement/)
    await assert.rejects(settle(), /linked pull/)
    await db.devTicketWriter.update({ where: { id: oldId }, data: { prNumber: 23 } })
    await setSuccessor({ from: oldId, head: 'a'.repeat(40), marker: oldId, number: 23 }, 23)
    await db.agentTicketWork.update({ where: { id: workId }, data: { lastPrState: null } })
    assert.doesNotMatch(await check(), /archived without settlement/)
    await db.agentTicketWork.update({ where: { id: workId }, data: { lastPrState: 'MERGED' } })
    openBranch(true)
    await assert.rejects(settle(), /linked pull/)
    openBranch(false)
    // 10. Reference inventory surfaces archiveOnly + unconfirmedEarlierTransfers; reads and other actions denied.
    const view = await status()
    assert.ok(view?.archiveOnly && view.statusOnly && view.superseded && view.archived && !view.settled)
    assert.equal(view?.checkImports, false)
    assert.equal(view?.unconfirmedEarlierTransfers, true)
    assert.match(view?.notice ?? '', /Earlier transfer sources/)
    assert.match(await check(), /archived without settlement/)
    for (const flags of [{}, { imports: true }, { mergedEvidence: true }, { transfers: true }, { pullRequest: true }]) {
      await assert.rejects(tool('dev_thread_read', { sessionId: oldId, ...flags }),
        /Ticket workspace or grant changed|No access/)
    }
    for (const action of ['pin', 'unarchive', 'unsettle', 'settle', 'archive']) {
      await assert.rejects(tool('dev_thread_organize', { sessionId: oldId, action }),
        /No access to this ticket session/)
    }
    await assert.rejects(tool('dev_thread_organize', { sessionId: oldId, action: 'snooze',
      snoozedUntil: new Date(Date.now() + 60_000).toISOString() }), /No access to this ticket session/)
    await assert.rejects(tool('dev_thread_group', { sessionId: oldId, action: 'ungroup' }),
      /No access to this ticket session/)
    await assert.rejects(tool('dev_thread_organize', { sessionId: oldId, action: 'reference', ticketId: randomUUID() }),
      /Ticket workspace or grant changed/)
    // 11. Second Computer route withdrawn between preflight and locked recheck -> rejected.
    let reads = 0
    await assert.rejects(settle(async w => {
      const all = await routes(w)
      return ++reads >= 4 ? all.filter(r => r.environmentId !== envB.id) : all
    }), /Ticket workspace or grant changed/)
    assert.ok(reads >= 4)
    // 12. Happy path (with prAttemptAt set like a Nessie-published PR): settles on host B and surfaces transfer notice.
    const res = await settle() as Record<string, unknown>
    assert.equal(res.settled, true)
    assert.equal(res.archived, true)
    assert.equal(res.unconfirmedEarlierTransfers, true)
    assert.match(String(res.notice ?? ''), /Earlier transfer sources/)
    const actions = hostB.calls.filter(c => c.tool === 't3_thread_organize' && c.args.threadId === oldThread.threadId)
    assert.deepEqual(actions.map(c => c.args.action), ['unarchive', 'settle', 'archive'])
    assert.ok(oldThread.archived && oldThread.settled)
    assert.equal((await status())?.settled, true)
    assert.doesNotMatch(await check(), /archived without settlement/)
    // 13. Reopened superseded session observed after release: not forced into archive retirement, settles ordinarily.
    const reopenedScope = { id: reopenedId, organizationId, teamId, projectId, taskId, agentId,
      requestKey: randomUUID() }
    await db.devThreadLink.create({ data: { ...reopenedScope, environmentId: origLink.environmentId,
      remoteProjectId: origLink.remoteProjectId, threadId: reopenedThread.threadId, runId: origLink.runId,
      requestDigest: 'reopened', role: 'implementer', state: 'closed', credentialDigest: origLink.credentialDigest,
      title: 'Reopened superseded work', fencedAt: createdAt, lastCheckedAt: new Date(+createdAt + 500),
      organizeState: { archived: false, archivedAt: null, settled: false, settledAt: null,
        snoozed: false, snoozedUntil: null, group: null } } })
    await db.devTicketWriter.create({ data: { ...reopenedScope, workId, machineId: writer.machineId,
      sessionId: reopenedThread.threadId, source: 't3', assignmentRevision: writer.assignmentRevision,
      generation: writer.generation, branch: writer.branch, lastRunId: reopenedThread.latestRunId,
      worktree: reopenedThread.worktreePath, shutdown: { archived: true, threadId: reopenedThread.threadId },
      intent: { ...writer.intent, grant: rotatedGrantA } as Prisma.InputJsonValue,
      createdAt, withdrawnAt: createdAt, releasedAt: createdAt } })
    assert.equal((await status(reopenedId))?.archived, false)
    assert.doesNotMatch(await check(), /archived without settlement/)
    await settle(routes, reopenedId)
    const reopenedActions = hostA.calls.filter(c =>
      c.tool === 't3_thread_organize' && c.args.threadId === reopenedThread.threadId)
    assert.deepEqual(reopenedActions.map(c => c.args.action), ['settle'])
    assert.ok(reopenedThread.settled && !reopenedThread.archived)
    // 14. Archived transferred-PR predecessor whose latest queued run was cancelled before starting:
    // fails closed if the cancelled run started or another run is queued, otherwise settles & re-archives.
    const cancelledScope = { id: cancelledId, organizationId, teamId, projectId, taskId, agentId,
      requestKey: randomUUID() }
    const cancelledIntent = { ...baseOldIntent, resumedRun: cancelledPriorRun,
      transfer: { from: randomUUID(), head: 'a'.repeat(40), marker: cancelledId, number: 20 } }
    await db.devThreadLink.create({ data: { ...cancelledScope, environmentId: envB.id, remoteProjectId: 'proj-b',
      threadId: cancelledThread.threadId, runId: run.id, requestDigest: 'cancelled-xfer', role: 'implementer',
      state: 'closed', credentialDigest: 'cred-b', title: 'Cancelled archived work', fencedAt: createdAt,
      lastCheckedAt: new Date(+createdAt - 5_000), organizeState: {
        archived: true, archivedAt: createdAt.toISOString(), settled: false, settledAt: null,
        snoozed: false, snoozedUntil: null, group: null } } })
    await db.devTicketWriter.create({ data: { ...cancelledScope, workId, machineId: envB.machineId,
      sessionId: cancelledThread.threadId, source: 't3', assignmentRevision: writer.assignmentRevision,
      generation: writer.generation, branch: writer.branch, lastRunId: cancelledPriorRun,
      worktree: cancelledThread.worktreePath, prNumber: 23, prHead: 'a'.repeat(40), prAttemptAt: createdAt,
      shutdown: { archived: true, threadId: cancelledThread.threadId },
      intent: cancelledIntent as Prisma.InputJsonValue,
      createdAt, withdrawnAt: createdAt, releasedAt: createdAt } })
    await setSuccessor({ from: cancelledId, head: 'a'.repeat(40), marker: cancelledId, number: 23 }, 23)
    cancelledThread.recentRuns = [
      { runId: cancelledTailRun, status: 'cancelled', startedAt: createdAt.toISOString() },
      { runId: cancelledPriorRun, status: 'completed', startedAt: new Date(+writerAt - 30_000).toISOString() },
    ]
    await assert.rejects(settle(routes, cancelledId), /Check the superseded session/)
    cancelledThread.recentRuns = [
      { runId: cancelledTailRun, status: 'cancelled', startedAt: null },
      { runId: randomUUID(), status: 'queued', startedAt: null },
      { runId: cancelledPriorRun, status: 'completed', startedAt: new Date(+writerAt - 30_000).toISOString() },
    ]
    await assert.rejects(settle(routes, cancelledId), /Check the superseded session/)
    cancelledThread.recentRuns = [
      { runId: cancelledTailRun, status: 'cancelled', startedAt: null },
      { runId: cancelledPriorRun, status: 'completed', startedAt: new Date(+writerAt - 30_000).toISOString() },
    ]
    const cancelledRes = await settle(routes, cancelledId) as Record<string, unknown>
    assert.equal(cancelledRes.settled, true)
    assert.equal(cancelledRes.archived, true)
    const cancelledActions = hostB.calls.filter(c =>
      c.tool === 't3_thread_organize' && c.args.threadId === cancelledThread.threadId)
    assert.deepEqual(cancelledActions.map(c => c.args.action), ['unarchive', 'settle', 'archive'])
    assert.ok(cancelledThread.archived && cancelledThread.settled)
    // Also verify when the predecessor's recorded lastRunId is itself the unstarted cancelled run.
    cancelledThread.settled = false
    cancelledThread.settledAt = undefined
    await db.devTicketWriter.update({ where: { id: cancelledId }, data: { lastRunId: cancelledTailRun } })
    await db.devThreadLink.update({ where: { id: cancelledId }, data: { organizeState: {
      archived: true, archivedAt: createdAt.toISOString(), settled: false, settledAt: null,
      snoozed: false, snoozedUntil: null, group: null } } })
    const directRes = await settle(routes, cancelledId) as Record<string, unknown>
    assert.equal(directRes.settled, true)
    assert.equal(directRes.archived, true)
    assert.ok(cancelledThread.archived && cancelledThread.settled)
  } finally {
    openBranch(false)
    await db.toolGrant.update({ where: { id: grantB.id }, data: { updatedAt: grantB.updatedAt } })
    await updateRule(origConfig)
    await db.devTicketWriter.update({ where: { id: writer.id },
      data: { createdAt: writerAt, prNumber: origPrNumber, intent: origWriterIntent } })
    await db.agentTicketWork.update({ where: { id: workId },
      data: { lastPrState: origLastPrState, deliveryReceipt: Prisma.DbNull, awaitingAnswerAt: null } })
    await db.task.update({ where: { id: taskId }, data: origTask })
    await db.devTicketTurn.deleteMany({ where: { writerId: { in: [oldId, cancelledId] } } })
    await db.devTicketWriter.deleteMany({ where: { id: { in: [oldId, reopenedId, cancelledId] } } })
    await db.devThreadLink.deleteMany({ where: { id: { in: [oldId, reopenedId, cancelledId] } } })
    hostB.threads.delete(oldThread.threadId)
    hostA.threads.delete(reopenedThread.threadId)
    hostB.threads.delete(cancelledThread.threadId)
  }
}
