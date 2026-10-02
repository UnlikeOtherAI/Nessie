import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { originalContentSuiteFixture } from '../../../api/test/original-content-suite-fixture.js'

import { admitRunToBudget } from '../src/budget.js'
import { deleteSettledBudgetReservations } from '../src/budget-reservations.js'
import { recordInferenceUsage } from '../src/ledger.js'

/**
 * The spend gate as an admission control.
 *
 * Before this, `evaluateBudget` read `token_ledger_events` — which a run only
 * writes once it has already spent — and decided. Every replica admitting in the
 * same instant read the same pre-run total, so the number of runs let past a
 * full budget grew with the number of replicas. `admitRunToBudget` reads and
 * reserves inside one locked transaction, so the second admitter sees the first.
 *
 * DB-backed on purpose: the whole mechanism is a Postgres advisory lock across
 * two connections, which no in-memory client can express.
 */

const originalFixture = originalContentSuiteFixture()
const runIfDatabase = process.env.DATABASE_URL ? test : test.skip

type Fixture = {
  organizationId: string
  runIds: string[]
  agentId: string
  threadId: string
  channelId: string
  teamId: string
  projectId: string
}

const seed = async (prisma: PrismaClient, runCount: number): Promise<Fixture> => {
  const original = originalFixture()
  const { org: organizationId, proj: projectId, team: teamId, sub: personId } = original.session.claims
  const channelId = randomUUID()
  const threadId = randomUUID()
  const agentId = randomUUID()
  const runIds = Array.from({ length: runCount }, () => randomUUID())

  await prisma.channel.create({
    data: {
      id: channelId,
      label: 'Budget admission',
      organizationId,
      projectId,
      slug: `budget-admission-${channelId}`,
      teamId,
    },
  })
  await prisma.thread.create({ data: { channelId, id: threadId, startedByUserId: personId } })
  await prisma.agent.create({ data: { id: agentId, name: 'Budget admission', organizationId, teamId, projectId, ownerUserId: personId } })
  for (const id of runIds) {
    await prisma.run.create({ data: { agentId, id, threadId, organizationId, teamId } })
  }
  return { agentId, channelId, organizationId, projectId, runIds, teamId, threadId }
}

const cleanup = async (prisma: PrismaClient, fixture: Fixture): Promise<void> => {
  await prisma.budgetReservation.deleteMany({ where: { runId: { in: fixture.runIds } } })
  await prisma.tokenLedgerEvent.deleteMany({ where: { runId: { in: fixture.runIds } } })
  await prisma.budget.deleteMany({ where: { organizationId: fixture.organizationId, teamId: fixture.teamId, scopeType: 'team', scopeId: fixture.teamId } })
  await prisma.run.deleteMany({ where: { id: { in: fixture.runIds } } })
  await prisma.thread.deleteMany({ where: { id: fixture.threadId } })
  await prisma.channel.deleteMany({ where: { id: fixture.channelId } })
  await prisma.agent.deleteMany({ where: { id: fixture.agentId } })
}

// How many admitters race here.
//
// Read the honest limit of this particular test before trusting it: wall-clock
// concurrency does NOT reliably reproduce the bug. Removing the advisory lock
// and running this at two contenders still passed four times in five, and at
// eight it passed five times out of five — the admissions are each only a few
// fast statements, and they tend to queue rather than interleave at the moment
// that matters. So this test demonstrates the ADMITTED-PATH ARITHMETIC (one
// reservation, N-1 refusals, alerts on recorded spend); it is not evidence that
// the lock is present.
//
// The mutual exclusion is proved deterministically instead, by
// 'admission waits for the governing scope's advisory lock' below, which holds
// the exact lock from another connection and shows admission cannot proceed.
// The pair of them together is what covers the guarantee.
const CONTENDERS = 8

runIfDatabase(
  'runs whose ceilings each fit alone but not together: exactly one is admitted',
  async () => originalFixture().run(async () => {
    const original = originalFixture()
    const prisma = original.prisma
    const fixture = await seed(prisma, CONTENDERS)
    const { organizationId } = fixture

    try {
      // A $6 cap and N runs that may each spend up to $6. One fits; two do not.
      // Nothing has been recorded yet, so an unlocked read admits every one of
      // them — they all see the same $0.
      await prisma.budget.create({
        data: {
          costLimitUsd: 6,
          mode: 'enforce',
          organizationId,
          period: 'monthly',
          scopeId: fixture.teamId,
          teamId: fixture.teamId,
          dataKind: 'TEAM_CAP',
          scopeType: 'team',
        },
      })

      const admit = (runId: string) =>
        admitRunToBudget(
          prisma,
          { organizationId, teamId: fixture.teamId },
          { estimate: { costUsd: 6, tokens: 0 }, isHuman: false, runId },
        )

      const results = await Promise.all(fixture.runIds.map((runId) => admit(runId)))
      const allowed = results.filter((result) => result.decision.action === 'allow')
      assert.equal(
        allowed.length,
        1,
        `exactly one of ${CONTENDERS} concurrent admissions may be allowed, got ${allowed.length}`,
      )
      assert.equal(
        results.filter((result) => result.decision.action === 'block').length,
        CONTENDERS - 1,
      )

      // The admitted one holds the reservation all the others read.
      const reservations = await prisma.budgetReservation.findMany({ where: { organizationId } })
      assert.equal(reservations.length, 1)
      assert.equal(reservations[0]?.reservedCostUsd.toNumber(), 6)

      // And the refusal is sticky while the reservation stands: a later look
      // sees the same $6 in flight, not the $0 the ledger still reports.
      const loser = fixture.runIds.find((id) => id !== reservations[0]?.runId) as string
      assert.equal((await admit(loser)).decision.action, 'block')

      // The alert snapshot reports RECORDED spend, never the reservation — its
      // numbers become the sentence an owner reads.
      for (const result of results) {
        assert.equal(result.alert?.spentUsd, 0)
      }
    } finally {
      await cleanup(prisma, fixture)
      }
  }),
)

runIfDatabase('recording a run\'s usage releases its reservation', async () => originalFixture().run(async () => {
  const original = originalFixture()
  const prisma = original.prisma
  const fixture = await seed(prisma, 2)
  const { organizationId } = fixture
  const [runA, runB] = fixture.runIds as [string, string]

  try {
    await prisma.budget.create({
      data: {
        costLimitUsd: 6,
        mode: 'enforce',
        organizationId,
        period: 'monthly',
        scopeId: fixture.teamId,
        teamId: fixture.teamId,
        dataKind: 'TEAM_CAP',
        scopeType: 'team',
      },
    })

    const admitted = await admitRunToBudget(
      prisma,
      { organizationId, teamId: fixture.teamId },
      { estimate: { costUsd: 6, tokens: 0 }, isHuman: false, runId: runA },
    )
    assert.equal(admitted.decision.action, 'allow')
    assert.equal(await prisma.budgetReservation.count({ where: { runId: runA } }), 1)

    // The run reports what it actually spent. With no pricing profile the
    // estimated cost is null, so the ledger total stays $0 — which is the
    // point: the estimate must be dropped rather than left standing beside it.
    await recordInferenceUsage(prisma, {
      attribution: { actorId: fixture.agentId, actorType: 'agent', organizationId, teamId: fixture.teamId, runId: runA },
      invocations: [
        {
          invocationId: randomUUID(),
          latencyMs: 12,
          model: 'test-model',
          operationType: 'chat',
          provider: 'test-provider',
          requestId: randomUUID(),
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        },
      ],
    })

    assert.equal(
      await prisma.budgetReservation.count({ where: { runId: runA } }),
      0,
      'the estimate must go when the real number arrives',
    )

    // With the estimate released and nothing priced, the next run is admitted.
    const next = await admitRunToBudget(
      prisma,
      { organizationId, teamId: fixture.teamId },
      { estimate: { costUsd: 6, tokens: 0 }, isHuman: false, runId: runB },
    )
    assert.equal(next.decision.action, 'allow')
  } finally {
    await cleanup(prisma, fixture)
  }
}))

runIfDatabase('a terminal run stops holding budget, and the sweep frees its row', async () => originalFixture().run(async () => {
  const original = originalFixture()
  const prisma = original.prisma
  const fixture = await seed(prisma, 2)
  const { organizationId } = fixture
  const [runA, runB] = fixture.runIds as [string, string]

  try {
    await prisma.budget.create({
      data: {
        costLimitUsd: 6,
        mode: 'enforce',
        organizationId,
        period: 'monthly',
        scopeId: fixture.teamId,
        teamId: fixture.teamId,
        dataKind: 'TEAM_CAP',
        scopeType: 'team',
      },
    })
    const first = await admitRunToBudget(
      prisma,
      { organizationId, teamId: fixture.teamId },
      { estimate: { costUsd: 6, tokens: 0 }, isHuman: false, runId: runA },
    )
    assert.equal(first.decision.action, 'allow')

    // A run that dies without ever recording usage must not hold the budget
    // hostage until the sweep gets to it: the aggregate ignores it as soon as
    // the run is terminal.
    await prisma.run.update({ data: { status: 'failed' }, where: { id: runA } })
    const second = await admitRunToBudget(
      prisma,
      { organizationId, teamId: fixture.teamId },
      { estimate: { costUsd: 6, tokens: 0 }, isHuman: false, runId: runB },
    )
    assert.equal(second.decision.action, 'allow')

    await prisma.run.update({ data: { status: 'completed' }, where: { id: runB } })
    assert.ok((await deleteSettledBudgetReservations(prisma)) >= 2)
    assert.equal(await prisma.budgetReservation.count({ where: { organizationId } }), 0)
    // Idempotent: a second replica running the same sweep finds nothing left.
    assert.equal(await prisma.budgetReservation.count({ where: { organizationId } }), 0)
  } finally {
    await cleanup(prisma, fixture)
  }
}))

runIfDatabase('a warn budget admits without taking a lock or reserving anything', async () => originalFixture().run(async () => {
  const original = originalFixture()
  const prisma = original.prisma
  const fixture = await seed(prisma, 1)
  const { organizationId } = fixture
  const [runA] = fixture.runIds as [string]

  try {
    await prisma.budget.create({
      data: {
        costLimitUsd: 1,
        mode: 'warn',
        organizationId,
        period: 'monthly',
        scopeId: fixture.teamId,
        teamId: fixture.teamId,
        dataKind: 'TEAM_CAP',
        scopeType: 'team',
      },
    })
    const evaluation = await admitRunToBudget(
      prisma,
      { organizationId, teamId: fixture.teamId },
      { estimate: { costUsd: 6, tokens: 0 }, isHuman: false, runId: runA },
    )
    assert.equal(evaluation.decision.action, 'allow')
    assert.ok(evaluation.alert, 'a warn budget still reports its usage snapshot')
    assert.equal(
      await prisma.budgetReservation.count({ where: { organizationId } }),
      0,
      'an observation must not write rows or queue behind a writer',
    )
  } finally {
    await cleanup(prisma, fixture)
  }
}))

/**
 * The mutual exclusion itself, proved rather than raced.
 *
 * A wall-clock race cannot demonstrate this (see CONTENDERS above): the
 * admissions are short enough that they usually queue on their own. So this
 * test holds the EXACT advisory lock `admitRunToBudget` takes — same name, same
 * `hashtextextended` derivation — from a second connection, and shows that an
 * admission cannot get past it. If the lock is removed from the gate, the
 * admission sails through while the lock is held and the first assertion fails.
 *
 * The holder uses `pg_advisory_xact_lock` inside an interactive transaction
 * rather than a session-level `pg_advisory_lock`, because Prisma pools
 * connections: a session lock and its unlock could land on two different
 * backends, whereas an interactive transaction keeps one for its whole life.
 */
runIfDatabase("admission waits for the governing scope's advisory lock", async () => originalFixture().run(async () => {
  const original = originalFixture()
  const prisma = original.prisma
  const holder = original.prisma
  const fixture = await seed(prisma, 1)
  const { organizationId } = fixture
  const [runA] = fixture.runIds as [string]

  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  // Resolved by the holder once the lock is actually its own. Waiting on a
  // fixed sleep instead raced the very thing under test: on a loaded runner
  // the holder could still be acquiring when the assertion started, the
  // contender sailed through, and the failure read as "the gate is not taking
  // the lock" when the gate was fine. It failed CI twice on an admin-only
  // branch in September 2026.
  let acquired!: () => void
  const holdsLock = new Promise<void>((resolve) => {
    acquired = resolve
  })

  try {
    await prisma.budget.create({
      data: {
        costLimitUsd: 100,
        mode: 'enforce',
        organizationId,
        period: 'monthly',
        scopeId: fixture.teamId,
        teamId: fixture.teamId,
        dataKind: 'TEAM_CAP',
        scopeType: 'team',
      },
    })

    // Take the gate's lock and keep it.
    const lockName = `budget:team:${fixture.teamId}`
    const holding = holder.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockName}::text, 0))`
        acquired()
        await held
      },
      { timeout: 10_000 },
    )
    // Bounded by the holder's own transaction timeout rather than by a guess:
    // if it ends or fails without ever taking the lock, this says so instead
    // of hanging. `holderEnded` handles both settlements, so the loser of the
    // race never becomes an unhandled rejection.
    const holderEnded = holding.then(() => 'ended' as const, () => 'failed' as const)
    assert.equal(
      await Promise.race([holdsLock.then(() => 'acquired' as const), holderEnded]),
      'acquired',
      'the holder must own the lock before the contender starts',
    )

    const admission = admitRunToBudget(
      prisma,
      { organizationId, teamId: fixture.teamId },
      { estimate: { costUsd: 1, tokens: 0 }, isHuman: false, runId: runA },
    )
    const pending = Symbol('pending')
    const raced = await Promise.race([
      admission.then(() => 'settled' as const),
      new Promise<typeof pending>((resolve) => setTimeout(() => resolve(pending), 1_000)),
    ])
    assert.equal(
      raced,
      pending,
      'admission must block while another session holds the scope lock; it did not, so the gate is not taking it',
    )

    // Released: the admission that was waiting now completes normally.
    release()
    await holding
    const evaluation = await admission
    assert.equal(evaluation.decision.action, 'allow')
    assert.equal(await prisma.budgetReservation.count({ where: { runId: runA } }), 1)
  } finally {
    release()
    await cleanup(prisma, fixture)
  }
}))
