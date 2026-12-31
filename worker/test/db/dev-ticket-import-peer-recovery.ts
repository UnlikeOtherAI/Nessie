import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { devThreadAdmission } from '@nessie/executor-manage'
import { readWriter, type TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

export async function checkImportPeerRecoveryRecording(
  ctx: BuiltinToolRuntimeContext,
  original: TicketWriter,
  environmentId: string,
  inspect: () => Promise<{ status: string; incomplete: boolean }>,
) {
  const db = ctx.prisma
  const sibling = await db.devEnvironment.findUniqueOrThrow({
    where: { id: environmentId },
    select: { machineId: true, teamId: true, organizationId: true, instanceId: true },
  })
  const machineId = sibling.machineId!
  const before = await db.executor.findUniqueOrThrow({
    where: { id: machineId },
    select: {
      activeConnectionEpoch: true, status: true, t3ConnectHost: true,
      lastSeenAt: true, t3ConnectObservedAt: true,
    },
  })
  const endedAt = new Date()
  const staleAt = new Date(endedAt.getTime() - 10 * 60_000)

  // Unreleased writer does not record importScanUnavailable.
  await db.executor.update({
    where: { id: machineId },
    data: { ownerPausedAt: endedAt, t3ConnectHost: null },
  })
  try {
    const unreleasedPaused = await inspect()
    assert.equal(unreleasedPaused.status, 'unavailable')
    assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)
  } finally {
    await db.executor.update({
      where: { id: machineId },
      data: { ownerPausedAt: null, t3ConnectHost: before.t3ConnectHost },
    })
  }

  // Released PR writer records recoverable peer outages (real owner pause, offline rescan,
  // and turned-off with t3ConnectHost: null), clears on non-recoverable/clean scan.
  await db.devTicketWriter.update({
    where: { id: original.id },
    data: { withdrawnAt: endedAt, releasedAt: endedAt, prNumber: 42 },
  })
  try {
    // 1. Real owner pause clears t3ConnectHost; must still prove registration and record paused: true.
    await db.executor.update({
      where: { id: machineId },
      data: { ownerPausedAt: endedAt, t3ConnectHost: null, activeConnectionEpoch: 12n },
    })
    const paused = await inspect()
    assert.equal(paused.status, 'unavailable')
    assert.equal(paused.incomplete, true)
    const recorded = (await readWriter(db, original.id))?.intent.importScanUnavailable
    assert.ok(recorded?.at)
    assert.deepEqual(recorded?.peers, [
      { environmentId, machineId, status: 'online', epoch: '12', paused: true },
    ])

    // 2. Existing marker survives an offline rescan (stale heartbeat + null host), while default
    // devThreadAdmission callers still fail closed with 'no_access'.
    await db.executor.update({
      where: { id: machineId },
      data: { ownerPausedAt: null, status: 'offline', lastSeenAt: staleAt, t3ConnectHost: null },
    })
    const defaultAdmission = await db.$transaction(tx =>
      devThreadAdmission(tx, undefined, sibling, original.taskId, null))
    assert.equal(defaultAdmission, 'no_access')
    assert.equal((await inspect()).status, 'unavailable')
    const offline = (await readWriter(db, original.id))?.intent.importScanUnavailable
    assert.deepEqual(offline?.peers, [
      { environmentId, machineId, status: 'offline', epoch: '12', paused: false },
    ])

    // 3. Turned-off ('paused') with null t3ConnectHost records status: 'paused'.
    await db.executor.update({
      where: { id: machineId },
      data: { status: 'paused', t3ConnectHost: null },
    })
    assert.equal((await inspect()).status, 'unavailable')
    const turnedOff = (await readWriter(db, original.id))?.intent.importScanUnavailable
    assert.deepEqual(turnedOff?.peers, [
      { environmentId, machineId, status: 'paused', epoch: '12', paused: false },
    ])

    // 4. Non-recoverable access_unavailable clears the recorded peer marker.
    await db.executor.update({ where: { id: machineId }, data: { removedAt: endedAt } })
    try {
      const inaccessible = await inspect()
      assert.equal(inaccessible.status, 'unavailable')
      assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)
    } finally {
      await db.executor.update({ where: { id: machineId }, data: { removedAt: null } })
    }

    // 5. Re-record while offline, then confirm a clean online scan clears the marker.
    await db.executor.update({
      where: { id: machineId },
      data: { status: 'offline', lastSeenAt: staleAt, t3ConnectHost: null },
    })
    assert.equal((await inspect()).status, 'unavailable')
    assert.ok((await readWriter(db, original.id))?.intent.importScanUnavailable)

    const freshNow = new Date()
    await db.executor.update({
      where: { id: machineId },
      data: {
        status: 'online', t3ConnectHost: before.t3ConnectHost,
        lastSeenAt: freshNow, t3ConnectObservedAt: freshNow,
      },
    })
    const clean = await inspect()
    assert.equal(clean.status, 'none')
    assert.equal(clean.incomplete, false)
    assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)
  } finally {
    await db.executor.update({
      where: { id: machineId },
      data: {
        activeConnectionEpoch: before.activeConnectionEpoch,
        status: before.status,
        ownerPausedAt: null,
        removedAt: null,
        t3ConnectHost: before.t3ConnectHost,
        lastSeenAt: before.lastSeenAt,
        t3ConnectObservedAt: before.t3ConnectObservedAt,
      },
    })
    await db.devTicketWriter.update({
      where: { id: original.id },
      data: {
        withdrawnAt: null, releasedAt: null, prNumber: null,
        intent: original.intent as unknown as Prisma.InputJsonValue,
      },
    })
  }
}
