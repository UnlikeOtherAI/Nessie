import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import {
  disableFolderSync,
  folderSyncConflictEventKey,
  transitionFolderSyncHealthInTransaction,
} from '@nessie/executor-manage'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { listUserAlerts } from '../src/services/alerts.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma } from '../../packages/executor-manage/test/folder-sync-fixture.js'

/**
 * Folder-sync alerts in the bell (docs/standards/folder-sync.md, R7): a
 * health transition or a reported conflict surfaces to the computer's owner,
 * in the sync's team, carrying the computer it opens and what happened — and
 * stops surfacing once the cause is gone or sync is turned off. Nobody else
 * sees it: not an organisation owner, not the owner standing in another team.
 */

dbTest('the owner sees a folder-sync alert while its cause stands, and nobody else does', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const sync = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    await prisma.$transaction((tx) => transitionFolderSyncHealthInTransaction(tx, {
      executorId: world.executorId, fromRevision: sync.healthRevision, reason: 'root_missing',
    }))
    const conflict = await prisma.executorFolderSyncConflict.create({ data: {
      executorId: world.executorId, organizationId: world.organizationId, clientConflictId: randomUUID(),
      kind: 'conflicted_copy', reason: 'edited_on_both_sides', relPath: 'Specs/Plan.md', occurredAt: new Date(),
    } })
    await prisma.userAlert.create({ data: {
      organizationId: world.organizationId, userId: world.ownerId, kind: 'executor_folder_sync',
      executorId: world.executorId, eventKey: folderSyncConflictEventKey(conflict.id),
      metadata: { type: 'conflict', conflictId: conflict.id, reason: 'edited_on_both_sides' },
    } })

    const bell = (userId: string, teamId = world.team.id) =>
      listUserAlerts(prisma, { organizationId: world.organizationId, userId, teamId })

    const owner = await bell(world.ownerId)
    assert.equal(owner.data.length, 2)
    const health = owner.data.find((alert) => alert.executorFolderSync?.type === 'health')
    assert.equal(health?.executorId, world.executorId)
    assert.deepEqual(health?.executorFolderSync, { type: 'health', reason: 'root_missing' })
    assert.deepEqual(owner.data.find((alert) => alert.executorFolderSync?.type === 'conflict')?.executorFolderSync,
      { type: 'conflict' })
    // Neither line names the computer or a file.
    assert.ok(!JSON.stringify(owner.data).includes('Plan.md'))

    assert.equal((await bell(world.colleagueId)).data.length, 0)
    const elsewhere = await prisma.team.findFirstOrThrow({
      where: { project: { organizationId: world.organizationId }, NOT: { id: world.team.id } },
    })
    assert.equal((await bell(world.ownerId, elsewhere.id)).data.length, 0)

    // Deciding the conflict and recovering the folder stop both surfacing.
    await prisma.executorFolderSyncConflict.update({ where: { id: conflict.id }, data: {
      state: 'resolved', resolution: 'dismiss', resolvedAt: new Date(), resolvedByUserId: world.ownerId,
    } })
    assert.deepEqual((await bell(world.ownerId)).data.map((alert) => alert.executorFolderSync?.type), ['health'])
    const unhealthy = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    await prisma.$transaction((tx) => transitionFolderSyncHealthInTransaction(tx, {
      executorId: world.executorId, fromRevision: unhealthy.healthRevision, reason: 'disk_full',
    }))
    assert.equal((await bell(world.ownerId)).data.length, 2)

    // Turning sync off hides every row for it.
    await disableFolderSync(prisma, AuthorizedActionContextSchema.parse(world.owner), world.executorId)
    assert.equal((await bell(world.ownerId)).data.length, 0)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
