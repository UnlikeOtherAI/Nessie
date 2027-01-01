import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { ExecutorSessionConversation } from '@nessie/schemas'

import {
  changeExecutorSessionShare, CODING_SESSION_START_TOOL_NAME, executorCodingSessionOwnerKey,
  readExecutorSessionStartFacts, readExecutorSessionStartOutcome, readExecutorSessionView,
  requestExecutorCodingSessionClose, requestExecutorSessionAction, resolveExecutorSessionStartCandidate,
} from '../src/index.js'
import { encryptExecutorCommandJson } from '../src/executor-command-codec.js'
import {
  CODING_SESSIONS_FACTS, LOCAL_APPS, launchLocalApps, leaseTestPrisma, localAppsDescriptor,
  seedLeaseWorld, type LeaseWorld,
} from './lease-fixture.js'
import { dbTest, liveWorld, secret } from './live-sessions-fixture.js'

/**
 * Dev's New session, the executor-manage half (docs/standards/dev-section.md →
 * "Starting a session"): who is answered, what the computer offers, the one
 * choice the launch binds, what came of the start — and that a session the
 * Personal Assistant started for its owner takes the owner's Close, follow-up
 * and interrupt like any other.
 */

const CODEX_FACTS = { ...CODING_SESSIONS_FACTS, agents: ['claude', 'codex'],
  permissionMode: { claude: 'acceptEdits', codex: 'workspace-write' }, rootNames: ['nessie', 'web'] }

const withWorld = async (run: (world: LeaseWorld) => Promise<void>) => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  try { await run(world) } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
}

const offerCodex = (world: LeaseWorld, facts: Record<string, unknown> = CODEX_FACTS) => {
  const descriptor = localAppsDescriptor(1, LOCAL_APPS, { codingSessions: facts, mcpServers: ['coding-sessions'] })
  return world.prisma.executorCapabilityRevision.updateMany({
    where: { executorId: world.executorId }, data: { descriptor, localPolicyDigest: descriptor.localPolicyDigest },
  })
}

dbTest('a reserved Computer never offers ordinary start roots, even to its owner', async () => {
  await withWorld(async world => {
    await offerCodex(world)
    const { organizationId, executorId, prisma } = world
    const project = await prisma.project.create({ data: { name: 'reserved', organizationId } })
    try {
      const profile = { projectId: project.id, organizationId, machineId: executorId, revision: randomUUID(),
        teamId: randomUUID(), environmentId: randomUUID(), configDigest: 'fixture', root: 'client',
        host: 'github.com', repositoryId: randomUUID(), repository: 'org/repo', kind: 'github', login: 'user' }
      await prisma.devTicketIsolation.create({ data: profile })
      assert.deepEqual(await readExecutorSessionStartFacts(prisma, world.holderContext, executorId),
        { rootNames: [], unavailable: 'coding_sessions_off' })
      const second = await prisma.project.create({ data: { name: 'second', organizationId } })
      try {
        await assert.rejects(prisma.devTicketIsolation.create({ data: { ...profile, projectId: second.id,
          environmentId: randomUUID(), revision: randomUUID(), repositoryId: randomUUID(), root: 'other' } }),
        { code: 'P2002' })
      } finally { await prisma.project.delete({ where: { id: second.id } }) }
    } finally { await prisma.project.delete({ where: { id: project.id } }) }
  })
})

dbTest('only the pairing owner in the selected team is answered, with the reviewed folder names', async () => {
  await withWorld(async (world) => {
    await offerCodex(world)
    const facts = () => readExecutorSessionStartFacts(world.prisma, world.holderContext, world.executorId)
    assert.deepEqual(await facts(), { rootNames: ['nessie', 'web'], unavailable: null })
    await assert.rejects(readExecutorSessionStartFacts(world.prisma, world.adminContext, world.executorId),
      { code: 'EXECUTOR_NOT_FOUND' }, 'another administrator of the computer')
    await assert.rejects(readExecutorSessionStartFacts(world.prisma, world.memberContext, world.executorId),
      { code: 'EXECUTOR_NOT_FOUND' }, 'a member of the organisation')
    const project = await world.prisma.project.create({ data: { name: 'other', organizationId: world.organizationId } })
    const team = await world.prisma.team.create({ data: { name: 'other', projectId: project.id } })
    try {
      const elsewhere = { ...world.holderContext, tenant: { ...world.holderContext.tenant, teamId: team.id } }
      await assert.rejects(readExecutorSessionStartFacts(world.prisma, elsewhere, world.executorId),
        { code: 'EXECUTOR_NOT_FOUND' }, 'the owner standing in another team')
    } finally {
      await world.prisma.team.delete({ where: { id: team.id } })
      await world.prisma.project.delete({ where: { id: project.id } })
    }

    await world.prisma.executor.update({ where: { id: world.executorId }, data: { ownerPausedAt: new Date() } })
    assert.deepEqual(await facts(), { rootNames: [], unavailable: 'computer_paused' })
    await world.prisma.executor.update({ where: { id: world.executorId }, data: { status: 'offline' } })
    assert.equal((await facts()).unavailable, 'computer_offline')
    await world.prisma.executor.update({ where: { id: world.executorId },
      data: { ownerPausedAt: null, status: 'online' } })
    await offerCodex(world, CODING_SESSIONS_FACTS)
    assert.equal((await facts()).unavailable, 'codex_missing', 'Claude Code alone is not Codex')
    // Only a bridge that also fronts sessions found open on the computer may name no folder.
    await offerCodex(world, { ...CODEX_FACTS, existingSessions: true, rootNames: [] })
    assert.equal((await facts()).unavailable, 'roots_missing')
    await world.prisma.executorCapabilityRevision.updateMany({ where: { executorId: world.executorId },
      data: { descriptor: localAppsDescriptor(1) } })
    assert.equal((await facts()).unavailable, 'coding_sessions_off')
  })
})

dbTest('the launch binds the agent’s own choice on this computer, and nothing is granted for it', async () => {
  await withWorld(async (world) => {
    await offerCodex(world)
    const choose = (agentId: string) => resolveExecutorSessionStartCandidate(world.prisma, world.holderContext,
      { agentId, executorId: world.executorId })
    assert.ok('handle' in await choose(world.agentId))
    const stranger = await world.prisma.agent.create({ data: { name: 'Other', organizationId: world.organizationId } })
    try {
      assert.deepEqual(await choose(stranger.id), { reason: 'assistant_no_access' })
      assert.equal(await world.prisma.executorAgentOperationGrant.count({ where: { agentId: stranger.id } }), 0)
    } finally {
      await world.prisma.executorAvailabilityCandidate.deleteMany({ where: { agentId: stranger.id } })
      await world.prisma.agent.delete({ where: { id: stranger.id } })
    }
    await world.prisma.executor.update({ where: { id: world.executorId }, data: { status: 'offline' } })
    assert.deepEqual(await choose(world.agentId), { reason: 'computer_offline' })
  })
})

dbTest('a start reads as starting, waiting, started or refused from its runs and the call’s own result', async () => {
  await withWorld(async (world) => {
    const { bindings, message, run } = await launchLocalApps(world)
    const outcome = () => readExecutorSessionStartOutcome(world.prisma, secret, message.id, world.holderContext)
    await world.prisma.run.update({ where: { id: run.id }, data: { status: 'running' } })
    assert.deepEqual(await outcome(), { state: 'starting' })
    await world.prisma.run.update({ where: { id: run.id }, data: { status: 'waiting_approval' } })
    assert.deepEqual(await outcome(), { state: 'waiting_approval' })
    // The approval's continuation re-issues the call; its result names the session.
    await world.prisma.run.update({ where: { id: run.id }, data: { status: 'completed' } })
    const continuation = await world.prisma.run.create({ data: { agentId: world.agentId,
      continuationOfRunId: run.id, status: 'running', threadId: world.threadId } })
    assert.deepEqual(await outcome(), { state: 'starting' }, 'the continuation has not called yet')
    const binding = bindings.find((entry) => entry.operationKey === 'mcp.call')!
    const answer = async (document: Record<string, unknown>) => {
      const toolCall = await world.prisma.toolCall.create({ data: {
        agentId: world.agentId, executorBindingId: binding.bindingId, inputSummary: 'start',
        runId: continuation.id, startedAt: new Date(), toolName: CODING_SESSION_START_TOOL_NAME,
      } })
      const job = await world.prisma.queueJob.create({ data: {
        idempotencyKey: `lease-test:${world.executorId}:${toolCall.id}`, payload: {}, topic: 'executor.command',
      } })
      await world.prisma.executorCommand.create({ data: {
        argumentDigest: 'test', bindingId: binding.bindingId, queueJobId: job.id, state: 'result_acknowledged',
        resultCiphertext: encryptExecutorCommandJson(secret, document), toolCallId: toolCall.id,
      } })
    }
    await answer({ content: [{ type: 'text', text: JSON.stringify({ code: 'coding_session_root_unknown',
      message: 'Unknown root.' }) }], isError: true })
    assert.deepEqual(await outcome(), { code: 'coding_session_root_unknown', state: 'refused' })
    const sessionId = randomUUID()
    await new Promise((resolve) => setTimeout(resolve, 5))
    await answer({ content: [{ type: 'text', text: JSON.stringify({ sessionId, status: 'starting' }) }] })
    assert.deepEqual(await outcome(), { state: 'starting' }, 'the new page cannot resolve an unreported session yet')
    await world.prisma.executorHostSession.create({ data: {
      executorId: world.executorId, sessionId, ownerKey: executorCodingSessionOwnerKey(world.executorId,
        { actorUserId: world.holderId, agentId: world.agentId }),
      title: 'New session', agent: 'codex', root: 'nessie', status: 'working',
      reportedAt: new Date(), firstObservedAt: new Date(), requestedUntil: new Date(0),
    } })
    assert.deepEqual(await outcome(), { sessionId, state: 'started' }, 'the latest call is the one that counts')
    const ended = await launchLocalApps(world)
    assert.deepEqual(await readExecutorSessionStartOutcome(world.prisma, secret, ended.message.id, world.holderContext),
      { code: 'not_started', state: 'refused' }, 'a run that ended without the call started nothing')
  })
})

dbTest('a session the assistant started for its owner takes the owner’s input, interrupt and Close', async () => {
  const live = await liveWorld()
  const { prisma, world, exchange, summary } = live
  const sessionId = randomUUID()
  const input = { executorId: world.executorId, sessionId }
  // The owner space of a session the Personal Assistant starts is its agent id and its owner's,
  // derived exactly as for any agent, so the world's agent stands in for it.
  const ownerKey = executorCodingSessionOwnerKey(world.executorId,
    { actorUserId: world.holderId, agentId: world.agentId })
  const conversation: ExecutorSessionConversation = {
    messages: [], truncated: false, capturedAt: new Date().toISOString(), sendMode: 'managed', canInterrupt: true,
  }
  try {
    await exchange({ sessions: [summary(sessionId, 'working', { ownerKey })] })
    await readExecutorSessionView(prisma, secret, world.holderContext, input, live.now())
    await exchange({ frames: [{ sessionId, ownerKey, screen: null, conversation }] })
    const member = await prisma.user.findUniqueOrThrow({ where: { id: world.memberId } })
    await changeExecutorSessionShare(prisma, world.holderContext, input, { email: member.email })
    const act = (actor: typeof world.holderContext, body: { kind: 'managed' | 'interrupt'; message?: string }) =>
      requestExecutorSessionAction(prisma, secret, actor, input, { id: randomUUID(), ...body }, live.now())
    assert.equal((await act(world.holderContext, { kind: 'managed', message: 'Also run the tests' })).state, 'pending')
    assert.equal((await act(world.holderContext, { kind: 'interrupt' })).state, 'pending')
    await assert.rejects(act(world.memberContext, { kind: 'interrupt' }), /Session not found/,
      'a person it is shared with only reads')
    await prisma.executor.update({ where: { id: world.executorId }, data: { localMcp: [{
      available: true, codingSessions: [summary(sessionId, 'working', { ownerKey })],
      observedAt: new Date().toISOString(), server: 'coding-sessions',
    }] as never } })
    const close = (actor: typeof world.holderContext) =>
      requestExecutorCodingSessionClose(prisma, actor, { executorId: world.executorId, ownerKey, sessionId })
    await assert.rejects(close(world.memberContext), { code: 'EXECUTOR_NOT_FOUND' }, 'nor does the reader close it')
    assert.deepEqual(await close(world.holderContext), { created: true })
  } finally { await live.cleanup() }
})
