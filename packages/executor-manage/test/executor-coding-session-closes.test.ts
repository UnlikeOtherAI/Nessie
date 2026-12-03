import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { EXECUTOR_CODING_SESSION_CLOSE_MAXIMUM, EXECUTOR_CODING_SESSION_REPORT_MAXIMUM,
  type ExecutorCodingSessionSummary, type ExecutorLocalMcpReport } from '@nessie/schemas'

import {
  canonicalExecutorPayload,
  assertExecutorMcpCallPayload,
  exchangeExecutorSessionViews,
  confirmExecutorAccessChange,
  endExecutorConversationLease,
  executorCodingSessionOwnerKey,
  expireExecutorConversationLeases,
  prepareExecutorAccessChange,
  removePrivateAssignment,
  reportExecutorHeartbeat,
  requestExecutorCodingSessionClose,
  transitionExecutorLifecycle,
  type ExecutorAccessChange,
} from '../src/index.js'
import {
  launchLocalApps,
  leaseTestPrisma,
  seedLeaseWorld,
  type LeaseWorld,
  type LeaseWorldOptions,
} from './lease-fixture.js'

/**
 * Close requests for coding sessions against real rows
 * (docs/executor-protocol/host-coding-sessions-containment.md → "Teardown reaches the
 * machine"): written in the transaction of every lease end, access withdrawal
 * and machine fence, for the owner keys the daemon itself derives; carried on
 * every heartbeat, oldest first, until a report taken after the request shows
 * it done, or for a day.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const OWNED: LeaseWorldOptions = { codingSessions: true, pairingOwner: 'holder', scope: 'private' }

const withWorld = async (options: LeaseWorldOptions, run: (world: LeaseWorld) => Promise<void>): Promise<void> => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, options)
  try {
    await run(world)
  } finally {
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  }
}

/** The daemon's derivation, spelled out: `sha256:` + hex SHA-256 of `executorId|agentId|actorUserId`. */
const ownerKeyOf = (executorId: string, agentId: string, actorUserId: string): string =>
  `sha256:${createHash('sha256').update(`${executorId}|${agentId}|${actorUserId}`).digest('hex')}`

const holderKey = (world: LeaseWorld): string => ownerKeyOf(world.executorId, world.agentId, world.holderId)

const closeRows = (world: LeaseWorld, where: Prisma.ExecutorCodingSessionCloseRequestWhereInput = {}) =>
  world.prisma.executorCodingSessionCloseRequest.findMany({
    where: { executorId: world.executorId, ...where },
    orderBy: { createdAt: 'asc' },
  })

const openRows = (world: LeaseWorld) => closeRows(world, { resolvedAt: null })

const confirm = async (world: LeaseWorld, change: ExecutorAccessChange) => {
  const prepared = await prepareExecutorAccessChange(world.prisma, world.adminContext, {
    executorId: world.executorId, change,
  })
  return confirmExecutorAccessChange(world.prisma, world.adminContext, {
    accessChangeId: prepared.accessChangeId, confirmationToken: prepared.confirmationToken,
    freshVerificationSatisfied: true,
  })
}

dbTest('a lease ended by its holder asks the machine to close their coding sessions', async () => {
  await withWorld(OWNED, async (world) => {
    const launch = await launchLocalApps(world)
    assert.equal((await closeRows(world)).length, 0, 'a launch asks for nothing')
    await endExecutorConversationLease(world.prisma, world.holderContext, { leaseId: launch.lease.id })
    const [row, ...rest] = await closeRows(world)
    assert.equal(rest.length, 0)
    assert.ok(row)
    assert.equal(row.ownerKey, holderKey(world), 'the key the daemon derives for that owner')
    assert.equal(row.reason, 'lease_ended')
    assert.equal(row.requestedByUserId, world.holderId)
    assert.equal(row.sessionId, null)
    assert.equal(row.resolvedAt, null)
  })
})

dbTest('the owner’s other live lease keeps the sessions; its last lease’s end, or expiry, closes them', async () => {
  await withWorld(OWNED, async (world) => {
    // Two launches in the same room, each its own conversation: one owner.
    const first = await launchLocalApps(world)
    const second = await launchLocalApps(world)
    await endExecutorConversationLease(world.prisma, world.holderContext, { leaseId: first.lease.id })
    assert.equal((await closeRows(world)).length, 0, 'another conversation may be driving them')
    // Only this world's lease is aged: the sweep is machine-wide, and other
    // suites' leases share the database.
    await world.prisma.executorConversationLease.update({
      where: { id: second.lease.id }, data: { idleExpiresAt: new Date(Date.now() - 1_000) },
    })
    await expireExecutorConversationLeases(world.prisma)
    const [row] = await closeRows(world)
    assert.equal(row?.reason, 'lease_ended')
    assert.equal(row?.requestedByUserId, null, 'nobody asked: the lease ran out')
    assert.equal((await world.prisma.executorConversationLease.findUniqueOrThrow({ where: { id: second.lease.id } })).endedReason, 'expired')
  })
})

dbTest('a fence that also finds an expired lease of the owner closes their sessions for the fence', async () => {
  const fences = [
    {
      reason: 'executor_paused',
      run: (world: LeaseWorld) => transitionExecutorLifecycle(world.prisma, world.adminContext, {
        executorId: world.executorId, action: 'pause',
      }),
    },
    {
      reason: 'access_revoked',
      run: (world: LeaseWorld) => confirm(world, { kind: 'agent_executor_grant', agentId: world.agentId, state: 'denied' }),
    },
  ] as const
  for (const fence of fences) {
    // The fence reads the owner's leases in no promised order, so each of the
    // two takes a turn as the one already past its idle window; the other is
    // used after that, as a dispatch would, and is still live.
    for (const expiredIndex of [0, 1]) {
      await withWorld(OWNED, async (world) => {
        const leases = [await launchLocalApps(world), await launchLocalApps(world)].map((launch) => launch.lease.id)
        const expired = leases[expiredIndex]!
        const live = leases[1 - expiredIndex]!
        await world.prisma.executorConversationLease.update({
          where: { id: expired }, data: { idleExpiresAt: new Date(Date.now() - 1_000) },
        })
        await world.prisma.executorConversationLease.update({ where: { id: live }, data: { lastUsedAt: new Date() } })
        await fence.run(world)
        const ended = await world.prisma.executorConversationLease.findMany({
          where: { id: { in: leases } }, select: { endedReason: true, id: true },
        })
        assert.deepEqual(
          Object.fromEntries(ended.map((lease) => [lease.id, lease.endedReason])),
          { [expired]: 'expired', [live]: fence.reason },
        )
        assert.deepEqual((await openRows(world)).map((row) => [row.ownerKey, row.reason, row.requestedByUserId]), [
          [holderKey(world), fence.reason, world.adminId],
        ], `the ${fence.reason} speaks for the owner, not the expiry it found on the way`)
      })
    }
  }
})

dbTest('a relaunch in the same conversation withdraws the close its replaced lease asked for', async () => {
  await withWorld({ ...OWNED, agentConversation: true }, async (world) => {
    await launchLocalApps(world)
    await launchLocalApps(world)
    const rows = await closeRows(world)
    assert.equal(rows.length, 1, 'the replaced lease asked')
    assert.ok(rows[0]?.resolvedAt, 'and the new lease withdrew it in the same transaction')
    assert.equal((await openRows(world)).length, 0)
  })
})

dbTest('a relaunch withdraws only an ended lease’s close, never a revocation’s or a pause’s', async () => {
  for (const reason of ['access_revoked', 'executor_paused'] as const) {
    await withWorld({ ...OWNED, agentConversation: true }, async (world) => {
      await world.prisma.executorCodingSessionCloseRequest.create({ data: {
        executorId: world.executorId, ownerKey: holderKey(world), reason, requestedByUserId: world.adminId,
      } })
      await launchLocalApps(world)
      await launchLocalApps(world)
      assert.deepEqual((await openRows(world)).map((row) => row.reason), [reason],
        'the authority those sessions ran under ended; a new lease does not bring it back')
    })
  }
})

dbTest('a machine that never offered the bridge is asked to close nothing, unless its report lists the bridge', async () => {
  const bare = { ...OWNED, codingSessions: false }
  await withWorld(bare, async (world) => {
    const launch = await launchLocalApps(world)
    await endExecutorConversationLease(world.prisma, world.holderContext, { leaseId: launch.lease.id })
    await confirm(world, { kind: 'agent_executor_grant', agentId: world.agentId, state: 'denied' })
    await transitionExecutorLifecycle(world.prisma, world.adminContext, { executorId: world.executorId, action: 'pause' })
    assert.equal((await closeRows(world)).length, 0, 'no bridge, nothing a close could reach')
  })
  await withWorld(bare, async (world) => {
    // A daemon still fronting a bridge its review no longer names reports it, and its sessions still close.
    await listSessions(world, [{ ownerKey: holderKey(world) }])
    const launch = await launchLocalApps(world)
    await endExecutorConversationLease(world.prisma, world.holderContext, { leaseId: launch.lease.id })
    assert.deepEqual((await openRows(world)).map((row) => row.ownerKey), [holderKey(world)])
  })
})

dbTest('withdrawing the agent’s access, or the owner’s place on the roster, closes what it reached', async () => {
  await withWorld(OWNED, async (world) => {
    await launchLocalApps(world)
    await confirm(world, { kind: 'agent_executor_grant', agentId: world.agentId, state: 'denied' })
    const rows = await openRows(world)
    assert.deepEqual(rows.map((row) => [row.ownerKey, row.reason, row.requestedByUserId]), [
      [holderKey(world), 'access_revoked', world.adminId],
    ], 'once, though the lease end and the withdrawal both asked')
  })
  await withWorld(OWNED, async (world) => {
    // No lease at all: the grant alone reaches the owner's sessions.
    await confirm(world, { kind: 'agent_executor_grant', agentId: world.agentId, state: 'denied' })
    assert.deepEqual((await openRows(world)).map((row) => row.ownerKey), [holderKey(world)])
  })
  await withWorld(OWNED, async (world) => {
    await launchLocalApps(world)
    await removePrivateAssignment(world.prisma, world.adminContext, {
      executorId: world.executorId, principal: { principalKind: 'user', userId: world.holderId },
    })
    assert.deepEqual((await openRows(world)).map((row) => [row.ownerKey, row.reason]), [[holderKey(world), 'access_revoked']])
  })
})

type Listed = { ownerKey: string; sessionId?: string; status?: string }

const reportListing = (sessions: Listed[], observedAt: Date) => [{
  available: true,
  codingSessions: sessions.map((session) => ({
    agent: 'claude', ownerKey: session.ownerKey, root: 'nessie', sessionId: session.sessionId ?? randomUUID(),
    status: session.status ?? 'working', title: 'Fix the pricing page', updatedAt: observedAt.toISOString(),
  })),
  observedAt: observedAt.toISOString(),
  server: 'coding-sessions',
}] as ExecutorLocalMcpReport

dbTest('pausing or revoking the machine closes every owner who drove it and every owner its report listed', async () => {
  for (const [action, reason] of [['pause', 'executor_paused'], ['revoke', 'executor_revoked']] as const) {
    await withWorld(OWNED, async (world) => {
      await launchLocalApps(world)
      const stranger = `sha256:${'e'.repeat(64)}`
      await world.prisma.executor.update({
        where: { id: world.executorId },
        data: { localMcp: reportListing([{ ownerKey: stranger }], new Date()) as unknown as Prisma.InputJsonValue },
      })
      await transitionExecutorLifecycle(world.prisma, world.adminContext, { executorId: world.executorId, action })
      const rows = await openRows(world)
      assert.deepEqual(new Set(rows.map((row) => row.ownerKey)), new Set([holderKey(world), stranger]))
      assert.ok(rows.every((row) => row.reason === reason && row.requestedByUserId === world.adminId))
    })
  }
})

dbTest('no close is asked where nobody could have driven the bridge', async () => {
  for (const options of [
    { codingSessions: true, pairingOwner: 'holder', scope: 'organization' },
    { codingSessions: true, pairingOwner: 'admin', scope: 'private' },
  ] as const) {
    await withWorld(options, async (world) => {
      const launch = await launchLocalApps(world)
      await endExecutorConversationLease(world.prisma, world.holderContext, { leaseId: launch.lease.id })
      await confirm(world, { kind: 'agent_executor_grant', agentId: world.agentId, state: 'denied' })
      if (options.scope === 'organization') {
        await transitionExecutorLifecycle(world.prisma, world.adminContext, { executorId: world.executorId, action: 'pause' })
      }
      assert.deepEqual((await closeRows(world)).map((row) => row.ownerKey), options.scope === 'private'
        ? [ownerKeyOf(world.executorId, world.agentId, world.adminId)]
        : [], 'only the pairing owner of a private executor can own a session there')
    })
  }
})

dbTest('the table keeps its vocabulary and one open request per owner and per session', async () => {
  await withWorld(OWNED, async (world) => {
    const base = { executorId: world.executorId, ownerKey: holderKey(world), reason: 'person' }
    await world.prisma.executorCodingSessionCloseRequest.create({ data: base })
    const sessionId = randomUUID()
    await world.prisma.executorCodingSessionCloseRequest.create({ data: { ...base, sessionId } })
    for (const data of [base, { ...base, sessionId }]) {
      await assert.rejects(world.prisma.executorCodingSessionCloseRequest.create({ data }),
        (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
    }
    await world.prisma.executorCodingSessionCloseRequest.create({ data: { ...base, resolvedAt: new Date() } })
    // A ticket's work closes its own sessions, each by id, for reasons of its own; nothing writes them yet.
    for (const reason of ['ticket_left_flow', 'trigger_changed', 'policy_suspended', 'policy_ended', 'work_limit']) {
      const data = { ...base, reason, sessionId: randomUUID() }
      await world.prisma.executorCodingSessionCloseRequest.create({ data })
    }
    for (const data of [{ ...base, reason: 'bored' }, { ...base, ownerKey: 'owner-a' }]) {
      await assert.rejects(world.prisma.executorCodingSessionCloseRequest.create({
        data: { ...data, resolvedAt: new Date() },
      }))
    }
  })
})

/* -------------------------------------------------------------------------- */
/* The heartbeat                                                               */
/* -------------------------------------------------------------------------- */

const pairMachine = async (world: LeaseWorld): Promise<KeyObject> => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
  await world.prisma.executor.update({ where: { id: world.executorId }, data: { machinePublicKey: raw } })
  return privateKey
}

const heartbeat = async (
  world: LeaseWorld,
  key: KeyObject,
  input: { localMcp?: ExecutorLocalMcpReport; now: Date },
) => {
  const executor = await world.prisma.executor.findUniqueOrThrow({
    where: { id: world.executorId }, select: { activeConnectionEpoch: true },
  })
  const payload = {
    connectionEpoch: executor.activeConnectionEpoch.toString(),
    executorId: world.executorId,
    ...(input.localMcp ? { localMcp: input.localMcp } : {}),
    observedAt: input.now.toISOString(),
  }
  const signature = sign(
    null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)), key,
  ).toString('base64url')
  return reportExecutorHeartbeat(world.prisma, { ...payload, signature }, input.now)
}

const ask = async (world: LeaseWorld, input: { createdAt: Date; ownerKey: string; sessionId?: string }) => {
  await world.prisma.executorCodingSessionCloseRequest.create({ data: {
    createdAt: input.createdAt, executorId: world.executorId, ownerKey: input.ownerKey, reason: 'lease_ended',
    ...(input.sessionId ? { reason: 'person', sessionId: input.sessionId } : {}),
  } })
}

dbTest('the heartbeat carries open requests oldest first until a later report shows them done', async () => {
  await withWorld(OWNED, async (world) => {
    const key = await pairMachine(world)
    const asked = new Date(Date.now() - 5_000)
    const [ownerA, ownerB, ownerC] = ['a', 'b', 'd'].map((letter) => `sha256:${letter.repeat(64)}`) as [string, string, string]
    const [sessionA1, sessionA2] = [randomUUID(), randomUUID()]
    await ask(world, { createdAt: new Date(asked.getTime() + 2), ownerKey: ownerB })
    await ask(world, { createdAt: asked, ownerKey: ownerA, sessionId: sessionA1 })
    await ask(world, { createdAt: new Date(asked.getTime() + 4), ownerKey: ownerC })
    assert.equal((await heartbeat(world, key, { now: new Date() })).codingSessionClose?.length, 3)

    // Taken too soon after the requests to count: nothing settles, whatever it lists.
    const soon = await heartbeat(world, key, { localMcp: reportListing([], new Date()), now: new Date() })
    assert.deepEqual(soon.codingSessionClose, [
      { ownerKey: ownerA, reason: 'person', sessionId: sessionA1 },
      { ownerKey: ownerB, reason: 'lease_ended' },
      { ownerKey: ownerC, reason: 'lease_ended' },
    ], 'oldest first, the session named where one was')

    // Ninety seconds on: B is still open, A's named session is gone though A
    // has another, and C is not listed at all.
    const later = new Date(Date.now() + 90_000)
    const settled = await heartbeat(world, key, {
      localMcp: reportListing([{ ownerKey: ownerB }, { ownerKey: ownerA, sessionId: sessionA2 }], later),
      now: later,
    })
    assert.deepEqual(settled.codingSessionClose, [{ ownerKey: ownerB, reason: 'lease_ended' }])
    // Absent coding sessions say the bridge was not asked: that settles nothing.
    const unasked = [{ available: false, observedAt: later.toISOString(), reason: 'not_probed', server: 'coding-sessions' }]
    const notAsked = await heartbeat(world, key, { localMcp: unasked as ExecutorLocalMcpReport, now: later })
    assert.deepEqual(notAsked.codingSessionClose, [{ ownerKey: ownerB, reason: 'lease_ended' }])
    // B's session closed: nothing is left to say, and the key is left out.
    const closed = await heartbeat(world, key, { localMcp: reportListing([{ ownerKey: ownerB, status: 'closed' }], later), now: later })
    assert.equal(closed.codingSessionClose, undefined)
    assert.equal((await openRows(world)).length, 0)
    assert.equal((await closeRows(world)).every((row) => row.resolvedAt !== null), true)
  })
})

dbTest('a daemon that fronts no bridge settles every request; a day settles any; at most 64 travel', async () => {
  await withWorld(OWNED, async (world) => {
    const key = await pairMachine(world)
    const now = new Date()
    await world.prisma.executorCodingSessionCloseRequest.createMany({
      data: Array.from({ length: 70 }, (_, index) => ({
        createdAt: new Date(now.getTime() - 60_000 + index), executorId: world.executorId,
        ownerKey: `sha256:${index.toString(16).padStart(64, '0')}`, reason: 'lease_ended',
      })),
    })
    const first = await heartbeat(world, key, { now })
    assert.equal(first.codingSessionClose?.length, 64)
    assert.equal(first.codingSessionClose?.[0]?.ownerKey, `sha256:${'0'.repeat(64)}`, 'the oldest first')
    const kelpieOnly = [{ available: true, observedAt: now.toISOString(), server: 'kelpie' }] as ExecutorLocalMcpReport
    assert.equal((await heartbeat(world, key, { localMcp: kelpieOnly, now })).codingSessionClose, undefined)
    assert.equal((await openRows(world)).length, 0)

    await ask(world, { createdAt: new Date(now.getTime() - 25 * 60 * 60 * 1_000), ownerKey: holderKey(world) })
    assert.equal((await heartbeat(world, key, { now })).codingSessionClose, undefined, 'a day-old request is settled')
  })
})

dbTest('saturated heartbeats rotate durable closes and a confirmed managed inventory unblocks a regrant', async () => {
  await withWorld(OWNED, async world => {
    const key = await pairMachine(world)
    const base = Date.now()
    const target = holderKey(world)
    const filler = Array.from({ length: EXECUTOR_CODING_SESSION_CLOSE_MAXIMUM }, (_, i) =>
      `sha256:${(i + 1).toString(16).padStart(64, '0')}`)
    await world.prisma.executorCodingSessionCloseRequest.createMany({ data: filler.map(ownerKey => ({
      executorId: world.executorId, ownerKey, reason: 'access_revoked', createdAt: new Date(base - 120_000),
    })) })
    await confirm(world, { kind: 'agent_executor_grant', agentId: world.agentId, state: 'denied' })
    await confirm(world, { kind: 'agent_executor_grant', agentId: world.agentId, state: 'allowed' })
    const launch = await launchLocalApps(world)
    const binding = launch.bindings.find(row => row.operationKey === 'mcp.call')!
    const use = () => assertExecutorMcpCallPayload(world.prisma, binding.bindingId, {
      args: { server: 'coding-sessions', tool: 'session_list' },
      owner: { actorUserId: world.holderId, agentId: world.agentId },
    }, world.holderContext)
    const epoch = (await world.prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } }))
      .activeConnectionEpoch.toString()
    const sessions = reportListing(filler.slice(0, EXECUTOR_CODING_SESSION_REPORT_MAXIMUM)
      .map(ownerKey => ({ ownerKey })), new Date(base))[0]!.codingSessions!
    const beat = async (elapsed: number) => {
      const now = new Date(base + elapsed)
      return (await heartbeat(world, key, { now, localMcp: [{ server: 'coding-sessions', available: true,
        observedAt: now.toISOString(), codingSessions: sessions }] })).codingSessionClose ?? []
    }
    const page = async (elapsed: number, id: string, complete: boolean, rows: ExecutorCodingSessionSummary[]) => {
      const now = new Date(base + elapsed)
      const payload = { executorId: world.executorId, connectionEpoch: epoch, observedAt: now.toISOString(),
        frames: [], inventory: { id, observedAt: now.toISOString(), complete }, sessions: rows }
      const bytes = Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.session_view.v1', payload))
      const signature = sign(null, bytes, key).toString('base64url')
      return exchangeExecutorSessionViews(world.prisma, 'fixture-only', { ...payload, signature }, now)
    }
    const first = await beat(90_000)
    assert.equal(first.length, EXECUTOR_CODING_SESSION_CLOSE_MAXIMUM)
    assert.ok(first.every(row => row.ownerKey !== target))
    const next = await beat(91_000)
    assert.equal(next.length, EXECUTOR_CODING_SESSION_CLOSE_MAXIMUM)
    assert.ok(next.some(row => row.ownerKey === target))
    await assert.rejects(use(), /confirm the withdrawn coding sessions/u)
    const live = { ...sessions[0]!, sessionId: randomUUID(), ownerKey: target, status: 'interrupted' as const }
    const seen = randomUUID()
    await page(92_000, seen, false, [live, ...sessions.slice(1)])
    await page(92_000, seen, true, [sessions[0]!])
    await page(93_000, randomUUID(), false, sessions)
    await beat(145_000)
    await assert.rejects(use(), /confirm the withdrawn coding sessions/u)
    // A full batch names the target on an earlier page. The final page alone cannot clear it.
    const stillLive = randomUUID()
    await page(146_000, stillLive, false, [live, ...sessions.slice(1)])
    await page(146_000, stillLive, true, [sessions[0]!])
    await beat(180_000)
    await assert.rejects(use(), /confirm the withdrawn coding sessions/u)
    await page(181_000, randomUUID(), false, sessions)
    await beat(225_000)
    await page(225_500, randomUUID(), false, sessions)
    // Retries exercise the raw 5,000-row ceiling without creating 5,000 retained session histories.
    const capped = randomUUID()
    for (let i = 0; i < 156; i++) await page(225_600, capped, false, sessions)
    await page(225_600, capped, true, sessions.slice(0, 8))
    await beat(225_700)
    assert.equal((await openRows(world)).find(row => row.ownerKey === target)?.confirmingAt, null,
      'even the signed final page of a 5,000-row inventory cannot confirm absence')
    const closed = randomUUID()
    await page(226_000, closed, false, sessions)
    await page(226_000, closed, true, [{ ...live, status: 'closed' }])
    await beat(227_000)
    await assert.rejects(use(), /confirm the withdrawn coding sessions/u, 'a dispatched close may still be queued locally')
    // Exercise the migration at its SQL boundary: an old API replica uses the same connection
    // lock, but its heartbeat can offer another close or settle without the quiet interval.
    const older = new Date(base + 228_000)
    await world.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`executor:${world.executorId}`}, 0))`
      await tx.executor.update({ where: { id: world.executorId }, data: { lastSeenAt: older } })
      const write = await tx.executorCodingSessionCloseRequest.updateMany({
        where: { executorId: world.executorId, ownerKey: target, resolvedAt: null }, data: { resolvedAt: older },
      })
      assert.equal(write.count, 0)
    })
    assert.equal(await world.prisma.executorCodingCloseInventory.count({ where: { executorId: world.executorId } }), 0)
    await beat(280_000)
    await page(281_000, randomUUID(), false, sessions)
    await beat(330_000)
    await page(331_000, randomUUID(), false, sessions)
    const final = randomUUID()
    await page(332_000, final, false, sessions)
    await page(332_000, final, true, [{ ...live, status: 'closed' }])
    await beat(333_000)
    await assert.rejects(use(), /confirm the withdrawn coding sessions/u)
    await beat(380_000)
    await page(410_000, randomUUID(), false, sessions)
    await page(411_000, randomUUID(), true, [{ ...live, status: 'closed' }])
    await beat(412_000)
    await use()
    assert.ok((await openRows(world)).some(row => row.ownerKey === filler[0]), 'unrelated open work remains fenced')
  })
})

dbTest('a lease’s end asks for the holder’s own sessions only, never a ticket’s', async () => {
  await withWorld(OWNED, async (world) => {
    const key = await pairMachine(world)
    const ticketKey = executorCodingSessionOwnerKey(world.executorId, {
      actorUserId: world.holderId, agentId: world.agentId, contextId: `ticket:${randomUUID()}:${randomUUID()}`,
    })
    assert.notEqual(ticketKey, holderKey(world))
    const launch = await launchLocalApps(world)
    await endExecutorConversationLease(world.prisma, world.holderContext, { leaseId: launch.lease.id })
    const asked = (await openRows(world)).map((row) => row.ownerKey)
    assert.deepEqual(asked, [holderKey(world)], 'the key without a context')
    // Later the machine reports the holder's own session gone and the ticket's still open: the
    // lease's close is done, and nothing was ever asked of the ticket's.
    const later = new Date(Date.now() + 90_000)
    const localMcp = reportListing([{ ownerKey: ticketKey }], later)
    const answer = await heartbeat(world, key, { localMcp, now: later })
    assert.equal(answer.codingSessionClose, undefined)
    assert.equal((await openRows(world)).length, 0)
    assert.equal((await closeRows(world, { ownerKey: ticketKey })).length, 0)
  })
})

// A person's Close.

const listSessions = async (world: LeaseWorld, sessions: Listed[], observedAt = new Date()) => {
  const indexed = sessions.map(session => ({ ...session, sessionId: session.sessionId ?? randomUUID() }))
  await world.prisma.executor.update({
    where: { id: world.executorId },
    data: { localMcp: reportListing(indexed, observedAt) as unknown as Prisma.InputJsonValue },
  })
  // A person closes an indexed session, not an unindexed local-MCP report.
  await world.prisma.executorHostSession.createMany({ data: indexed.map(session => ({
    executorId: world.executorId, sessionId: session.sessionId, ownerKey: session.ownerKey,
    title: 'Fix the pricing page', agent: 'claude', root: 'nessie', status: session.status ?? 'working',
    reportedAt: observedAt, requestedUntil: new Date(0),
  })) })
}

const closeAudits = (world: LeaseWorld) => world.prisma.auditLog.findMany({
  where: { action: 'executor.coding_session.close_requested', organizationId: world.organizationId },
})

dbTest('the pairing owner’s Close asks the machine to close that one session, once', async () => {
  await withWorld(OWNED, async (world) => {
    const key = await pairMachine(world)
    const [sessionId, other] = [randomUUID(), randomUUID()]
    await listSessions(world, [
      { ownerKey: holderKey(world), sessionId }, { ownerKey: holderKey(world), sessionId: other },
    ])
    const input = { executorId: world.executorId, ownerKey: holderKey(world), sessionId }
    const press = () => requestExecutorCodingSessionClose(world.prisma, world.holderContext, input)
    assert.deepEqual(await press(), { created: true })
    assert.deepEqual(await press(), { created: false }, 'a second press while the first is open adds nothing')
    const rows = await openRows(world)
    assert.deepEqual(rows.map((row) => [row.ownerKey, row.sessionId, row.reason, row.requestedByUserId]), [
      [holderKey(world), sessionId, 'person', world.holderId],
    ])
    const [audit, ...moreAudits] = await closeAudits(world)
    assert.equal(moreAudits.length, 0)
    assert.equal(audit?.resourceId, sessionId)
    assert.equal(audit?.actorId, world.holderId)
    assert.deepEqual(audit?.metadata, { executorId: world.executorId, reason: 'person' })

    // A new lease withdraws the owner-wide asks, never a person's Close.
    await launchLocalApps(world)
    assert.equal((await openRows(world)).length, 1)
    const answer = await heartbeat(world, key, { now: new Date() })
    assert.deepEqual(answer.codingSessionClose, [{ ownerKey: holderKey(world), reason: 'person', sessionId }])
  })
})

dbTest('only the pairing owner may Close, and only a session the machine lists as theirs and open', async () => {
  await withWorld(OWNED, async (world) => {
    const sessionId = randomUUID()
    const stranger = `sha256:${'e'.repeat(64)}`
    const closedId = randomUUID()
    await listSessions(world, [
      { ownerKey: holderKey(world), sessionId },
      { ownerKey: holderKey(world), sessionId: closedId, status: 'closed' },
    ])
    const input = { executorId: world.executorId, ownerKey: holderKey(world), sessionId }
    await assert.rejects(requestExecutorCodingSessionClose(world.prisma, world.adminContext, input),
      { code: 'EXECUTOR_CODING_SESSIONS_OWNER_ONLY' }, 'another administrator of the machine')
    await assert.rejects(requestExecutorCodingSessionClose(world.prisma, world.memberContext, input),
      { code: 'EXECUTOR_NOT_FOUND' }, 'someone who may not manage the machine is told nothing')
    for (const unlisted of [
      { ...input, sessionId: randomUUID() },
      { ...input, ownerKey: stranger },
    ]) {
      await assert.rejects(requestExecutorCodingSessionClose(world.prisma, world.holderContext, unlisted),
        { code: 'EXECUTOR_NOT_FOUND' })
    }
    await assert.rejects(requestExecutorCodingSessionClose(world.prisma, world.holderContext,
      { ...input, sessionId: closedId }), { code: 'EXECUTOR_CODING_SESSION_NOT_FOUND' })
    assert.equal((await closeRows(world)).length, 0)
    assert.equal((await closeAudits(world)).length, 0)
  })
  // On a shared machine not even the person who paired it may: no session there runs as anyone.
  await withWorld({ codingSessions: true, pairingOwner: 'admin', scope: 'organization' }, async (world) => {
    const sessionId = randomUUID()
    const ownerKey = ownerKeyOf(world.executorId, world.agentId, world.adminId)
    await listSessions(world, [{ ownerKey, sessionId }])
    await assert.rejects(
      requestExecutorCodingSessionClose(world.prisma, world.adminContext, {
        executorId: world.executorId, ownerKey, sessionId,
      }),
      { code: 'EXECUTOR_CODING_SESSIONS_OWNER_ONLY', message: /this executor is shared/ },
    )
    assert.equal((await closeRows(world)).length, 0)
  })
})
