import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

import { EXECUTOR_PAIRING_CODE_RETENTION_MS, sweepExecutorPairingCodes, type PairingAudit } from '../src/index.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * `executor_pairing_codes` is bounded: a code row lives until its expiry plus
 * the retention window, then the maintenance sweep deletes it. A legacy
 * executor still waiting on its machine when its code ran out is revoked.
 */
dbTest('the pairing-code sweep deletes rows past retention, keeps the rest, and retires lapsed pairings', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const now = new Date()
  const ago = (ms: number) => new Date(now.getTime() - ms)
  const rows = {
    fresh: { id: randomUUID(), expiresAt: new Date(now.getTime() + 600_000) },
    inGrace: { id: randomUUID(), expiresAt: ago(EXECUTOR_PAIRING_CODE_RETENTION_MS - 3_600_000) },
    stale: { id: randomUUID(), expiresAt: ago(EXECUTOR_PAIRING_CODE_RETENTION_MS + 60_000) },
    staleClaimed: { id: randomUUID(), expiresAt: ago(EXECUTOR_PAIRING_CODE_RETENTION_MS + 60_000) },
    lapsedPending: { id: randomUUID(), expiresAt: ago(60_000) },
  }
  const claimedExecutorId = randomUUID()
  const pendingExecutorId = randomUUID()
  const events: string[] = []
  const audit: PairingAudit = async (_tx, event) => { events.push(`${event.action}:${event.executorId}`) }
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Pairing sweep test' } })
    await prisma.user.create({ data: { id: userId, displayName: 'Sweep tester', email: `${userId}@example.test` } })
    for (const [id, status] of [[claimedExecutorId, 'offline'], [pendingExecutorId, 'pending_pairing']] as const) {
      await prisma.executor.create({ data: {
        id, organizationId, pairingOwnerUserId: userId, label: 'Sweep machine', scopeKind: 'private',
        profiles: ['workspace_sandbox'], status,
      } })
    }
    for (const [name, row] of Object.entries(rows)) {
      const executorId = name === 'staleClaimed' ? claimedExecutorId
        : name === 'lapsedPending' ? pendingExecutorId : null
      await prisma.executorPairingCode.create({ data: {
        id: row.id, codeVerifier: `sweep-test-${row.id}`, requestDigest: 'sweep test', machineName: name,
        machinePublicKey: 'sweep', fingerprint: `sweep-${row.id}`, descriptor: {}, expiresAt: row.expiresAt,
        ...(executorId ? { executorId, claimedAt: ago(EXECUTOR_PAIRING_CODE_RETENTION_MS * 2) } : {}),
        ...(name === 'staleClaimed' ? { confirmedAt: ago(EXECUTOR_PAIRING_CODE_RETENTION_MS * 2) } : {}),
      } })
    }
    // The table is shared with other suites, so sweep until this pass finds nothing left to do.
    for (let pass = 0; pass < 20; pass += 1) {
      const { revoked, deleted } = await sweepExecutorPairingCodes(prisma, audit, now)
      if (revoked === 0 && deleted === 0) break
    }
    const left = await prisma.executorPairingCode.findMany({
      where: { id: { in: Object.values(rows).map((row) => row.id) } }, select: { id: true, rejectedAt: true },
    })
    assert.deepEqual(new Set(left.map((row) => row.id)),
      new Set([rows.fresh.id, rows.inGrace.id, rows.lapsedPending.id]))
    assert.ok(left.find((row) => row.id === rows.lapsedPending.id)?.rejectedAt)
    // Deleting a code never touches the executor it activated.
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: claimedExecutorId } })).status, 'offline')
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: pendingExecutorId } })).status, 'revoked')
    assert.deepEqual(events.filter((event) => event.endsWith(pendingExecutorId) || event.endsWith(claimedExecutorId)),
      [`executor.pairing.expired:${pendingExecutorId}`])
  } finally {
    await prisma.executorPairingCode.deleteMany({ where: { id: { in: Object.values(rows).map((row) => row.id) } } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
