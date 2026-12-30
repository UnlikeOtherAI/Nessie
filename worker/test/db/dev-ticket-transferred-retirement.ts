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

/** Verifies archive-only retirement of a cross-machine transferred-PR predecessor
 * whose trigger authority rotated and whose archive state came from reconciler shutdown. */
export async function checkTransferredArchiveRetirement(
  ctx: BuiltinToolRuntimeContext, writer: TicketWriter, writerAt: Date,
  hostB: ReturnType<typeof createMockHost>, source: MockThread,
  tool: (name: string, args: object, routes?: WorkspaceReader) => Promise<unknown>,
  routes: WorkspaceReader,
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
  const updateRule = (next: Prisma.InputJsonObject) =>
    db.agentTrigger.update({ where: { id: work.triggerId! }, data: { config: next } })
  const oldId = randomUUID()
  const oldThread: MockThread = { ...source, threadId: randomUUID(), projectId: 'proj-b',
    latestRunId: randomUUID(), archived: true, settled: false, settledAt: undefined,
    pullRequests: [], worktreePath: '/wt/transferred-retired' }
  hostB.threads.set(oldThread.threadId, oldThread)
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
  const oldIntent = {
    ...writer.intent, grant: oldGrant, policy: oldPolicy, instanceId: envB.instanceId,
    environmentId: envB.id, t3ProjectId: 'proj-b', resumedRun: oldThread.latestRunId,
    transfer: { from: randomUUID(), head: 'a'.repeat(40), marker: oldId, number: 20 },
  } as Prisma.InputJsonValue
  const scope = { id: oldId, organizationId, teamId, projectId, taskId, agentId, requestKey: randomUUID() }
  await db.devThreadLink.create({ data: { ...scope, environmentId: envB.id, remoteProjectId: 'proj-b',
    threadId: oldThread.threadId, runId: run.id, requestDigest: 'old-xfer', role: 'implementer', state: 'closed',
    credentialDigest: 'cred-b', title: 'Transferred archived work', fencedAt: createdAt, organizeState: {
      archived: false, archivedAt: null, settled: false, settledAt: null,
      snoozed: false, snoozedUntil: null, group: null } } })
  await db.devTicketWriter.create({ data: { ...scope, workId, machineId: envB.machineId,
    sessionId: oldThread.threadId, source: 't3', assignmentRevision: writer.assignmentRevision,
    generation: writer.generation, branch: writer.branch, lastRunId: oldThread.latestRunId,
    worktree: oldThread.worktreePath, prNumber: 23, prHead: 'a'.repeat(40),
    shutdown: { archived: true, threadId: oldThread.threadId }, intent: oldIntent,
    createdAt, withdrawnAt: createdAt, releasedAt: createdAt } })

  const status = async () =>
    (await ticketReferences(ctx, { references: true })).sessions.find(s => s.sessionId === oldId)
  const settle = (readRoutes = routes) =>
    tool('dev_thread_organize', { sessionId: oldId, action: 'settle', retire: true }, readRoutes)
  const check = () => checkTicketSession(db, writer)
  const rotatedConfig = { ...origConfig, onAssignment: !origConfig.onAssignment }
  try {
    await db.task.update({ where: { id: taskId }, data: { status: 'review', assigneeAgentId: agentId,
      assigneeUserId: null } })
    await db.agentTicketWork.update({ where: { id: workId }, data: { lastPrState: 'MERGED' } })
    // Rotate trigger authority, then align the successor writer on host A to the new grant + transfer.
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
    await assert.rejects(settle())
    // 2. Wrong transfer PR number -> denied.
    await setSuccessor({ from: oldId, head: 'a'.repeat(40), marker: oldId, number: 20 }, 23)
    assert.equal(await status(), undefined)
    await assert.rejects(settle())
    // 3. Valid transfer, but missing shutdown receipt with stale organizeState.archived=false -> denied.
    await setSuccessor({ from: oldId, head: 'a'.repeat(40), marker: oldId, number: 23 }, 23)
    await db.devTicketWriter.update({ where: { id: oldId }, data: { shutdown: { archived: true, missing: true } } })
    assert.equal(await status(), undefined)
    await assert.rejects(settle())
    await db.devTicketWriter.update({ where: { id: oldId },
      data: { shutdown: { archived: true, threadId: oldThread.threadId } } })
    // 4. Predecessor Computer's toolGrant edited after launch -> denied.
    await db.toolGrant.update({ where: { id: grantB.id }, data: { updatedAt: new Date(+createdAt + 1_000) } })
    assert.equal(await status(), undefined)
    await assert.rejects(settle())
    await db.toolGrant.update({ where: { id: grantB.id }, data: { updatedAt: grantB.updatedAt } })
    // 5. Trigger launch revision not actually rotated -> denied.
    const curRev = (await db.agentTrigger.findUniqueOrThrow({ where: { id: work.triggerId } })).launchRevision
    await db.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { launchRevision: curRev } })
    assert.equal(await status(), undefined)
    await assert.rejects(settle())
    await db.agentTriggerDelivery.update({ where: { id: delivery.id },
      data: { launchRevision: delivery.launchRevision } })
    // 6. Trigger authority rotated again without a newer successor -> denied.
    await updateRule({ ...rotatedConfig, onAssignment: origConfig.onAssignment })
    assert.equal(await status(), undefined)
    await assert.rejects(settle())
    await updateRule(rotatedConfig)
    // 7. Open PR on predecessor (PR #24 is open in mock GitHub host):
    // verifyRetiredPulls must reject even when T3 reports empty pullRequests.
    await db.devTicketWriter.update({ where: { id: oldId }, data: { prNumber: 24 } })
    await setSuccessor({ from: oldId, head: 'a'.repeat(40), marker: oldId, number: 24 }, 24)
    await db.agentTicketWork.update({ where: { id: workId }, data: { lastPrState: 'OPEN' } })
    assert.doesNotMatch(await check(), /archived without settlement/)
    await assert.rejects(settle(), /linked pull/)
    // Restore closed PR #23 and MERGED state.
    await db.devTicketWriter.update({ where: { id: oldId }, data: { prNumber: 23 } })
    await setSuccessor({ from: oldId, head: 'a'.repeat(40), marker: oldId, number: 23 }, 23)
    await db.agentTicketWork.update({ where: { id: workId }, data: { lastPrState: 'MERGED' } })
    // 8. Reference inventory and session check surface archiveOnly without transcript or import read access.
    const view = await status()
    assert.ok(view?.archiveOnly && view.statusOnly && view.superseded && view.archived && !view.settled)
    assert.equal(view?.checkImports, false)
    assert.match(await check(), /archived without settlement/)
    for (const flags of [{}, { imports: true }, { mergedEvidence: true }]) {
      await assert.rejects(tool('dev_thread_read', { sessionId: oldId, ...flags }))
    }
    // 9. Dropping predecessor Computer route rejects cross-workspace settlement.
    await assert.rejects(settle(async w => (await routes(w)).filter(r => r.environmentId !== envB.id)))
    // 10. Happy path: settles on host B (unarchive -> settle -> archive) and clears checkTicketSession.
    await settle()
    const actions = hostB.calls.filter(c => c.tool === 't3_thread_organize' && c.args.threadId === oldThread.threadId)
    assert.deepEqual(actions.map(c => c.args.action), ['unarchive', 'settle', 'archive'])
    assert.ok(oldThread.archived && oldThread.settled)
    assert.equal((await status())?.settled, true)
    assert.doesNotMatch(await check(), /archived without settlement/)
  } finally {
    await db.toolGrant.update({ where: { id: grantB.id }, data: { updatedAt: grantB.updatedAt } })
    await updateRule(origConfig)
    await db.devTicketWriter.update({ where: { id: writer.id },
      data: { createdAt: writerAt, prNumber: origPrNumber, intent: origWriterIntent } })
    await db.agentTicketWork.update({ where: { id: workId }, data: { lastPrState: origLastPrState } })
    await db.task.update({ where: { id: taskId }, data: origTask })
    await db.devTicketWriter.deleteMany({ where: { id: oldId } })
    await db.devThreadLink.deleteMany({ where: { id: oldId } })
    hostB.threads.delete(oldThread.threadId)
  }
}
