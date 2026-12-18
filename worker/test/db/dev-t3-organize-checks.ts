import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { DevT3Client } from '@nessie/mcp-manage'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { newTask, type seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

export async function checkT3Organize(prisma: PrismaClient, seed: Awaited<ReturnType<typeof seedTicketWork>>,
  environmentId: string, secrets: ReturnType<typeof ticketWorkToolContext>['mcpSecrets']) {
  const { organizationId, teamId, projectId, agentId } = seed
  const host = await prisma.executor.create({ data: { organizationId, pairingOwnerUserId: seed.editorId,
    pairingTeamId: teamId, label: 'Organize host', scopeKind: 'private', status: 'online', lastSeenAt: new Date() } })
  await bindFixtureDevHost(prisma, environmentId, host.id)
  const currentTask = await newTask(prisma, seed)
  const baseline = await prisma.task.findUniqueOrThrow({ where: { id: currentTask.id } })
  const thread = await prisma.thread.create({ data: { channelId: seed.channelId, agentId } })
  const work = await prisma.agentTicketWork.create({ data: { organizationId, taskId: currentTask.id, projectId,
    agentId, threadId: thread.id, triggerId: seed.triggerId, status: 'active' } })
  const run = await prisma.run.create({ data: { threadId: thread.id, agentId, triggerId: seed.triggerId,
    ticketWorkId: work.id, status: 'running' } })
  const context = ticketWorkToolContext(prisma, seed, work)
  context.run.id = run.id
  context.mcpSecrets = secrets
  const threadId = randomUUID()
  const link = await prisma.devThreadLink.create({ data: { organizationId, teamId, projectId, agentId,
    environmentId, taskId: currentTask.id, threadId, remoteProjectId: 'demo', runId: run.id, role: 'implementer',
    title: 'Checkout', requestKey: randomUUID(), requestDigest: 'fixture', credentialDigest: 'organize' } })
  try {
    await prisma.devTicketWriter.create({ data: { id: link.id, taskId: currentTask.id, workId: work.id, agentId,
      projectId, teamId, organizationId, assignmentRevision: baseline.assignmentRevision,
      generation: baseline.startGeneration, source: 't3',
      machineId: host.id, requestKey: link.requestKey, sessionId: threadId, intent: {} } })
    let writes = 0
    const client = new DevT3Client(async (tool, args) => {
      assert.equal(args.threadId, threadId)
      if (tool === 't3_thread_organize') {
        writes++
        return { isError: false, content: [], structuredContent: { sequence: writes } }
      }
      assert.equal(tool, 't3_thread_read')
      return { isError: false, content: [], structuredContent: { thread: { threadId, projectId: 'demo',
        title: 'Checkout', status: 'idle', archived: false, settled: writes > 0, pendingRequestCount: 0,
        providerInstanceId: 'codex', model: 'fixture', updatedAt: new Date().toISOString() },
      items: [], nextPosition: null, hasMore: false } }
    }, async () => {})
    const connect = async () => ({ client, credentialDigest: 'organize' })
    const change = { sessionId: link.id, action: 'settle' }
    const foreign = { ...context, actorContext: { ...context.actorContext,
      tenant: { ...context.actorContext.tenant, teamId: randomUUID() as typeof context.actorContext.tenant.teamId } } }
    await assert.rejects(runDevThread('dev_thread_organize', change, foreign, connect), /No access/)
    await assert.rejects(runDevThread('dev_thread_organize', { ...change, sessionId: randomUUID() }, context, connect),
      /No access/)
    for (const status of ['in_progress', 'review'] as const) {
      await prisma.task.update({ where: { id: currentTask.id }, data: { status } })
      await assert.rejects(runDevThread('dev_thread_organize', { ...change, retire: true }, context, connect),
        /main session.*still in progress or in review/)
    }
    await assert.rejects(runDevThread('dev_thread_organize', {
      sessionId: link.id, action: 'snooze', snoozedUntil: '2024-12-18T10:00:00+01:00',
    }, context, connect), /snoozedUntil must be in the future/)
    assert.equal(writes, 0)
    await prisma.devTicketWriter.update({ where: { id: link.id },
      data: { assignmentRevision: baseline.assignmentRevision + 1 } })
    await assert.rejects(runDevThread('dev_thread_organize', change, context, connect), /retire to true/)
    await runDevThread('dev_thread_organize', { ...change, retire: true }, context, connect)
    assert.equal(writes, 1)
    await prisma.devTicketWriter.update({
      where: { id: link.id }, data: { assignmentRevision: baseline.assignmentRevision },
    })
    await prisma.task.update({ where: { id: currentTask.id }, data: { status: 'done' } })
    await runDevThread('dev_thread_organize', change, context, connect)
    assert.equal(writes, 2)
  } finally {
    await prisma.devThreadLink.delete({ where: { id: link.id } })
    await prisma.devTicketWriter.deleteMany({ where: { id: link.id } })
    await prisma.task.update({ where: { id: currentTask.id }, data: { status: baseline.status } })
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
  }
}
