import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { DevT3Client } from '@nessie/mcp-manage'
import { workflowStarter, type WorkflowNodeV2, type T3ThreadGroup } from '@nessie/schemas'
import type { WorkflowT3Input } from '../../src/control/workflow-t3.js'
import { dispatchWorkflowT3Organize } from '../../src/control/workflow-t3-organize.js'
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
      projectId, teamId, organizationId, assignmentRevision: baseline.assignmentRevision, generation: baseline.startGeneration, source: 't3',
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
    await prisma.devTicketWriter.update({ where: { id: link.id }, data: { assignmentRevision: baseline.assignmentRevision + 1 } })
    await assert.rejects(runDevThread('dev_thread_organize', change, context, connect), /retire to true/)
    await runDevThread('dev_thread_organize', { ...change, retire: true }, context, connect)
    assert.equal(writes, 1)
    await prisma.devTicketWriter.update({ where: { id: link.id }, data: { assignmentRevision: baseline.assignmentRevision } })
    await prisma.task.update({ where: { id: currentTask.id }, data: { status: 'done' } })
    await runDevThread('dev_thread_organize', change, context, connect)
    assert.equal(writes, 2)
    await checkWorkflowOrganize(prisma, seed, currentTask.id, work.id, run.id, environmentId, host.id, context)
  } finally {
    await prisma.devThreadLink.delete({ where: { id: link.id } })
    await prisma.devTicketWriter.deleteMany({ where: { id: link.id } })
    await prisma.task.update({ where: { id: currentTask.id }, data: { status: baseline.status } })
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
  }
}


async function checkWorkflowOrganize(db: PrismaClient, seed: Awaited<ReturnType<typeof seedTicketWork>>,
  taskId: string, workId: string, runId: string, environmentId: string, machineId: string,
  context: ReturnType<typeof ticketWorkToolContext>) {
  const { organizationId, teamId, projectId, agentId, editorId } = seed
  const scope = { organizationId, teamId }
  const graph = JSON.parse(JSON.stringify(workflowStarter('Blank')))
  const definition = await db.workflowDefinition.create({ data: { ...scope, graph, name: 'Organize work' } })
  const revision = await db.workflowRevision.create({ data: { definitionId: definition.id, version: 1, graph } })
  const installation = await db.workflowInstallationV2.create({ data: { revisionId: revision.id } })
  const run = await db.workflowRunV2.create({ data: { delegatedActorId: editorId, event: 'manual',
    taskId, installationId: installation.id, cursor: {}, revisionId: revision.id, status: 'running' } })
  const task = await db.task.update({ where: { id: taskId }, data: { status: 'review' } })
  const units = await Promise.all(['first', 'second'].map(branch => db.workUnit.create({ data: {
    workflowRunId: run.id, repository: 'forge.example/987', workspace: 'demo', branch,
  } })))
  const links = await Promise.all(units.map(async unit => {
    const threadId = randomUUID()
    const id = randomUUID()
    const requestKey = randomUUID()
    const link = await db.devThreadLink.create({ data: { id, ...scope, projectId, agentId, environmentId, taskId,
      threadId, remoteProjectId: 'demo', runId, role: 'implementer', title: 'Checkout', requestKey,
      requestDigest: 'fixture', credentialDigest: 'organize' } })
    await db.devTicketWriter.create({ data: { ...scope, id, taskId, workId, projectId, agentId, machineId, requestKey,
      sessionId: threadId, assignmentRevision: task.assignmentRevision, generation: unit.generation,
      workUnitId: unit.id, intent: {}, source: 't3' } })
    return link
  }))
  const groups = new Map<string, T3ThreadGroup>()
  let writes = 0
  const client = new DevT3Client(async (tool, args) => {
    const threadId = String(args.threadId)
    if (tool === 't3_thread_group') {
      writes++
      groups.set(threadId, args.group as T3ThreadGroup)
      return { isError: false, content: [], structuredContent: { sequence: writes } }
    }
    if (tool === 't3_thread_organize') {
      writes++
      throw new Error('response lost after dispatch')
    }
    assert.equal(tool, 't3_thread_read')
    return { isError: false, content: [], structuredContent: { thread: {
      threadId, group: groups.get(threadId), projectId: 'demo', title: 'Checkout', status: 'idle',
      archived: false, settled: false, pendingRequestCount: 0, providerInstanceId: 'codex',
      model: 'fixture', updatedAt: new Date().toISOString(),
    }, items: [], nextPosition: null, hasMore: false } }
  }, async () => {})
  const actor = { ...context.actorContext, actor: { actorType: 'user' as const, actorId: editorId, roles: ['owner'] } }
  const execute = (node: Extract<WorkflowNodeV2, { type: 'tool' }>, request = node.id) => {
    const input: WorkflowT3Input = { db, actor, id: run.id, version: run.version, ticketId: taskId, node,
      cursor: { loops: {}, results: {} }, path: [node.id], request, document: {}, documents: new Map(),
      prompts: new Map(), encryption: 't3-organize-fixture', render: async value => value }
    return dispatchWorkflowT3Organize(input, node, async () => ({ client, credentialDigest: 'organize' }))
  }
  try {
    const grouped = { type: 'tool', id: 'group', title: 'Group', tool: 'dev_thread_group',
      args: { action: 'create_group', name: 'Docs' } } as const
    const result = await execute(grouped)
    assert.equal(result.state, 'completed')
    assert.equal(writes, 2)
    assert.equal(new Set([...groups.values()].map(group => group.id)).size, 1)
    assert.deepEqual(await execute(grouped), result)
    assert.equal(writes, 2)
    const target = { type: 'tool', id: 'settle', title: 'Settle', tool: 'dev_thread_organize',
      args: { action: 'settle', sessionId: links[0]!.id, retire: true } } as const
    assert.deepEqual(await execute(target), { state: 'failed', outcome: 'ticket_hold' })
    assert.equal(writes, 2)
    await db.task.update({ where: { id: taskId }, data: { status: 'done' } })
    const uncertain = { state: 'failed', outcome: 't3_change_unconfirmed' }
    assert.deepEqual(await execute(target, 'lost'), uncertain)
    assert.deepEqual(await execute(target, 'lost'), uncertain)
    assert.equal(writes, 3)
  } finally {
    await db.devThreadLink.deleteMany({ where: { id: { in: links.map(link => link.id) } } })
    await db.devTicketWriter.deleteMany({ where: { id: { in: links.map(link => link.id) } } })
  }
}
