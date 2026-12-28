import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DEV_T3_GRANT } from '@nessie/mcp-manage'
import type { Prisma } from '@prisma/client'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { digest } from '../../src/run/dev-ticket-workspace.js'
import type { TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { createMockHost, MockThread } from './dev-ticket-migration-host.js'

export async function checkLegacyRetirement(ctx: BuiltinToolRuntimeContext, writer: TicketWriter,
  host: ReturnType<typeof createMockHost>, source: MockThread, tool: (name: string, args: object) => Promise<unknown>) {
  const db = ctx.prisma
  const { organizationId, projectId, taskId, teamId, agentId, workId, machineId } = writer
  const { instanceId, environmentId, t3ProjectId } = writer.intent
  const grant = await db.toolGrant.findFirstOrThrow({ where: { agentId, roleId: null,
    tool: { organizationId, mcpInstanceId: instanceId, toolId: `mcp:${instanceId}:${DEV_T3_GRANT.name}` } } })
  const { triggerId, threadId } = await db.agentTicketWork.findUniqueOrThrow({ where: { id: workId } })
  assert.ok(triggerId)
  const original = await db.devThreadLink.findUniqueOrThrow({ where: { id: writer.id } })
  const at = new Date(Date.now() - 120_000)
  const launchRevision = '00000000000000000001'
  const delivery = await db.agentTriggerDelivery.create({ data: { triggerId, launchRevision, createdAt: at,
    deliveredAt: at, status: 'delivered', source: 'pickup', payload: { taskId }, dedupeKey: randomUUID() } })
  const run = await db.run.create({ data: { agentId, threadId, ticketWorkId: workId, status: 'completed',
    createdAt: at, triggerId, triggerDeliveryId: delivery.id } })
  const old = { ...source, threadId: randomUUID(), latestRunId: randomUUID(), archived: true,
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
  const settle = () => tool('dev_thread_organize', { sessionId: id, action: 'settle', retire: true })
  const check = () => checkTicketSession(db, writer)
  const denied = async () => {
    assert.equal(await status(), undefined)
    assert.doesNotMatch(await check(), /archived without settlement/)
    await assert.rejects(settle())
    assert.equal(old.settled, false)
  }
  await db.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { payload: { taskId: randomUUID() } } })
  await denied()
  await db.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { payload: { taskId } } })
  await db.devThreadLink.update({ where: { id }, data: { credentialDigest: 'different' } })
  await denied()
  await db.devThreadLink.update({ where: { id }, data: { credentialDigest: original.credentialDigest } })
  await db.devTicketWriter.update({ where: { id }, data: { machineId: null } })
  await denied()
  await db.devTicketWriter.update({ where: { id }, data: { machineId } })
  try {
    await db.toolGrant.update({ where: { id: grant.id }, data: { updatedAt: new Date(+grant.updatedAt + 1000) } })
    await denied()
  } finally {
    await db.toolGrant.update({ where: { id: grant.id }, data: { updatedAt: grant.updatedAt } })
  }
  const view = await status()
  assert.ok(view?.archiveOnly && view.statusOnly && view.superseded && view.archived && !view.settled)
  assert.match(await check(), /archived without settlement/)
  await assert.rejects(tool('dev_thread_read', { sessionId: id }))
  await assert.rejects(tool('dev_thread_organize', { sessionId: id, action: 'unarchive' }))
  await assert.rejects(tool('dev_thread_organize', { sessionId: id, action: 'settle' }))
  await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: new Date() } })
  await assert.rejects(settle())
  await db.agentTicketWork.update({ where: { id: workId }, data: { awaitingAnswerAt: null } })
  old.pending = 1
  await assert.rejects(settle())
  old.pending = 0
  assert.equal(old.settled, false)
  await settle()
  await settle()
  assert.equal(host.calls.filter(c => c.tool === 't3_thread_organize' && c.args.threadId === old.threadId).length, 1)
  assert.equal((await status())?.settled, true)
  assert.doesNotMatch(await check(), /archived without settlement/)
  assert.equal(source.settled, false)
}
