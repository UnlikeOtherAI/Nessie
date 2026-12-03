import assert from 'node:assert/strict'
import { randomUUID, sign } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import {
  canonicalExecutorPayload, exchangeExecutorSessionViews, EXECUTOR_HEARTBEAT_FRESHNESS_MS,
  localTicketSessionsInTransaction,
} from '@nessie/executor-manage'
import { ExecutorLocalMcpReportSchema, ticketWorkCodingSessionContext, TICKET_WORK_SWEEP_TOPIC,
  type ExecutorLocalMcpReport } from '@nessie/schemas'

import { assertLocalTicketStartAvailable } from '../../../packages/executor-manage/src/local-ticket-coding-sessions.js'
import { bridgeReport, heartbeat, pairKey } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import {
  drainSessionJobs,
  finishRuns,
  pickUp,
  reportFrom,
  sessionJobs,
  ticketOwnerKey,
  withMachinesWorld,
  type MachinesWorld,
} from './ticket-work-machines-fixture.js'
import { recoverLostTicketJobs } from '../../src/control/ticket-work-sweep.js'
import { runDatabaseTest } from './support.js'

/**
 * Session wakes against Postgres (T5; docs/standards/ticket-work-machine-access.md
 * → "A ticket's coding session wakes its work"): the heartbeat intake over two
 * reports enqueues `ticket-work.session` in the heartbeat's own transaction,
 * and the subscriber wakes the record through the ticket-work seam — a fast
 * turn inside one report exactly once, an interruption and a failure, a
 * session missing from the report as closed except at the row cap, nothing
 * from a report without the field, and nothing the agent's own read already
 * saw or that finds the work no longer active.
 */

type Ticket = {
  key: Awaited<ReturnType<typeof pairKey>>; ownerKey: string; sessionId: string; taskId: string; workId: string
}

/** One picked-up ticket working on the world's machine, with one session on record. */
const working = async (prisma: PrismaClient, world: MachinesWorld): Promise<Ticket> => {
  const [machine] = world.machines as [string]
  const { taskId, work } = await pickUp(prisma, world, 'Fix login redirect', new Set())
  assert.equal(work.status, 'active')
  const sessionId = randomUUID()
  await prisma.agentTicketWork.update({ where: { id: work.id },
    data: { sessionIds: [sessionId], executorId: machine, policyId: world.policyId } })
  return {
    key: await pairKey(prisma, machine),
    ownerKey: ticketOwnerKey(world, { executorId: machine, policyId: world.policyId, taskId }),
    sessionId,
    taskId,
    workId: work.id,
  }
}

/** One signed heartbeat from the world's machine, carrying this report (or none). */
const report = (
  client: PrismaClient,
  world: MachinesWorld,
  ticket: Ticket,
  localMcp: ExecutorLocalMcpReport | undefined,
  now = new Date(),
) => heartbeat(client, { executorId: world.machines[0]!, key: ticket.key, now,
  ...(localMcp ? { localMcp: ExecutorLocalMcpReportSchema.parse(localMcp) } : {}) })

const withTicket = (run: (world: MachinesWorld, client: PrismaClient, ticket: Ticket) => Promise<void>) =>
  withMachinesWorld(['Minis'], async (world, client) => {
    await run(world, client, await working(client, world))
  })

const keysOf = async (client: PrismaClient, workId: string) =>
  (await sessionJobs(client, workId)).map((job) => job.idempotencyKey)

runDatabaseTest('a fast turn inside one report wakes the ticket exactly once', async () => {
  await withTicket(async (world, client, ticket) => {
    const session = (turn: number, status = 'waiting_for_input') =>
      bridgeReport([{ ownerKey: ticket.ownerKey, sessionId: ticket.sessionId, status, turn }])
    await report(client, world, ticket, session(3))
    // Its first report already showed turn 3 ended; the agent saw it through its own wait.
    await client.agentTicketWork.update({ where: { id: ticket.workId },
      data: { lastObservedTurn: { [ticket.sessionId]: 3 } } })
    // Turn 4 began and ended between two heartbeats: the status reads the same, the turn moved.
    await report(client, world, ticket, session(4))
    await report(client, world, ticket, session(4))
    assert.deepEqual(await keysOf(client, ticket.workId), [
      `session:${ticket.sessionId}:3:waiting_for_input`,
      `session:${ticket.sessionId}:4:waiting_for_input`,
    ], 'one job per turn, however often the report repeats')

    const before = await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    const seen = new Set<string>()
    await drainSessionJobs(client, ticket.workId, seen)
    const deliveries = await client.agentTriggerDelivery.findMany({
      where: { source: 'session', triggerId: world.triggerId }, orderBy: { createdAt: 'asc' },
    })
    assert.deepEqual(deliveries.map((row) => [row.dedupeKey, row.status, row.errorMessage]), [
      [`session:${ticket.sessionId}:3:waiting_for_input`, 'skipped', 'no_longer_applies'],
      [`session:${ticket.sessionId}:4:waiting_for_input`, 'delivered', null],
    ], 'the turn the agent already saw is skipped, and said so')
    const woken = await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    assert.deepEqual([woken.lastWakeReason, woken.wakeCount], ['session_turn_ended', before.wakeCount + 1])
    const row = await client.message.findFirstOrThrow({
      where: { threadId: woken.threadId, metadata: { path: ['ticketWorkEvent', 'reason'], equals: 'session_turn_ended' } },
    })
    assert.equal(row.content, 'Woken: the coding session\'s turn 4 ended')
    const kickoff = await client.message.findFirstOrThrow({
      where: { threadId: woken.threadId, metadata: { path: ['ticketWorkKickoff', 'workId'], equals: ticket.workId } },
      orderBy: { createdAt: 'desc' },
    })
    assert.match(kickoff.content, /session_turn_ended: This ticket's coding session ended turn 4/)
    assert.match(kickoff.content, /when this ticket's coding session ends a turn, is interrupted, fails or closes/)

    // The job delivered twice — the queue is at least once — wakes nothing twice.
    await drainSessionJobs(client, ticket.workId, new Set())
    assert.equal(await client.agentTriggerDelivery.count({ where: { source: 'session', triggerId: world.triggerId } }), 2)
    assert.equal((await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })).wakeCount,
      before.wakeCount + 1)
  })
})

runDatabaseTest('an interruption and a failure each wake, with what to do next', async () => {
  await withTicket(async (world, client, ticket) => {
    const session = (status: string, reason?: string) => bridgeReport([{
      ownerKey: ticket.ownerKey, sessionId: ticket.sessionId, status, turn: 5, ...(reason ? { reason } : {}),
    }])
    const seen = new Set<string>()
    await report(client, world, ticket, session('working'))
    await report(client, world, ticket, session('interrupted', 'max_turn_minutes'))
    await drainSessionJobs(client, ticket.workId, seen)
    const interrupted = await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    assert.equal(interrupted.lastWakeReason, 'session_interrupted')
    const kickoff = await client.message.findFirstOrThrow({
      where: { threadId: interrupted.threadId, metadata: { path: ['ticketWorkKickoff', 'workId'], equals: ticket.workId } },
      orderBy: { createdAt: 'desc' },
    })
    assert.ok(kickoff.content.includes('interrupted in turn 5 (max_turn_minutes). '
      + 'It hit its per-turn time limit and can resume: send it "continue"'))

    await finishRuns(client, interrupted.threadId)
    await report(client, world, ticket, session('failed', 'agent_missing'))
    await drainSessionJobs(client, ticket.workId, seen)
    const failed = await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    assert.equal(failed.lastWakeReason, 'session_failed')
    assert.equal(failed.wakeCount, interrupted.wakeCount + 1)
    const delivery = await client.agentTriggerDelivery.findFirstOrThrow({
      where: { dedupeKey: `session:${ticket.sessionId}:5:failed`, triggerId: world.triggerId },
    })
    assert.deepEqual((delivery.payload as { session: unknown }).session,
      { reason: 'agent_missing', sessionId: ticket.sessionId, status: 'failed', turn: 5 })
  })
})

runDatabaseTest('a session missing from the report counts closed, but not from a report at its row cap', async () => {
  await withTicket(async (world, client, ticket) => {
    const others = (count: number) => Array.from({ length: count }, () => ({
      ownerKey: `sha256:${'c'.repeat(64)}`, sessionId: randomUUID(), status: 'waiting_for_input', turn: 1,
    }))
    const ours = { ownerKey: ticket.ownerKey, sessionId: ticket.sessionId, status: 'waiting_for_input', turn: 2 }
    const crowd = others(31)
    await report(client, world, ticket, bridgeReport([ours, ...crowd]))
    // Thirty-two other sessions and not ours: the list is full, so it proves nothing.
    await report(client, world, ticket, bridgeReport([...crowd, ...others(1)]))
    assert.ok(!(await keysOf(client, ticket.workId)).includes(`session:${ticket.sessionId}:2:closed`))
    assert.deepEqual((await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })).sessionIds,
      [ticket.sessionId])

    // The next complete scan can settle the omission without seeing the session again.
    const at = new Date()
    await report(client, world, ticket, bridgeReport(others(2), at), at)
    assert.ok((await keysOf(client, ticket.workId)).includes(`session:${ticket.sessionId}:2:closed`))
    const record = await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    assert.deepEqual(record.sessionIds, [], 'a closed session leaves the record\'s live set at once')
    const bucket = Math.floor(at.getTime() / 10_000)
    assert.ok(await client.queueJob.findUnique({ where: { idempotencyKey: `${TICKET_WORK_SWEEP_TOPIC}:machines:${bucket}` } }),
      'the dispatcher is told: the ticket\'s session quota has room again')

    await drainSessionJobs(client, ticket.workId, new Set())
    const closed = await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    assert.equal(closed.lastWakeReason, 'session_closed')
  })
})

runDatabaseTest('only a newer complete signed scan closes omitted ticket sessions and frees both roles', async () => {
  await withMachinesWorld(['Minis', 'Studio'], async (world, client) => {
    const ticket = await working(client, world)
    const [machine, other] = world.machines as [string, string]
    const reviewer = randomUUID()
    const unseen = randomUUID()
    const question = `req-${randomUUID()}`
    const now = new Date()
    const at = (offset: number) => new Date(+now + offset)
    const contextId = ticketWorkCodingSessionContext(world.policyId, ticket.taskId)
    const origin = { actorUserId: world.authorId, contextId, executorId: machine, startedAt: at(-20_000).toISOString() }
    const record = () => client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    const storedReport = async () => (await client.executor.findUniqueOrThrow({
      where: { id: machine }, select: { localMcp: true },
    })).localMcp
    const reserved = async () => {
      const roles = await client.$transaction(tx => localTicketSessionsInTransaction(tx, {
        organizationId: world.organizationId, agentId: world.agentId, actorUserId: world.authorId, executorId: machine,
        taskId: ticket.taskId, workId: ticket.workId, contextId, ownerKey: ticket.ownerKey,
      }))
      return roles.live.map(row => [row.role, row.sessionId])
    }
    const expectedRoles = [['implementer', ticket.sessionId], ['reviewer', reviewer]]
    await client.agentTicketWork.update({ where: { id: ticket.workId }, data: {
      sessionIds: [ticket.sessionId, reviewer, unseen],
      sessionOrigins: { [ticket.sessionId]: origin, [reviewer]: { ...origin, role: 'reviewer' } },
    } })
    const session = (sessionId: string, turn: number) => ({ ownerKey: ticket.ownerKey, sessionId, turn })
    const pending = { ...session(ticket.sessionId, 2), ticketQuestionId: question }
    const live = bridgeReport([pending, session(reviewer, 7)], at(-5_000))
    await report(client, world, ticket, live, at(-2_000))
    await report(client, world, ticket, live, at(-1_000))
    const questionWake = `session:${ticket.sessionId}:2:${question}`
    assert.deepEqual(await keysOf(client, ticket.workId), [questionWake])

    const stale = bridgeReport([], at(-10_000))
    const kelpie = { server: 'kelpie', available: true, observedAt: now.toISOString(), toolCount: 3 } as const
    await report(client, world, ticket, [...stale, kelpie], now)
    await report(client, world, ticket, [...bridgeReport([], at(-5_000)), kelpie], now)
    await report(client, world, ticket, [...bridgeReport([], at(10_000)), kelpie], now)
    assert.deepEqual(await storedReport(), [...live, kelpie],
      'older, conflicting and future scans leave the live row stored')
    assert.deepEqual(await reserved(), expectedRoles)
    assert.deepEqual(await keysOf(client, ticket.workId), [questionWake])
    assert.deepEqual((await record()).sessionIds, [ticket.sessionId, reviewer, unseen])

    // An empty partial result is possible even below the row cap.
    const partial = bridgeReport([], at(-3_000))
    partial[0]!.codingSessionsVerifiedComplete = false
    await report(client, world, ticket, partial, now)
    const partialOrigins = (await record()).sessionOrigins
    await report(client, world, ticket, stale, now)
    assert.deepEqual(await storedReport(), partial, 'the stale complete scan cannot replace the partial snapshot')
    assert.deepEqual((await record()).sessionOrigins, partialOrigins)
    assert.deepEqual((await record()).sessionIds, [ticket.sessionId, reviewer, unseen])
    assert.deepEqual(await reserved(), expectedRoles)

    // A heartbeat may report no MCP servers at all. Its envelope still fences a delayed scan.
    await report(client, world, ticket, [], now)
    await report(client, world, ticket, [], at(-6_000))
    await report(client, world, ticket, bridgeReport([], at(-4_000)), at(1))
    assert.deepEqual(await storedReport(), [])
    assert.deepEqual(await reserved(), expectedRoles)
    assert.deepEqual(await keysOf(client, ticket.workId), [questionWake])

    // Neither a complete scan of another machine nor a foreign-owner close can release these IDs.
    await reportFrom(client, other, bridgeReport([pending, session(reviewer, 7)]))
    await reportFrom(client, other, bridgeReport([]))
    const foreign = [ticket.sessionId, reviewer].map(sessionId => ({
      ...session(sessionId, 99), ownerKey: `sha256:${'c'.repeat(64)}`, status: 'closed',
    }))
    const foreignOnly = bridgeReport(foreign, at(10))
    await report(client, world, ticket, foreignOnly, at(20))
    const conflicting = [...foreign, { ...session(reviewer, 99), status: 'closed' }]
    await report(client, world, ticket, bridgeReport(conflicting, at(30)), at(40))
    await report(client, world, ticket, stale, at(50))
    assert.deepEqual(await storedReport(), foreignOnly)
    assert.deepEqual(await keysOf(client, ticket.workId), [questionWake])
    assert.deepEqual((await record()).sessionIds, [ticket.sessionId, reviewer, unseen])

    const complete = bridgeReport([], at(60))
    await report(client, world, ticket, complete, at(70))
    await report(client, world, ticket, complete, at(80))
    assert.deepEqual((await record()).sessionIds, [unseen])
    assert.deepEqual(await reserved(), [])
    assert.deepEqual((await keysOf(client, ticket.workId)).sort(), [
      questionWake, `session:${ticket.sessionId}:2:closed`, `session:${reviewer}:7:closed`,
    ].sort())
  })
})

runDatabaseTest('a report without the field, or no report at all, infers nothing', async () => {
  await withTicket(async (world, client, ticket) => {
    await report(client, world, ticket, bridgeReport([
      { ownerKey: ticket.ownerKey, sessionId: ticket.sessionId, status: 'working', turn: 1 },
    ]))
    // The bridge was not asked this time: absent means not asked, never none.
    const unasked = [{
      available: true, observedAt: new Date().toISOString(), server: 'coding-sessions',
    }] as ExecutorLocalMcpReport
    await report(client, world, ticket, unasked)
    await report(client, world, ticket, undefined)
    assert.deepEqual(await keysOf(client, ticket.workId), [])
    assert.deepEqual((await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })).sessionIds,
      [ticket.sessionId])
  })
})

for (const delay of [0, 5_000]) runDatabaseTest(
  `a ${delay ? 'newer' : 'same-time'} missing-bridge heartbeat preserves the last positive scan for closure`,
  async () => {
    await withTicket(async (world, client, ticket) => {
      const executorId = world.machines[0]!
      const observedAt = new Date()
      const disconnectedAt = new Date(+observedAt + delay)
      const envelopeAt = new Date(+disconnectedAt + 1_000)
      const work = () => client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
      const snapshot = () => client.executor.findUniqueOrThrow({ where: { id: executorId },
        select: { localMcp: true, localMcpObservedAt: true } })
      const live = bridgeReport([{ ownerKey: ticket.ownerKey, sessionId: ticket.sessionId, turn: 7 }], observedAt)
      await report(client, world, ticket, live, observedAt)
      assert.equal(await client.executorHostSession.count({ where: { executorId, sessionId: ticket.sessionId } }), 0)

      await report(client, world, ticket, [], disconnectedAt)
      assert.deepEqual(await snapshot(), { localMcp: [], localMcpObservedAt: disconnectedAt })
      assert.deepEqual((await work()).sessionIds, [ticket.sessionId])
      assert.deepEqual(await keysOf(client, ticket.workId), [])

      const delayed = bridgeReport([], disconnectedAt)
      await report(client, world, ticket, delayed, envelopeAt)
      assert.deepEqual((await snapshot()).localMcp, [])
      assert.deepEqual(await keysOf(client, ticket.workId), [])
      const completeAt = new Date(+envelopeAt + 1_000)
      const complete = bridgeReport([], completeAt)
      await report(client, world, ticket, complete, completeAt)
      await report(client, world, ticket, complete, completeAt)
      assert.deepEqual((await work()).sessionIds, [])
      assert.deepEqual(await keysOf(client, ticket.workId), [`session:${ticket.sessionId}:7:closed`])
    })
  },
)

runDatabaseTest('a verified scan recovers a pre-upgrade omission from the original signed relay sighting', async () => {
  await withMachinesWorld(['Minis', 'Studio'], async (world, client) => {
    const ticket = await working(client, world)
    const [executorId, other] = world.machines as [string, string]
    const foreignOwner = `sha256:${'c'.repeat(64)}`
    const retained = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string]
    const [conflict, wrongOwner, unstamped, imported, otherMachine] = retained
    const row = (sessionId: string, ownerKey = ticket.ownerKey) => ({
      sessionId, ownerKey, agent: 'codex' as const, root: 'work', title: 'Fix login redirect',
      status: 'working' as const, updatedAt: new Date().toISOString(), turn: 88,
    })
    const executor = await client.executor.findUniqueOrThrow({ where: { id: executorId } })
    const observedAt = new Date()
    const payload = { executorId, connectionEpoch: executor.activeConnectionEpoch.toString(),
      observedAt: observedAt.toISOString(), frames: [],
      sessions: [row(ticket.sessionId), row(conflict), row(wrongOwner, foreignOwner)] }
    const signed = canonicalExecutorPayload('nessie.executor.daemon.session_view.v1', payload)
    const signature = sign(null, Buffer.from(signed), ticket.key).toString('base64url')
    await exchangeExecutorSessionViews(client, 'test-history-only', { ...payload, signature }, observedAt)
    const hostKey = { executorId_sessionId: { executorId, sessionId: ticket.sessionId } }
    const firstSeen = (await client.executorHostSession.findUniqueOrThrow({ where: hostKey })).firstObservedAt
    assert.ok(firstSeen)
    const at = (offset: number) => new Date(+firstSeen + offset)
    // The old paged relay could mark a still-retained session closed. Only the first sighting survives as evidence.
    await client.executorHostSession.update({ where: hostKey, data: { status: 'closed' } })
    const source = { executorId, environmentId: randomUUID(), physicalRootKey: randomUUID(),
      admittedRootKey: 'history-fixture', databaseIdentity: 'history-database',
      environmentIdentity: 'history-environment' }
    const identity = { organizationId: world.organizationId, teamId: world.teamId, userId: world.authorId,
      subject: 'history-fixture', externalOrgId: 'history-org', externalTeamId: 'history-team' }
    await client.executorT3Environment.create({ data: { executorId, environmentId: source.environmentId } })
    await client.executorT3SourceRoot.create({ data: { executorId, environmentId: source.environmentId,
      physicalRootKey: source.physicalRootKey, availability: 'available', captureGeneration: 'history:first' } })
    const issuer = await client.executorT3ImportIssuer.create({ data: { ...source, ...identity,
      id: randomUUID(), requestId: randomUUID(), executorRevision: 1, keyId: 'a'.repeat(64), publicKey: 'test-only',
      challenge: {}, challengeDigest: 'b'.repeat(64), expiresAt: at(180_000),
    } })
    const grant = await client.executorT3ImportGrant.create({ data: { ...source, ...identity,
      id: randomUUID(), requestId: randomUUID(), issuerEnrollmentId: issuer.id, generation: randomUUID(),
      captureGeneration: 'history:first', executorRevision: 1, connectionEpoch: executor.activeConnectionEpoch,
      selection: { kind: 'whole_source' }, challenge: {}, challengeDigest: 'c'.repeat(64), humanAuthority: {},
      challengeExpiresAt: at(180_000), expiresAt: at(120_000),
    } })
    const indexed = (id: string) => ({ executorId, sessionId: id, ownerKey: ticket.ownerKey,
      agent: 'codex', root: 'work', title: 'Fix login redirect', status: 'working',
      reportedAt: firstSeen, requestedUntil: new Date(0) })
    await client.executorHostSession.createMany({ data: [
      indexed(unstamped),
      { ...indexed(imported), importGrantId: grant.id, firstObservedAt: firstSeen },
      { ...indexed(otherMachine), executorId: other, firstObservedAt: firstSeen },
    ] })
    const legacyPolicy = randomUUID()
    const originless = randomUUID()
    const remainingIds = [...retained, legacyPolicy, originless]
    const sessionIds = [ticket.sessionId, ...remainingIds]
    const origin = { executorId, actorUserId: world.authorId, startedAt: at(187).toISOString(),
      contextId: ticketWorkCodingSessionContext(world.policyId, ticket.taskId) }
    const work = () => client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    await client.agentTicketWork.update({ where: { id: ticket.workId }, data: {
      sessionIds, sessionOrigins: {
        [ticket.sessionId]: origin,
        ...Object.fromEntries(retained.map(id => [id, { ...origin, role: 'reviewer' }])),
        [legacyPolicy]: { executorId, policyId: world.policyId, startedAt: origin.startedAt },
      },
    } })
    const run = await client.run.findFirstOrThrow({
      where: { threadId: (await work()).threadId }, select: { id: true },
    })
    const revision = await client.executorCapabilityRevision.findFirstOrThrow({ where: { executorId } })
    const checkStart = (role: 'implementer' | 'reviewer') => client.$transaction(async tx => {
      const candidate = await tx.executorAvailabilityCandidate.create({ data: {
        actorUserId: world.authorId, agentId: world.agentId, executorId, runId: run.id,
        authorizationRevision: executor.authorizationRevision, capabilityRevisionId: revision.id,
        handleDigest: randomUUID(), operationKeys: ['mcp.call'], expiresAt: at(180_000),
      } })
      const binding = await tx.executorBinding.create({ data: {
        candidateHandleDigest: candidate.handleDigest, capabilityRevisionId: revision.id, executorId, runId: run.id,
        authorizationRevision: executor.authorizationRevision, operationKey: 'mcp.call', fence: 1n,
        codingSessionOwnerKey: ticket.ownerKey, ticketWorkId: ticket.workId,
      } })
      await assertLocalTicketStartAvailable(tx, binding.id, ticket.workId, world.agentId, role)
      await tx.executorBinding.delete({ where: { id: binding.id } })
      await tx.executorAvailabilityCandidate.delete({ where: { id: candidate.id } })
    })

    const scan = (offset: number, verified: boolean, rows: Parameters<typeof bridgeReport>[0] = []) => {
      const atScan = at(offset)
      const mcp = bridgeReport(rows, atScan)
      mcp[0]!.codingSessionsVerifiedComplete = verified
      return report(client, world, ticket, mcp, atScan)
    }
    // Model a deployed legacy removal of the live row from localMcp before the omitted-evidence map existed.
    await scan(10_000, false)
    await scan(EXECUTOR_HEARTBEAT_FRESHNESS_MS / 2, true)
    assert.deepEqual((await work()).sessionIds, sessionIds, 'a scan inside the clock allowance cannot close the work')
    await assert.rejects(checkStart('implementer'), /has yet to confirm its implementer session/u)
    await scan(EXECUTOR_HEARTBEAT_FRESHNESS_MS + 100, true)
    assert.deepEqual((await work()).sessionIds, sessionIds, 'the sighting can predate the recorded start')
    await scan(EXECUTOR_HEARTBEAT_FRESHNESS_MS + 5_000, false)
    assert.deepEqual(await keysOf(client, ticket.workId), [])
    await reportFrom(client, other, bridgeReport([]))
    assert.deepEqual(await keysOf(client, ticket.workId), [], 'only the original Computer can settle the retained IDs')
    const conflictRow = { sessionId: conflict, ownerKey: foreignOwner, status: 'closed' }
    await scan(EXECUTOR_HEARTBEAT_FRESHNESS_MS + 20_000, true, [conflictRow, row(conflict)])
    assert.deepEqual((await work()).sessionIds, sessionIds, 'one mixed-owner scan settles no retained IDs')
    const closureAt = EXECUTOR_HEARTBEAT_FRESHNESS_MS + 30_000
    await scan(closureAt, true, [conflictRow])
    await scan(closureAt, true, [conflictRow])
    assert.deepEqual((await work()).sessionIds, remainingIds)
    await checkStart('implementer')
    await assert.rejects(checkStart('reviewer'), /has yet to confirm its reviewer session/u)
    assert.deepEqual(await keysOf(client, ticket.workId), [`session:${ticket.sessionId}:0:closed`])
    const before = await work()
    await drainSessionJobs(client, ticket.workId, new Set())
    await drainSessionJobs(client, ticket.workId, new Set())
    const after = await work()
    assert.equal(after.wakeCount, before.wakeCount + 1)
    assert.equal(after.lastWakeReason, 'session_closed')
  })
})

runDatabaseTest('historical parked work ignores turns, and active work continues beyond the former wake limit', async () => {
  await withTicket(async (world, client, ticket) => {
    const session = (turn: number) =>
      bridgeReport([{ ownerKey: ticket.ownerKey, sessionId: ticket.sessionId, status: 'waiting_for_input', turn }])
    const seen = new Set<string>()
    await client.agentTicketWork.update({ where: { id: ticket.workId }, data: { status: 'parked' } })
    await report(client, world, ticket, session(1))
    await drainSessionJobs(client, ticket.workId, seen)
    const parked = await client.agentTriggerDelivery.findFirstOrThrow({
      where: { dedupeKey: `session:${ticket.sessionId}:1:waiting_for_input`, triggerId: world.triggerId },
    })
    assert.deepEqual([parked.status, parked.errorMessage], ['skipped', 'no_longer_applies'])

    // Old wake counters do not stop active work.
    await client.agentTicketWork.update({ where: { id: ticket.workId }, data: { status: 'active', wakeCount: 30 } })
    await report(client, world, ticket, session(2))
    await drainSessionJobs(client, ticket.workId, seen)
    const stopped = await client.agentTicketWork.findUniqueOrThrow({ where: { id: ticket.workId } })
    assert.deepEqual([stopped.status, stopped.stateReason], ['active', null])
  })
})

runDatabaseTest('a trigger in error wakes nothing, and a session job the queue gave up on is dispatched once more', async () => {
  await withTicket(async (world, client, ticket) => {
    const session = (turn: number) =>
      bridgeReport([{ ownerKey: ticket.ownerKey, sessionId: ticket.sessionId, status: 'waiting_for_input', turn }])
    await report(client, world, ticket, session(1))
    await client.agentTrigger.update({ where: { id: world.triggerId }, data: { status: 'error' } })
    await drainSessionJobs(client, ticket.workId, new Set())
    const off = await client.agentTriggerDelivery.findFirstOrThrow({
      where: { dedupeKey: `session:${ticket.sessionId}:1:waiting_for_input`, triggerId: world.triggerId },
    })
    assert.deepEqual([off.status, off.errorMessage], ['skipped', 'trigger_disabled'])

    // Back on; the next turn's job dies with its worker, and the sweep's recovery dispatches it.
    await client.agentTrigger.update({ where: { id: world.triggerId }, data: { status: 'active' } })
    await report(client, world, ticket, session(2))
    const [, lost] = await sessionJobs(client, ticket.workId)
    assert.ok(lost)
    await client.queueJob.update({ where: { id: lost.id }, data: { status: 'dead' } })
    assert.ok(await recoverLostTicketJobs(client, new Date(), 20, localFixtureAdmission(client)) >= 1)
    const woken = await client.agentTriggerDelivery.findFirstOrThrow({
      where: { dedupeKey: `session:${ticket.sessionId}:2:waiting_for_input`, triggerId: world.triggerId },
    })
    assert.equal(woken.status, 'delivered')
  })
})
