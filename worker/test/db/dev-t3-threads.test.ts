import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import { changeDevPause, interruptPausedDevThreads } from '@nessie/executor-manage'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { authorizeDevThread } from '../../src/run/dev-thread-authority.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { seedTicketWork, newTask, ticketWorkToolContext } from './ticket-work-fixture.js'

describe('ticket thread admission and launch replay', { skip: !process.env.DATABASE_URL }, () => {
  const prisma = new PrismaClient()
  let seed: Awaited<ReturnType<typeof seedTicketWork>>
  let ctx: ReturnType<typeof ticketWorkToolContext>
  let environmentId: string
  let taskId: string
  let grantId: string
  let createdCatalog = false
  const grant = (enabled: boolean, agentId = seed.agentId) => setAgentToolPolicyForRegistryEntry(prisma, {
    actorUserId: seed.editorId, actorTeamId: seed.teamId, agentId, organizationId: seed.organizationId,
    toolRegistryEntryId: grantId, enabled,
  })
  before(async () => {
    seed = await seedTicketWork(prisma)
    const task = await newTask(prisma, seed)
    taskId = task.id
    const thread = await prisma.thread.create({ data: { channelId: seed.channelId, agentId: seed.agentId } })
    const work = await prisma.agentTicketWork.create({ data: { organizationId: seed.organizationId,
      agentId: seed.agentId, projectId: seed.projectId, taskId, threadId: thread.id, status: 'active',
        triggerId: seed.triggerId } })
    const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: thread.id, status: 'running',
      ticketWorkId: work.id, triggerId: seed.triggerId } })
    ctx = ticketWorkToolContext(prisma, seed, work)
    ctx.run.id = run.id
    ctx.mcpSecrets = { store: { put: async () => { throw new Error('unexpected secret write') } },
      resolver: { resolve: async () => { throw new Error('unexpected secret read') } } }
    const result = await prisma.mcpCatalogEntry.createMany({ skipDuplicates: true, data: { id: DEV_T3_CATALOG_ID,
      name: 'nessie-t3-code', label: 'T3 Code', description: 'Ticket threads', protocol: 'http', authMethod: 'oauth2',
      createdBy: seed.editorId, defaultTransportConfig: {} } })
    createdCatalog = result.count === 1
    const instance = await prisma.mcpServerInstance.create({ data: { organizationId: seed.organizationId,
      catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId,
      lifecycleState: 'active' } })
    environmentId = (await prisma.devEnvironment.create({ data: { instanceId: instance.id,
      organizationId: seed.organizationId, teamId: seed.teamId } })).id
    await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId: seed.organizationId, instance,
      descriptors: [DEV_T3_GRANT], classify: () => ({ requiresExplicitGrant: true,
        metadata: { devThreadGrant: true } }) }))
    grantId = (await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })).id
  })
  after(async () => {
    if (seed) await seed.cleanup()
    if (createdCatalog) await prisma.mcpCatalogEntry.delete({ where: { id: DEV_T3_CATALOG_ID } })
    await prisma.$disconnect()
  })
  const start = () => ({ taskId, environmentId, t3ProjectId: 'demo', title: 'Check the fixture',
    requestKey: randomUUID(), message: 'Read the fixture.', role: 'implementer' })
  it('requires an explicit grant even on live work and before a transport opens', async () => {
    let calls = 0
    const connect = async () => { calls++; throw new Error('unexpected transport') }
    await assert.rejects(runDevThread('dev_thread_start', start(), ctx, connect), /No access/)
    assert.equal(calls, 0)
    const result = await executeBuiltinTool('dev_thread_start', start(), ctx)
    assert.equal(result.success, false)
    assert.match(result.output, /No access/)
  })
  it('reconciles a lost reply under its original credential and refuses cross-ticket or revoked access', async () => {
    await grant(true)
    const seen = new Set<string>()
    let lost = true
    let credentialDigest = 'first'
    const client = new DevT3Client(async (_, args) => {
      seen.add(String(args.clientRequestId))
      if (lost) { lost = false; throw new Error('transport closed after acceptance') }
      return { isError: false, content: [], structuredContent: { threadId: 'remote-thread', projectId: 'demo',
        status: 'running', runId: 'run', modelSelection: { instanceId: 'codex', model: 'fixture' } } }
    }, async () => {})
    const connect = async () => ({ client, credentialDigest })
    const args = start()
    await assert.rejects(runDevThread('dev_thread_start', args, ctx, connect), /unreachable/)
    credentialDigest = 'replacement'
    await assert.rejects(runDevThread('dev_thread_start', args, ctx, connect), /earlier sign-in/)
    credentialDigest = 'first'
    const [one, two] = await Promise.all([runDevThread('dev_thread_start', args, ctx, connect),
      runDevThread('dev_thread_start', args, ctx, connect)])
    assert.deepEqual(one, two)
    assert.equal(seen.size, 1)
    assert.equal(await prisma.devThreadLink.count({ where: { taskId } }), 1)
    const original = await prisma.run.findUniqueOrThrow({ where: { id: ctx.run.id } })
    await prisma.run.update({ where: { id: original.id }, data: { status: 'completed' } })
    const resumed = await prisma.run.create({ data: { threadId: original.threadId, agentId: seed.agentId,
      ticketWorkId: original.ticketWorkId, triggerId: seed.triggerId, status: 'running' } })
    ctx.run.id = resumed.id
    assert.deepEqual(await runDevThread('dev_thread_start', args, ctx, connect), one)
    assert.equal(await prisma.devThreadLink.count({ where: { taskId } }), 1)
    const other = await newTask(prisma, seed)
    await assert.rejects(runDevThread('dev_thread_start', { ...args, taskId: other.id }, ctx, connect), /No access/)
    await grant(false)
    await assert.rejects(runDevThread('dev_thread_read', { sessionId: [...seen][0] }, ctx, connect), /No access/)
  })
  it('admits only the granted assistant on its owner’s live turn and records both sources', async () => {
    const assistant = await prisma.agent.create({ data: { organizationId: seed.organizationId, name: 'Assistant',
      agentKind: 'personal_assistant', systemManaged: true,
      delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
    await grant(true, assistant.id)
    const thread = await prisma.thread.create({ data: { channelId: seed.channelId, agentId: assistant.id } })
    const run = await prisma.run.create({ data: { threadId: thread.id, agentId: assistant.id, status: 'running',
      principalUserId: seed.editorId } })
    const consumedSources = createConsumedSourceSink()
    const messageId = randomUUID()
    const personal = { ...ctx, actorContext: seed.actorContext, agentId: assistant.id,
      agentKind: 'personal_assistant' as const, consumedSources,
      run: { ...ctx.run, interactive: true, id: run.id, threadId: thread.id, messageId } }
    await assert.rejects(authorizeDevThread(personal, environmentId, taskId), /No access/)
    consumedSources.openRequestedReads({ userId: seed.editorId, messageId, scopeKeys: new Set() })
    await authorizeDevThread(personal, environmentId, taskId)
    assert.deepEqual(consumedSources.list(), [
      { scopeType: 'project', scopeId: seed.projectId }, { scopeType: 'user', scopeId: seed.editorId },
    ])
    await assert.rejects(authorizeDevThread({ ...personal, run: { ...personal.run, interactive: false } },
      environmentId, taskId), /No access/)
    const otherTeam = { ...personal, channel: { ...personal.channel, owningTeamId: randomUUID() } }
    await assert.rejects(authorizeDevThread(otherTeam, environmentId, taskId), /No access/)
  })
  it('addresses read, send, wait and interrupt by the ticket link and persists the observed state', async () => {
    await grant(true)
    const threadId = randomUUID()
    const link = await prisma.devThreadLink.create({ data: { environmentId, taskId, threadId,
      organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId, remoteProjectId: 'demo',
      role: 'reviewer', title: 'Review', requestKey: randomUUID(), requestDigest: 'fixture', credentialDigest: 'first',
      agentId: seed.agentId, runId: ctx.run.id } })
    const at = new Date().toISOString()
    const responses = {
      t3_thread_send: { threadId, messageId: 'msg', runId: 'run', status: 'running', delivery: 'started' },
      t3_thread_wait: { threadId, runId: 'run', status: 'running', timedOut: true },
      t3_thread_interrupt: { threadId, runId: 'run', status: 'interrupt_requested' },
      t3_thread_read: { thread: { threadId, projectId: 'demo', title: 'Fixture', status: 'interrupted',
        archived: false, settled: false, pendingRequestCount: 0, providerInstanceId: 'codex',
        model: 'fixture', updatedAt: at }, items: [], nextPosition: null, earlierPosition: null, hasMore: false },
    }
    const calls: string[] = []
    const client = new DevT3Client(async (name, args) => {
      assert.equal(args.threadId, threadId)
      assert.ok(Object.hasOwn(responses, name))
      calls.push(name)
      return { isError: false, content: [], structuredContent: responses[name as keyof typeof responses] }
    }, async () => {})
    const connect = async () => ({ client, credentialDigest: 'first' })
    const target = { sessionId: link.id }
    await runDevThread('dev_thread_send', { ...target, requestKey: randomUUID(), message: 'Continue' }, ctx, connect)
    await runDevThread('dev_thread_wait', { ...target, timeoutMs: 1 }, ctx, connect)
    await runDevThread('dev_thread_interrupt', { ...target, requestKey: randomUUID() }, ctx, connect)
    await runDevThread('dev_thread_read', target, ctx, connect)
    assert.deepEqual(calls, ['t3_thread_send', 't3_thread_wait', 't3_thread_interrupt', 't3_thread_read'])
    assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })).state, 'idle')
    await assert.rejects(runDevThread('dev_thread_read', { sessionId: randomUUID() }, ctx, connect), /No access/)
    assert.equal(calls.length, 4)
  })
  it('discovers only granted registrations in the selected team and honours the placement and pause', async () => {
    await grant(true)
    const organizationId = seed.organizationId
    const teamId = seed.teamId
    const settings = { organizationId, pairingOwnerUserId: seed.editorId, pairingTeamId: teamId,
      label: 'Dev host', scopeKind: 'organization' as const, status: 'online' as const,
      lastSeenAt: new Date(), devKind: 'team',
      profiles: ['workspace_sandbox' as const], devSettings: { maxSessions: 8 } }
    const host = await prisma.executor.create({ data: settings })
    const other = await prisma.executor.create({ data: settings })
    const unregistered = await prisma.mcpServerInstance.create({ data: { organizationId, accountLabel: 'Hidden',
      catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId } })
    const hidden = await prisma.devEnvironment.create({ data: { organizationId, teamId, instanceId: unregistered.id } })
    const secret = 'dev-fixture'
    const context = { ...ctx, executorCommandEncryptionSecret: secret,
      resolvedBuiltinToolIds: new Set(['dev_thread_start']) }
    const threadId = randomUUID()
    const calls: string[] = []
    const client = new DevT3Client(async name => {
      calls.push(name)
      const result = name === 't3_project_list' ? { projects: [{ id: 'demo', title: 'Demo' }], nextCursor: null }
        : name === 't3_thread_interrupt' ? { threadId, runId: 'run', status: 'interrupt_requested' }
        : { threadId, projectId: 'demo', status: 'running', runId: 'run',
          modelSelection: { instanceId: 'x', model: 'x' } }
      return { isError: false, content: [], structuredContent: result }
    }, async () => {})
    const connect = async () => ({ client, credentialDigest: 'first' })
    const capacity = async () => JSON.parse((await runDevMachines(context, connect)).outputPreview!)
    assert.deepEqual((await capacity()).unassignedEnvironments,
      [{ id: environmentId, projects: [{ id: 'demo', title: 'Demo' }] }])
    const elsewhere = await prisma.team.create({ data: { projectId: seed.projectId, name: 'Elsewhere' } })
    const external = await prisma.mcpServerInstance.create({ data: { organizationId, accountLabel: 'Other team',
      catalogEntryId: DEV_T3_CATALOG_ID,
      scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId, lifecycleState: 'active' } })
    const outside = await prisma.devEnvironment.create({ data: { organizationId, teamId, instanceId: external.id } })
    await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance: external,
      descriptors: [DEV_T3_GRANT], classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
    const tool = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: external.id } })
    await setAgentToolPolicyForRegistryEntry(prisma, { actorUserId: seed.editorId, actorTeamId: teamId,
      agentId: seed.agentId, organizationId, toolRegistryEntryId: tool.id, enabled: true })
    // Even a retained, effective grant must not cross the selected-team registration boundary.
    await prisma.devEnvironment.update({ where: { id: outside.id }, data: { teamId: elsewhere.id } })
    assert.ok(!JSON.stringify(await capacity()).includes(outside.id))
    const outsider = { ...context, channel: { ...context.channel, owningTeamId: elsewhere.id } }
    await assert.rejects(runDevMachines(outsider, connect), /No access/)
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { teamId, machineId: host.id } })
    await prisma.task.update({ where: { id: taskId }, data: {
      devPlacementMachineId: other.id, devPlacementSetByUserId: seed.editorId,
    } })
    const offer = await capacity()
    assert.equal(offer.machines.find((m: { id: string }) => m.id === host.id).environments[0].id, environmentId)
    assert.equal(offer.placement.pinnedMachineId, other.id)
    assert.ok(!JSON.stringify(offer).includes(hidden.id))
    await assert.rejects(runDevThread('dev_thread_start', start(), context, connect), /pinned_elsewhere/)
    assert.ok(!calls.includes('t3_thread_launch'))
    await prisma.task.update({ where: { id: taskId }, data: { devPlacementMachineId: null, devPlacementPlatform: 'linux' } })
    await assert.rejects(runDevThread('dev_thread_start', start(), context, connect), /platform_mismatch/)
    await prisma.task.update({ where: { id: taskId }, data: {
      devPlacementMachineId: null, devPlacementPlatform: null, devPlacementSetByUserId: null,
    } })
    const link = await runDevThread('dev_thread_start', start(), context, connect)
    assert.ok('sessionId' in link)
    assert.ok((await changeDevPause(prisma, secret, seed.actorContext, host.id, { until: null }))?.pause)
    await assert.rejects(runDevThread('dev_thread_start', start(), context, connect), /work_paused/)
    await assert.rejects(runDevThread('dev_thread_send', { sessionId: link.sessionId,
      requestKey: randomUUID(), message: 'More' }, context, connect), /work_paused/)
    await interruptPausedDevThreads(prisma, host.id, async () => { throw new Error('Connection lost') })
    assert.ok(await prisma.taskEvent.count({ where: { taskId, eventType: 'dev_interrupt_pending',
      payload: { path: ['sessionId'], equals: link.sessionId } } }))
    const targeted: string[] = []
    await interruptPausedDevThreads(prisma, host.id, async (row, key) => {
      targeted.push(row.threadId)
      if (row.threadId !== threadId) return { status: 'completed' }
      return client.interrupt(row.threadId, key)
    }, undefined, () => new Date(Date.now() + 61_000))
    assert.ok(targeted.includes(threadId))
    assert.ok(calls.includes('t3_thread_interrupt'))
  })
})
