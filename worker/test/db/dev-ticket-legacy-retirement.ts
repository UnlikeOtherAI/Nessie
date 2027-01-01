import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DEV_T3_GRANT } from '@nessie/mcp-manage'
import { TicketTriggerDeliveryPayloadSchema } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { LEGACY_IDLE_REVIEW_CHECK_NOTE, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE } from '@nessie/team-admin'
import { describeWakeEvent } from '../../src/control/ticket-work-events.js'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { dispatchRetirement } from '../../src/run/dev-ticket-retirement-step.js'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { digest, type WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import type { TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { createMockHost, MockThread } from './dev-ticket-migration-host.js'
import { withPausedGoal } from './dev-ticket-move-guards.js'
import { checkTransferredArchiveRetirement } from './dev-ticket-transferred-retirement.js'

export async function checkRetiredSessions(ctx: BuiltinToolRuntimeContext, writer: TicketWriter,
  a: ReturnType<typeof createMockHost>, source: MockThread,
  tool: (name: string, args: object, routes?: WorkspaceReader) => Promise<unknown>,
  routes: WorkspaceReader, openBranch: (open: boolean) => void, link: (n: number) => { url: string },
  b: ReturnType<typeof createMockHost>, setMarker: (value: string | null) => void) {
  const db = ctx.prisma
  const { organizationId, projectId, taskId, teamId, agentId, workId, id: sessionId } = writer
  const { environmentId } = writer.intent
  const original = await db.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
  const earlier: MockThread = { ...source, threadId: randomUUID(), archived: true, pending: 0,
    worktreePath: '/wt/retired', pullRequests: [{ ...link(23), state: 'open' }] }
  a.threads.set(earlier.threadId, earlier)
  const retiredId = randomUUID()
  const requestKey = randomUUID()
  const { createdAt: writerAt } = await db.devTicketWriter.findUniqueOrThrow({
    where: { id: sessionId }, select: { createdAt: true } })
  const at = new Date(+writerAt - 60_000)
  const info = { id: retiredId, organizationId, teamId, projectId, taskId, agentId, requestKey }
  await db.devThreadLink.create({ data: { ...info, environmentId, remoteProjectId: 'proj-a', requestDigest: 'old',
    threadId: earlier.threadId, runId: ctx.run.id, role: 'implementer', state: 'closed', title: 'Earlier work',
    credentialDigest: original.credentialDigest, fencedAt: at, organizeState: {
      archived: true, archivedAt: at.toISOString(), settled: false, settledAt: null,
      snoozed: false, snoozedUntil: null, group: null } } })
  await db.devTicketWriter.create({ data: { ...info, workId, machineId: writer.machineId,
    assignmentRevision: writer.assignmentRevision, generation: writer.generation, source: 't3',
    sessionId: earlier.threadId, branch: writer.branch, worktree: earlier.worktreePath, lastRunId: earlier.latestRunId,
    intent: writer.intent as Prisma.InputJsonValue, createdAt: at, withdrawnAt: at, releasedAt: at } })
  const oldStatus = async () => (await ticketReferences(ctx, { references: true }))
    .sessions.find(s => s.sessionId === retiredId)
  const oldCheck = () => checkTicketSession(db, writer)
  assert.match(await oldCheck(), /archived without settlement/)
  const entry = await oldStatus()
  assert.ok(entry?.archived && entry.superseded && entry.settled === false)
  const settle = () => tool('dev_thread_organize', { sessionId: retiredId, action: 'settle', retire: true })
  await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: new Date() } })
  await assert.rejects(settle())
  await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: null } })
  earlier.pending = 1
  await assert.rejects(settle())
  earlier.pending = 0
  earlier.queued = true
  await assert.rejects(settle())
  earlier.queued = false
  earlier.pullRequests = [{ ...link(24), state: 'closed' }]
  await assert.rejects(settle(), /linked pull/)
  earlier.pullRequests = [{ ...link(23), state: 'open' }]
  assert.equal(earlier.settled, false)
  const reservations: unknown[] = []
  earlier.beforeOrganize = async () => {
    // Use a different connection to confirm the reservation was already committed.
    const saved = await db.devTicketWriter.findUniqueOrThrow({ where: { id: retiredId } })
    reservations.push(((saved.intent as Prisma.JsonObject).archiveRetirement as Prisma.JsonObject)?.step)
  }
  earlier.dropAction = 'unarchive'
  await assert.rejects(settle(), /may still have gone through/)
  delete earlier.dropAction
  assert.deepEqual(reservations, ['unarchive'])
  assert.ok(earlier.archived && !earlier.settled)
  assert.match(await oldCheck(), /archived without settlement/, 'unconfirmed unarchive stays actionable until checked')
  await assert.rejects(settle(), /reversed/)
  assert.deepEqual(reservations, ['unarchive'], 'never repeat an unconfirmed unarchive automatically')
  const escalated = await db.devTicketWriter.findUniqueOrThrow({ where: { id: retiredId } })
  assert.ok(((escalated.intent as Prisma.JsonObject).archiveRetirement as Prisma.JsonObject)?.ownerCheckAt)
  assert.doesNotMatch(await oldCheck(), /archived without settlement/, 'owner-escalated reversal stops nagging settle')
  for (const automaticCheck of [true, false]) {
    const reminder = await db.agentReminder.create({ data: { agentId, workId, threadId: ctx.run.threadId,
      automaticCheck, note: LEGACY_IDLE_REVIEW_CHECK_NOTE, dueAt: at, firedAt: at, status: 'fired' } })
    const wake = await describeWakeEvent(db, { organizationId, projectId, taskId, at, reason: 'reminder',
      source: { kind: 'reminder', reminderId: reminder.id }, untrusted: false, machineLess: false })
    const expected = automaticCheck ? TICKET_WORK_IDLE_REVIEW_CHECK_NOTE : LEGACY_IDLE_REVIEW_CHECK_NOTE
    assert.equal(wake.summary, 'reminder, ' + expected)
    assert.ok(wake.text.includes(expected))
    assert.match(wake.text, automaticCheck ? /Nessie scheduled this automatic check/ : /The reminder you set/)
    if (automaticCheck) assert.doesNotMatch(wake.text, /coding session settled/)
    assert.match(wake.text, /awaits owner confirmation/)
    assert.match(wake.text, /Do not retry retirement/)
    assert.match(wake.text, /Only after the owner confirms it is settled and archived, use dev_thread_organize/)
  }
  const beforeHold = await db.agentTicketWork.findUniqueOrThrow({ where: { id: workId } })
  try {
    await db.agentTicketWork.update({ where: { id: workId },
      data: { deliveryReceipt: { hold: { agentId, runId: ctx.run.id, at: at.toISOString() } } } })
    assert.doesNotMatch(await oldCheck(), /awaits owner confirmation/)
  } finally {
    await db.agentTicketWork.update({ where: { id: workId },
      data: { deliveryReceipt: beforeHold.deliveryReceipt ?? Prisma.DbNull } })
  }
  const escalatedStatus = await oldStatus()
  assert.equal(escalatedStatus?.retirementOwnerCheck, true)
  assert.match(escalatedStatus?.notice ?? '', /do not retry settle/)
  earlier.archived = false
  earlier.loseSettle = true
  earlier.refuseArchive = true
  await assert.rejects(settle(), /may still have gone through/)
  assert.deepEqual(reservations, ['unarchive', 'settle', 'archive'])
  const advanced = await db.devTicketWriter.findUniqueOrThrow({ where: { id: retiredId } })
  assert.equal(((advanced.intent as Prisma.JsonObject).archiveRetirement as Prisma.JsonObject)?.ownerCheckAt, undefined)
  assert.ok(earlier.settled && !earlier.archived)
  delete earlier.loseSettle
  delete earlier.refuseArchive
  earlier.settled = false
  delete earlier.settledAt
  await assert.rejects(settle(), /reversed/)
  assert.equal(earlier.settled, false, 'never settle again after an owner reopens the session')
  assert.equal((await oldStatus())?.retirementOwnerCheck, true)
  await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: new Date() } })
  assert.match((await oldStatus())?.notice ?? '', /Wait for the open answer/)
  await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: null } })
  // The owner finishes the work. Only a readback is due now.
  earlier.archived = true
  earlier.settled = true
  earlier.settledAt = new Date().toISOString()
  await settle()
  await settle()
  const actions = a.calls.filter(c => c.tool === 't3_thread_organize' && c.args.threadId === earlier.threadId)
  assert.deepEqual(actions.map(c => c.args.action), ['unarchive', 'settle', 'archive'])
  assert.ok(earlier.archived && earlier.settled)
  assert.equal((await oldStatus())?.settled, true)
  assert.doesNotMatch(await oldCheck(), /archived without settlement|awaits owner confirmation/)
  let undone = 0
  await assert.rejects(dispatchRetirement(db, 'settle', async () => { throw new Error('pre-dispatch') },
    async () => { undone += 1 }), /pre-dispatch/)
  assert.equal(undone, 1, 'pre-dispatch failure releases reservation')
  const readOnlyLink = await db.devThreadLink.findUniqueOrThrow({ where: { id: retiredId } })
  const readOnlyPage = await a.client.read(earlier.threadId, { limit: 1 })
  await assert.rejects(dispatchRetirement(db, 'settle', async () => ({
    client: a.client, link: readOnlyLink, page: { ...readOnlyPage, thread: { ...readOnlyPage.thread, readOnly: true } },
  }), async () => { undone += 1 }), /too low/)
  assert.equal(undone, 1, 'explicit refusal rethrows without releasing reservation')
  const expiredDb = { $transaction: async (fn: (tx: never) => Promise<unknown>) => {
    await fn({} as never); throw new Error('Transaction already closed')
  } } as unknown as typeof db
  const okClient = { organizeThread: async () => ({ sequence: 1 }) } as unknown as typeof a.client
  assert.equal(await dispatchRetirement(expiredDb, 'settle', async () => ({
    client: okClient, link: readOnlyLink, page: readOnlyPage,
  }), async () => { undone += 1 }), 'unknown', 'post-dispatch transaction expiry returns unknown')
  assert.equal(undone, 1, 'post-dispatch transaction expiry preserves reservation')
  await checkLegacyRetirement(ctx, writer, writerAt, retiredId, a, source, tool, routes, openBranch)
  await checkTransferredArchiveRetirement(ctx, writer, writerAt, a, b, source, tool, routes, openBranch, setMarker)
}

async function checkLegacyRetirement(ctx: BuiltinToolRuntimeContext, writer: TicketWriter, writerAt: Date,
  sibling: string, host: ReturnType<typeof createMockHost>, source: MockThread,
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
  old.pinned = true
  await assert.rejects(settle())
  old.pinned = false
  old.pullRequests = [{ url: 'https://github.com/transferred/app/pull/23', state: 'open' }]
  old.disconnectAfter = 'unarchive'
  await assert.rejects(settle())
  assert.equal(old.archived, false)
  assert.equal(writes(), 1)
  host.setOffline(false)
  delete old.disconnectAfter
  // T3 omits a stale link after it synchronizes the already merged PR.
  old.pullRequests = []
  assert.equal((await status())?.retirementPending, true)
  assert.match(await check(), /archived without settlement/)
  await assert.rejects(tool('dev_thread_read', { sessionId: id }))
  await forbiddenActions()
  old.pullRequests = [{ url: 'https://github.com/transferred/app/pull/24', state: 'open' }]
  await assert.rejects(settle(), /linked pull/)
  old.pullRequests = []
  const originalRun = old.latestRunId
  old.latestRunId = randomUUID()
  await assert.rejects(settle())
  old.latestRunId = originalRun
  old.queued = true
  await assert.rejects(settle())
  old.queued = false
  openBranch(true)
  await assert.rejects(settle())
  openBranch(false)
  await withPausedGoal(db, workId, () => assert.rejects(settle()))
  assert.equal(writes(), 1, 'an interrupted cleanup must check authority before resuming')
  old.loseSettle = 'disconnect'
  await assert.rejects(settle())
  assert.equal(old.settled, true)
  assert.equal(old.archived, false)
  host.setOffline(false)
  delete old.loseSettle
  const receipt = old.settledAt
  assert.ok(receipt)
  old.settled = false
  delete old.settledAt
  await assert.rejects(settle(), /reversed/)
  assert.equal(writes(), 2, 'never retry an ambiguous settlement after someone reopens the session')
  old.settled = true
  old.settledAt = receipt
  old.background = true
  await assert.rejects(settle())
  old.background = false
  assert.equal(writes(), 2, 'never archive over a new background task')
  old.disconnectAfter = 'archive'
  await assert.rejects(settle())
  assert.ok(old.archived && old.settled)
  host.setOffline(false)
  delete old.disconnectAfter
  // A different eligible replacement provides exactly the same authority.
  const current = await db.devTicketWriter.findUniqueOrThrow({ where: { id: sibling } })
  await db.devTicketWriter.update({ where: { id: sibling }, data: { createdAt: new Date(+writerAt + 1_000) } })
  await settle()
  await db.devTicketWriter.update({ where: { id: sibling }, data: { createdAt: current.createdAt } })
  await settle()
  assert.deepEqual(host.calls.filter(c => c.tool === 't3_thread_organize' && c.args.threadId === old.threadId)
    .map(c => c.args.action), ['unarchive', 'settle', 'archive'])
  assert.ok(!(await status())?.retirementPending)
  assert.equal((await status())?.archived, true)
  assert.equal((await status())?.settled, true)
  assert.doesNotMatch(await check(), /archived without settlement/)
  assert.equal(source.settled, false)
  await task({ assigneeAgentId: null, assigneeUserId: startedByUserId })
  await updateRule(config)
}
