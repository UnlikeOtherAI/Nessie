import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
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
    select: { machineId: true },
  })
  const machineId = sibling.machineId!
  const before = await db.executor.findUniqueOrThrow({
    where: { id: machineId },
    select: { activeConnectionEpoch: true },
  })
  const endedAt = new Date()

  // Unreleased writer does not record importScanUnavailable.
  await db.executor.update({ where: { id: machineId }, data: { ownerPausedAt: endedAt } })
  try {
    const unreleasedPaused = await inspect()
    assert.equal(unreleasedPaused.status, 'unavailable')
    assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)
  } finally {
    await db.executor.update({ where: { id: machineId }, data: { ownerPausedAt: null } })
  }

  // Released PR writer records recoverable peer outage (paused & offline), clears on non-recoverable/clean scan.
  await db.devTicketWriter.update({
    where: { id: original.id },
    data: { withdrawnAt: endedAt, releasedAt: endedAt, prNumber: 42 },
  })
  try {
    await db.executor.update({
      where: { id: machineId },
      data: { ownerPausedAt: endedAt, activeConnectionEpoch: 12n },
    })
    try {
      const paused = await inspect()
      assert.equal(paused.status, 'unavailable')
      assert.equal(paused.incomplete, true)
      const recorded = (await readWriter(db, original.id))?.intent.importScanUnavailable
      assert.ok(recorded?.at)
      assert.deepEqual(recorded?.peers, [
        { environmentId, machineId, status: 'online', epoch: '12', paused: true },
      ])
    } finally {
      await db.executor.update({ where: { id: machineId }, data: { ownerPausedAt: null } })
    }

    // Non-recoverable access_unavailable clears the recorded peer marker.
    await db.executor.update({ where: { id: machineId }, data: { removedAt: endedAt } })
    try {
      const inaccessible = await inspect()
      assert.equal(inaccessible.status, 'unavailable')
      assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)
    } finally {
      await db.executor.update({ where: { id: machineId }, data: { removedAt: null } })
    }

    // Re-record on genuinely offline peer (must still prove owner/team/policy), then clear on clean scan.
    await db.executor.update({ where: { id: machineId }, data: { status: 'offline' } })
    try {
      assert.equal((await inspect()).status, 'unavailable')
      const offline = (await readWriter(db, original.id))?.intent.importScanUnavailable
      assert.deepEqual(offline?.peers, [
        { environmentId, machineId, status: 'offline', epoch: '12', paused: false },
      ])
    } finally {
      await db.executor.update({ where: { id: machineId }, data: { status: 'online' } })
    }
    const clean = await inspect()
    assert.equal(clean.status, 'none')
    assert.equal(clean.incomplete, false)
    assert.equal((await readWriter(db, original.id))?.intent.importScanUnavailable, undefined)
  } finally {
    await db.executor.update({
      where: { id: machineId },
      data: { activeConnectionEpoch: before.activeConnectionEpoch },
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
