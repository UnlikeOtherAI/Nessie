import assert from 'node:assert/strict'
import type { DevThreadLink, PrismaClient } from '@prisma/client'
import { ticketWriterFence } from '@nessie/executor-manage'
import { launchGrant, readableEndedSession } from '../../src/run/dev-ticket-writer.js'
import { digest } from '../../src/run/dev-ticket-workspace.js'
import { fixtureRoute } from './dev-ticket-writer.js'
import { bindFixtureDevHost } from './dev-verified-host.js'

export async function createWakeWriter(db: PrismaClient, seed: Parameters<typeof fixtureRoute>[0],
  link: DevThreadLink, workId: string, instanceId: string) {
  const fence = await ticketWriterFence(db, workId)
  assert.ok(fence)
  const machine = await db.executor.create({ data: { organizationId: seed.organizationId, pairingTeamId: seed.teamId,
    pairingOwnerUserId: seed.editorId, label: 'Wake', scopeKind: 'organization', status: 'online' } })
  await bindFixtureDevHost(db, link.environmentId, machine.id)
  const route = fixtureRoute(seed, link.environmentId, machine.id)
  await db.devTicketWriter.create({ data: { ...fence, id: link.id, source: 't3', machineId: machine.id,
    requestKey: link.requestKey, sessionId: link.threadId, lastRunId: 'authorized',
    intent: { environmentId: link.environmentId, t3ProjectId: 'demo', instanceId, policy: digest(route),
      grant: await launchGrant(db, fence, instanceId) },
    turns: { create: [{ requestKey: link.requestKey, digest: 'fixture', runId: 'authorized', receipt: {} }] } } })
  return async () => [route]
}

import { randomUUID } from 'node:crypto'
import { DevT3Client } from '@nessie/mcp-manage'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { changeEnvironment } from '../../../api/src/services/dev-environments.js'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { fixtureRead, fixtureStart } from './dev-ticket-writer.js'
import { newTask, ticketWorkToolContext } from './ticket-work-fixture.js'

export async function checkWithdrawnLaunch(parent: ReturnType<typeof ticketWorkToolContext>,
  seed: Parameters<typeof fixtureRoute>[0], environmentId: string) {
  const { prisma } = parent
  const { organizationId, teamId, projectId, agentId, triggerId, channelId } = seed
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } })
  const taskId = (await newTask(prisma, seed)).id
  const thread = await prisma.thread.create({ data: { channelId, agentId } })
  const work = await prisma.agentTicketWork.create({ data: { organizationId, projectId,
    agentId, threadId: thread.id, taskId, triggerId, status: 'active' } })
  const run = await prisma.run.create({ data: { threadId: thread.id, agentId, triggerId,
    ticketWorkId: work.id, status: 'running' } })
  const ctx = { ...parent, ...ticketWorkToolContext(prisma, seed, work),
    mcpSecrets: parent.mcpSecrets, executorCommandEncryptionSecret: 'dev-fixture' }
  ctx.run.id = run.id
  const generation = randomUUID()
  const callbackId = randomUUID()
  await prisma.agentTrigger.create({ data: { agentId, type: 'webhook', scopeProjectId: projectId,
    targetChannelId: channelId, enabled: true, status: 'active', config: { repositorySource: {
      provider: 'forgejo', repository: 'demo/app', repositoryId: '987', host: 'forge.example', base: 'main',
      actor: 'owner', ticketId: taskId, pr: 7, projectId, teamId, callbackId, proofCallbackId: callbackId,
      proofGeneration: generation, generation, hookId: '1', proofHookId: '1', proof: 'fixture', readable: ['reviews'],
      subscribed: ['reviews'], observed: ['reviews'], testing: false, head: 'a'.repeat(40) } } } })
  let launches = 0
  for (const mode of ['cancelled', 'refused', 'accepted', 'retire', 'retire-review', 'lost']) {
    const lost = mode === 'lost'
    const retiring = mode === 'retire' || mode === 'retire-review'
    const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: seed.editorId, label: 'Fixture', scopeKind: 'organization', status: 'online',
      lastSeenAt: new Date(), devKind: 'team', profiles: ['workspace_sandbox'], devSettings: { maxSessions: 8 } } })
    await bindFixtureDevHost(prisma, environmentId, machine.id)
    const activeTask = lost || retiring ? (await newTask(prisma, seed)).id : taskId
    if (lost || retiring) {
      await prisma.agentTicketWork.update({ where: { id: work.id }, data: { taskId: activeTask } })
    }
    const args = fixtureStart(seed, activeTask, environmentId)
    let threadId = randomUUID()
    let id = ''
    const starts: { workspace: unknown; message: unknown }[] = []
    let archived = false
    let asking = false
    let title = ''
    const actions: string[] = []
    const client = new DevT3Client(async (name, input) => {
      const facts = fixtureRead(name)
      if (facts) return { isError: false, content: [], structuredContent: facts }
      actions.push(name)
      const at = new Date().toISOString()
      const summary = { threadId, title, projectId: 'demo', latestRunId: 'running-now', status: 'interrupted',
        createdBy: 'agent', creationSource: 'mcp', runtimeMode: 'approval-required', interactionMode: 'default',
        providerInstanceId: 'codex', model: 'fixture', linkedPullRequest: null, settled: false, settledAt: null,
        snoozed: false, snoozedUntil: null, parentThreadId: null, relationshipToParent: null,
        itemCount: 0, createdAt: at, updatedAt: at }
      if (name === 't3_thread_list') {
        assert.equal(input.titleContains, title)
        return { isError: false, content: [], structuredContent: { projectId: 'demo', total: 1,
          currentThreadId: null, nextCursor: null, threads: [summary] } }
      }
      if (name === 't3_thread_read') return { isError: false, content: [], structuredContent: { thread: {
        ...summary, branch: 'nessie/' + activeTask + '/' + work.id, activeRunId: null,
        worktreePath: '/fixture', archived, titleRegeneration: null, runCount: 1, pendingRequestCount: asking ? 1 : 0 },
        items: [], recentRuns: [{ runId: 'running-now', ordinal: 1, status: 'interrupted', providerInstanceId: 'codex',
          model: 'fixture', requestedAt: at, startedAt: at, completedAt: at }],
        hasMore: false, nextPosition: null } }
      if (name === 't3_thread_organize') {
        assert.deepEqual(input, { threadId, action: 'archive' })
        archived = true
        return { isError: false, content: [], structuredContent: { sequence: 23 } }
      }
      if (name === 't3_thread_interrupt') return { isError: false, content: [], structuredContent: {
        threadId, status: 'no_active_run', runId: null } }
      if (name === 't3_thread_send') {
        // T3 answers both cases with one code. Without a question, the session was archived after Nessie read it.
        archived = !asking
        return { isError: true, content: [], structuredContent: { code: 'thread_not_sendable',
          message: asking ? 'The thread is waiting for an answer.' : 'The thread is archived.' } }
      }
      assert.equal(name, 't3_thread_launch')
      id = String(input.clientRequestId)
      launches++
      starts.push({ workspace: input.workspaceStrategy, message: input.message })
      title = String(input.title)
      assert.equal(title, project.name + ': Check the fixture')
      if (lost) throw new Error('Lost start response')
      const removed = mode === 'retire-review' && starts.length === 2
      if ((mode === 'accepted' || retiring) && !removed) return { isError: false, content: [], structuredContent: {
        threadId, projectId: 'demo', modelSelection: input.modelSelection, runId: 'running-now', status: 'running' } }
      return { isError: true, content: [], structuredContent: { _tag: 'OrchestratorMcpFailure',
        code: 'invalid_request', message: 'Unknown base. No thread was created. Pass a branch, tag, or commit that exists there.' } }
    }, async () => {})
    const connect = async () => ({ client, credentialDigest: 'first' })
    if (mode === 'cancelled') {
      let checks = 0
      const signal = { throwIfAborted() { if (++checks === 2) throw new Error('Cancelled after reservation') } } as AbortSignal
      await assert.rejects(runDevThread('dev_thread_start', args, { ...ctx, signal }, connect), /Cancelled after reservation/)
      const unstarted = await prisma.devTicketWriter.findFirstOrThrow({ where: { workId: work.id } })
      assert.ok(unstarted.releasedAt && unstarted.noWork && !unstarted.dispatchedAt)
      assert.equal(launches, 0)
      // Replay a crash before the catch above committed the terminal receipt.
      await prisma.devTicketWriter.update({ where: { id: unstarted.id }, data: { releasedAt: null } })
      await reconcileWithdrawnWriter(prisma, unstarted.id, ctx.mcpSecrets!.resolver, async () => assert.fail('No dispatch'))
      assert.ok((await prisma.devTicketWriter.findUniqueOrThrow({ where: { id: unstarted.id } })).releasedAt)
      continue
    }
    if (mode === 'accepted' || retiring) {
      const launched = await runDevThread('dev_thread_start', args, ctx, connect)
      assert.ok('sessionId' in launched && launched.sessionId === id)
      const row = await prisma.devTicketWriter.findUniqueOrThrow({ where: { id } })
      assert.equal(row.lastRunId, 'running-now')
      if (retiring) {
        const status = mode === 'retire-review' ? 'review' : 'in_progress'
        await prisma.task.update({ where: { id: activeTask }, data: { status } })
        await runDevThread('dev_thread_interrupt', { sessionId: id, requestKey: randomUUID(), retire: true }, ctx, connect)
      } else {
        const send = () => runDevThread('dev_thread_send', { sessionId: id, requestKey: randomUUID(),
          message: 'One more turn' }, ctx, connect)
        asking = true
        await assert.rejects(send(), /has asked a question/)
        const waiting = await prisma.devTicketWriter.findUniqueOrThrow({ where: { id } })
        assert.deepEqual([waiting.withdrawnAt, waiting.releasedAt, waiting.pendingTurn, waiting.pendingDigest],
          [null, null, null, null], 'a session that asks a question keeps the ticket')
        assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id } })).state, 'waiting')
        await reconcileWithdrawnWriter(prisma, id, ctx.mcpSecrets!.resolver, connect)
        assert.ok(!archived && !actions.includes('t3_thread_interrupt'), 'nothing stops it')
        asking = false
        await assert.rejects(send(), /thread_not_sendable/)
      }
      const retired = await prisma.devTicketWriter.findUniqueOrThrow({ where: { id } })
      assert.ok(retired.withdrawnAt)
      assert.equal(retired.pendingTurn, null)
      await reconcileWithdrawnWriter(prisma, id, ctx.mcpSecrets!.resolver, connect)
      assert.ok((await prisma.devTicketWriter.findUniqueOrThrow({ where: { id } })).releasedAt)
      if (retiring) {
        // T3 refuses a new worktree on the stopped session's branch, so the next one continues in that worktree.
        await prisma.task.update({ where: { id: activeTask }, data: { status: 'in_progress' } })
        const stopped = id
        // The ticket agent still checks the result of a session that ended, but cannot continue it.
        const reader = { ...ctx, consumedSources: createConsumedSourceSink() }
        const record = await runDevThread('dev_thread_read', { sessionId: stopped }, reader, connect)
        assert.match('notice' in record ? String(record.notice) : '', /has ended/)
        const machines = JSON.parse((await runDevMachines(reader, connect)).outputPreview!)
        assert.equal(machines.endedSessionId, stopped, 'the agent can find the session it has to check')
        await assert.rejects(runDevThread('dev_thread_send', { sessionId: stopped, requestKey: randomUUID(),
          message: 'One more turn' }, ctx, connect), /has ended/)
        const reassigned = async (assignmentRevision: { increment: number } | { decrement: number }) =>
          prisma.task.update({ where: { id: activeTask }, data: { assignmentRevision } })
        await reassigned({ increment: 1 })
        await assert.rejects(runDevThread('dev_thread_read', { sessionId: stopped }, reader, connect), /Stale/)
        assert.equal(await readableEndedSession(prisma, { workId: work.id, taskId: activeTask, teamId,
          agentId }), undefined, 'a session it may not read is not offered')
        await reassigned({ decrement: 1 })
        const branch = 'nessie/' + activeTask + '/' + work.id
        const fresh = { type: 'worktree', baseRef: 'origin/main', branch, startFromOrigin: true }
        const kept = { type: 'existing_worktree', worktreePath: '/fixture', branch }
        threadId = randomUUID()
        const next = await runDevThread('dev_thread_start', { ...args, requestKey: randomUUID() }, ctx, connect)
        assert.ok('sessionId' in next && next.sessionId === id && id !== stopped)
        assert.deepEqual(starts.map(start => start.workspace),
          mode === 'retire' ? [fresh, kept] : [fresh, kept, fresh], 'a removed worktree starts afresh')
        assert.doesNotMatch(String(starts[0]!.message), /earlier session of this ticket/)
        assert.match(String(starts[1]!.message), /earlier session of this ticket was stopped/)
        await prisma.devTicketWriter.update({ where: { id },
          data: { withdrawnAt: new Date(), releasedAt: new Date() } })
      }
      continue
    }
    await assert.rejects(runDevThread('dev_thread_start', args, ctx, connect),
      lost ? /unreachable/ : /invalid_request/)
    if (lost) {
      await prisma.$transaction(tx => changeEnvironment(tx, { organizationId, teamId, userId: seed.editorId,
        uoaMembershipVerified: true }, { action: 'delete', id: environmentId }))
      assert.ok((await prisma.devTicketWriter.findUniqueOrThrow({ where: { id } })).withdrawnAt)
      assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id } })).threadId, null)
    }
    await reconcileWithdrawnWriter(prisma, id, ctx.mcpSecrets!.resolver, connect)
    const row = await prisma.devTicketWriter.findUniqueOrThrow({ where: { id } })
    assert.ok(row.releasedAt)
    assert.equal(row.noWork, !lost)
    assert.equal(row.sessionId, lost ? threadId : null)
    assert.equal(archived, lost)
    assert.deepEqual(actions, lost ? ['t3_thread_launch', 't3_thread_list', 't3_thread_read', 't3_thread_read',
      't3_thread_interrupt', 't3_thread_organize', 't3_thread_read'] : ['t3_thread_launch'])
  }
  assert.equal(launches, 8)
}
