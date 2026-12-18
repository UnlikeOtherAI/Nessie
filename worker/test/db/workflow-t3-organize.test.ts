import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { DevT3Client } from '@nessie/mcp-manage'
import { workflowStarter, WorkflowGraphV2Schema, workflowT3OrganizeArgs, type WorkflowNodeV2, type T3ThreadGroup }
  from '@nessie/schemas'
import type { WorkflowT3Input } from '../../src/control/workflow-t3.js'
import { dispatchWorkflowT3Organize } from '../../src/control/workflow-t3-organize.js'
import { runDatabaseTest } from './support.js'
import { prepareWorkflowLocalActor, seedWorkflowInstallation } from './workflow-local-fixture.js'
import { bindFixtureDevHost } from './dev-verified-host.js'

runDatabaseTest('workflow organization groups each work unit once and records lost replies without bypassing holds', async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const seed = await seedWorkflowInstallation(db)
  const { organizationId, teamId, projectId, userId } = seed
  const scope = { organizationId, teamId }
  const actor = await prepareWorkflowLocalActor(db, seed)
  const { id: agentId } = await db.agent.create({ data: { ...scope, projectId, name: 'Workflow writer' } })
  const thread = await db.thread.create({ data: { channelId: seed.channelId, agentId } })
  const { id: taskId } = await db.task.create({ data: { organizationId, projectId, status: 'review', title: 'Organize' } })
  const { id: workId } = await db.agentTicketWork.create({ data: { organizationId, projectId, taskId,
    agentId, threadId: thread.id, startedByUserId: userId, status: 'active' } })
  const { id: runId } = await db.run.create({ data: { agentId, threadId: thread.id, ticketWorkId: workId, status: 'running' } })
  const catalog = await db.mcpCatalogEntry.create({ data: {
    organizationId, createdBy: userId, name: 'workflow-t3-' + randomUUID(), label: 'T3 Code',
    description: 'Fixture', protocol: 'http', authMethod: 'oauth2', defaultTransportConfig: {},
  } })
  const instance = await db.mcpServerInstance.create({ data: { organizationId, installedBy: userId,
    scopeId: userId, scopeType: 'user', catalogEntryId: catalog.id, lifecycleState: 'active' } })
  const { id: environmentId } = await db.devEnvironment.create({ data: { ...scope, instanceId: instance.id } })
  const { id: machineId } = await db.executor.create({ data: { organizationId, pairingTeamId: teamId,
    pairingOwnerUserId: userId, label: 'Workflow computer', scopeKind: 'private', status: 'online' } })
  await bindFixtureDevHost(db, environmentId, machineId)
  const graph = JSON.parse(JSON.stringify(workflowStarter('Blank')))
  const definition = await db.workflowDefinition.create({ data: { ...scope, graph, name: 'Organize work' } })
  const revision = await db.workflowRevision.create({ data: { definitionId: definition.id, version: 1, graph } })
  const installation = await db.workflowInstallationV2.create({ data: { revisionId: revision.id } })
  const run = await db.workflowRunV2.create({ data: { delegatedActorId: userId, event: 'manual',
    taskId, installationId: installation.id, cursor: {}, revisionId: revision.id, status: 'running' } })
  const task = await db.task.update({ where: { id: taskId }, data: { status: 'review' } })
  const repository = 'forge.example/' + organizationId
  const units = await Promise.all(['first', 'second'].map(branch => db.workUnit.create({ data: {
    workflowRunId: run.id, repository, workspace: 'demo', branch,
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
      workUnitId: unit.id, branch: unit.branch, canonicalRepository: unit.repository, intent: {}, source: 't3' } })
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
    await db.teamMember.deleteMany({ where: { teamId, userId } })
    assert.deepEqual(await execute(grouped), { state: 'failed', outcome: 'AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION' })
    assert.equal(writes, 3)
  } finally {
    await db.devThreadLink.deleteMany({ where: { id: { in: links.map(link => link.id) } } })
    await db.devTicketWriter.deleteMany({ where: { id: { in: links.map(link => link.id) } } })
    await db.workflowRunV2.update({ where: { id: run.id }, data: { status: 'completed' } })
  }
})

test('saved workflow graphs admit explicit retirement and relative snooze and refuse stale arguments', () => {
  const draft = workflowStarter('Blank')
  const sessionId = randomUUID()
  const args = { sessionId, action: 'archive', retire: true }
  const node = { id: 'organize', type: 'tool', title: 'Archive', tool: 'dev_thread_organize', args } as const
  const connected = { ...draft, nodes: [...draft.nodes, node], edges: [{ id: 'step', from: 'start', to: node.id }] }
  assert.equal(WorkflowGraphV2Schema.safeParse(connected).success, true)
  assert.equal(WorkflowGraphV2Schema.safeParse({ ...connected, nodes: [...draft.nodes, { ...node, tool: 'web_search' }] })
    .success, false)
  assert.equal(workflowT3OrganizeArgs(node.tool, { action: 'archive', retire: true }), null)
  assert.deepEqual(workflowT3OrganizeArgs(node.tool, { action: 'snooze', snoozeMinutes: 30 }, 0)?.input, {
    action: 'snooze', snoozedUntil: '1970-01-01T00:30:00.000Z',
  })
  assert.deepEqual(workflowT3OrganizeArgs(node.tool, { action: 'snooze', snoozedUntil: '2027-01-01T02:00:00+01:00' })
    ?.input, { action: 'snooze', snoozedUntil: '2027-01-01T01:00:00.000Z' })
})
