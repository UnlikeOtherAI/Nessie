import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { DevT3Client } from '@nessie/mcp-manage'
import { lockT3PhysicalThread, physicalT3OrganizePolicy, reserveT3GroupCreation } from '@nessie/executor-manage'
import { workflowStarter, WorkflowGraphV2Schema, WorkflowGraphV2SaveSchema, workflowT3OrganizeArgs,
  type WorkflowNodeV2, type T3ThreadGroup }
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
  const createWriter = async (unit: typeof units[number], superseded = false) => {
    const threadId = randomUUID()
    const id = randomUUID()
    const requestKey = randomUUID()
    const link = await db.devThreadLink.create({ data: { id, ...scope, projectId, agentId, environmentId, taskId,
      threadId, remoteProjectId: 'demo', runId, role: 'implementer', title: 'Checkout', requestKey,
      requestDigest: 'fixture', credentialDigest: 'organize' } })
    await db.devTicketWriter.create({ data: { ...scope, id, taskId, workId, projectId, agentId, machineId, requestKey,
      sessionId: threadId, assignmentRevision: task.assignmentRevision, generation: unit.generation,
      workUnitId: unit.id, branch: unit.branch, canonicalRepository: unit.repository, intent: {}, source: 't3',
      ...(superseded ? { releasedAt: new Date() } : {}) } })
    return link
  }
  const links = await Promise.all(units.map(unit => createWriter(unit)))
  const older = await createWriter(units[0]!, true)
  const alreadyArchived = await createWriter(units[0]!, true)
  const threadlessId = randomUUID()
  await db.devTicketWriter.create({ data: { ...scope, id: threadlessId, taskId, workId, projectId, agentId, machineId,
    requestKey: randomUUID(), sessionId: null, assignmentRevision: task.assignmentRevision,
    generation: units[0]!.generation, workUnitId: units[0]!.id, branch: units[0]!.branch,
    canonicalRepository: units[0]!.repository, intent: {}, source: 't3', releasedAt: new Date() } })
  links.push(older, alreadyArchived)
  const groups = new Map<string, T3ThreadGroup>()
  let writes = 0
  let reads = 0
  let enteredFirstMove!: () => void
  let releaseFirstMove!: () => void
  const firstMove = new Promise<void>(resolve => { enteredFirstMove = resolve })
  const proceed = new Promise<void>(resolve => { releaseFirstMove = resolve })
  const client = new DevT3Client(async (tool, args) => {
    const threadId = String(args.threadId)
    if (tool === 't3_thread_group') {
      writes++
      if (args.action === 'ungroup') groups.delete(threadId)
      else {
        const group = args.group as T3ThreadGroup
        if (group.id === 'first-move') { enteredFirstMove(); await proceed }
        groups.set(threadId, group)
      }
      return { isError: false, content: [], structuredContent: { sequence: writes } }
    }
    if (tool === 't3_thread_organize') {
      writes++
      if (args.action === 'archive') {
        assert.equal(threadId, older.threadId)
        return { isError: false, content: [], structuredContent: { sequence: writes } }
      }
      throw new Error('response lost after dispatch')
    }
    assert.equal(tool, 't3_thread_read')
    reads++
    return { isError: false, content: [], structuredContent: { thread: {
      threadId, group: groups.get(threadId), projectId: 'demo', title: 'Checkout', status: 'idle',
      archived: threadId === alreadyArchived.threadId, settled: false, pendingRequestCount: 0,
      providerInstanceId: 'codex', model: 'fixture', updatedAt: new Date().toISOString(),
    }, items: [], nextPosition: null, hasMore: false } }
  }, async () => {})
  const execute = (node: Extract<WorkflowNodeV2, { type: 'tool' }>, request = node.id) => {
    const input: WorkflowT3Input = { db, actor, id: run.id, version: run.version, ticketId: taskId, node,
      cursor: { loops: {}, results: {} }, path: [node.id], request, document: {}, documents: new Map(),
      prompts: new Map(), encryption: 't3-organize-fixture', render: async value => value }
    return dispatchWorkflowT3Organize(input, node, async () => ({ client, credentialDigest: 'organize' }))
  }
  try {
    await checkRetireLockOrder(db, links[0]!, workId)
    const other = await db.task.create({ data: { organizationId, projectId, status: 'review', title: 'Other ticket' } })
    const alias = await db.devEnvironment.create({ data: scope })
    const shared = await db.devThreadLink.create({ data: { ...scope, projectId, agentId, environmentId: alias.id,
      taskId: other.id, threadId: links[0]!.threadId, remoteProjectId: 'demo', runId, role: 'implementer',
      title: 'Checkout', requestKey: randomUUID(), requestDigest: 'fixture', credentialDigest: 'organize' } })
    try {
      const policy = await db.$transaction(tx => physicalT3OrganizePolicy(tx, {
        threadId: links[0]!.threadId!, registrationId: environmentId, executorId: machineId,
      }, { lock: true, retiringWriterId: links[0]!.id }))
      assert.deepEqual(policy.holds.map(hold => hold.link.id), [shared.id])
    } finally {
      await db.devThreadLink.delete({ where: { id: shared.id } })
      await db.devEnvironment.delete({ where: { id: alias.id } })
      await db.task.delete({ where: { id: other.id } })
    }
    const create = { action: 'create_group', name: 'Café' } as const
    const creator = [organizationId, teamId, userId]
    const reserved = await reserveT3GroupCreation(db, create, creator, [])
    assert.deepEqual(await reserveT3GroupCreation(db, { ...create, name: 'cafe\u0301' }, creator, []), reserved)
    assert.notDeepEqual(await reserveT3GroupCreation(db, create, [...creator, 'different owner'], []), reserved)
    const grouped = { type: 'tool', id: 'group', title: 'Group', tool: 'dev_thread_group',
      args: { action: 'create_group', name: 'Docs', target: 'current' } } as const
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
    const archive = { ...target, id: 'older', args: { action: 'archive', target: 'superseded' } } as const
    assert.equal((await execute(archive)).state, 'completed')
    assert.equal(writes, 3)
    await db.task.update({ where: { id: taskId }, data: { status: 'done' } })
    const uncertain = { state: 'failed', outcome: 't3_change_unconfirmed' }
    assert.deepEqual(await execute(target, 'lost'), uncertain)
    assert.deepEqual(await execute(target, 'lost'), uncertain)
    assert.equal(writes, 4)
    const move = (groupId: string) => ({ ...grouped, id: groupId, args: { action: 'group',
      sessionId: links[0]!.id, group: { id: groupId, name: groupId } } })
    const first = execute(move('first-move'))
    await Promise.race([firstMove, first.then(() => assert.fail('The first move did not reach T3'))])
    const previousReads = reads
    const second = execute(move('second-move'))
    let observedReads = 0
    try {
      await delay(100)
      observedReads = reads
    } finally { releaseFirstMove() }
    assert.deepEqual((await Promise.all([first, second])).map(item => item.state), ['completed', 'completed'])
    assert.equal(observedReads, previousReads, 'the second move must read its expected group after the first mutation')
    assert.equal(groups.get(links[0]!.threadId!)?.id, 'second-move')
    const completedWrites = writes
    await db.teamMember.deleteMany({ where: { teamId, userId } })
    assert.deepEqual(await execute(grouped), { state: 'failed', outcome: 'AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION' })
    assert.equal(writes, completedWrites)
  } finally {
    await db.devThreadLink.deleteMany({ where: { id: { in: links.map(link => link.id) } } })
    await db.devTicketWriter.deleteMany({ where: { id: { in: [...links.map(link => link.id), threadlessId] } } })
    await db.workflowRunV2.update({ where: { id: run.id }, data: { status: 'completed' } })
  }
})

test('saved workflow graphs admit explicit retirement and relative snooze and refuse stale arguments', () => {
  const draft = workflowStarter('Blank')
  const sessionId = randomUUID()
  const args = { target: 'superseded', action: 'archive' }
  const node = { id: 'organize', type: 'tool', title: 'Archive', tool: 'dev_thread_organize', args } as const
  const connected = { ...draft, nodes: [...draft.nodes, node], edges: [{ id: 'step', from: 'start', to: node.id }] }
  assert.equal(WorkflowGraphV2SaveSchema.safeParse(connected).success, true)
  const stale = { ...connected, nodes: [...draft.nodes, { ...node, tool: 'web_search' }] }
  assert.equal(WorkflowGraphV2Schema.safeParse(stale).success, true)
  assert.equal(WorkflowGraphV2SaveSchema.safeParse(stale).success, false)
  const legacy = { ...connected, nodes: [...draft.nodes, { ...node, args: { sessionId, action: 'archive', retire: true } }] }
  assert.equal(WorkflowGraphV2Schema.safeParse(legacy).success, true)
  assert.equal(WorkflowGraphV2SaveSchema.safeParse(legacy).success, false)
  assert.equal(workflowT3OrganizeArgs(node.tool, { action: 'archive', retire: true }), null)
  assert.deepEqual(workflowT3OrganizeArgs(node.tool, { action: 'snooze', snoozeMinutes: 30 }, 0)?.input, {
    action: 'snooze', snoozedUntil: '1970-01-01T00:30:00.000Z',
  })
  assert.deepEqual(workflowT3OrganizeArgs(node.tool, { action: 'snooze', snoozedUntil: '2027-01-01T02:00:00+01:00' })
    ?.input, { action: 'snooze', snoozedUntil: '2027-01-01T01:00:00.000Z' })
})

async function checkRetireLockOrder(db: PrismaClient,
  link: { id: string; taskId: string; threadId: string | null; environmentId: string }, workId: string) {
  for (const competitor of ['send', 'reconcile']) {
    let requestRetire!: () => void
    let releaseCompetitor!: () => void
    const workLocked = new Promise<void>(resolve => { requestRetire = resolve })
    const proceed = new Promise<void>(resolve => { releaseCompetitor = resolve })
    const competing = db.$transaction(async tx => {
      if (competitor === 'send') await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${link.taskId}::uuid FOR SHARE`
      await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${workId}::uuid FOR NO KEY UPDATE`
      requestRetire()
      await proceed
      await tx.devTicketWriter.update({ where: { id: link.id }, data: { checkedAt: new Date() } })
    })
    await workLocked
    let pid!: (value: number) => void
    const retirePID = new Promise<number>(resolve => { pid = resolve })
    const retiring = db.$transaction(async tx => {
      const [process] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
      pid(process!.pid)
      await lockT3PhysicalThread(tx, link.threadId!)
      await physicalT3OrganizePolicy(tx, { threadId: link.threadId!, registrationId: link.environmentId },
        { lock: true, retiringWriterId: link.id })
      await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${workId}::uuid FOR NO KEY UPDATE`
      await tx.devTicketWriter.update({ where: { id: link.id }, data: { checkedAt: new Date() } })
    })
    try {
      const backend = await retirePID
      let blocked = false
      for (let attempt = 0; attempt < 40 && !blocked; attempt++) {
        const [state] = await db.$queryRaw<{ blocked: boolean }[]>`SELECT cardinality(pg_blocking_pids(${backend}::int)) > 0 AS blocked`
        blocked = state!.blocked
        if (!blocked) await delay(25)
      }
      assert.ok(blocked, competitor + ' must hold up retirement before it can lock a writer')
    } finally {
      releaseCompetitor()
      await Promise.all([competing, retiring])
    }
  }
}
