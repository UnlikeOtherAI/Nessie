import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { handshakeFolderSync } from '@nessie/executor-manage'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'

import { registerExecutorFolderSyncRoutes } from '../src/routes/executor-folder-sync.js'
import type { RouteDeps } from '../src/routes/types.js'
import {
  dbTest, seedSyncWorld, syncPrisma, type SyncWorld,
} from '../../packages/executor-manage/test/folder-sync-fixture.js'

/**
 * The person's folder-sync routes over HTTP (docs/standards/folder-sync.md →
 * "Person routes"): only the pairing owner allows, pauses, resumes,
 * reauthorizes, decides held deletes and resolves conflicts, and only they
 * see file names; an organisation owner sees the status and may turn it off;
 * a plain member and a caller standing in another team are told the computer
 * does not exist; a resolution against a row that changed answers 409; every
 * change is audited and announced to the owner's sockets in the sync's team.
 *
 * The world (`seedSyncWorld`): a private computer "Ondrej PC" paired by its
 * owner, an organisation owner ("colleague") in the same team, and here also a
 * plain member of that team.
 */

type Frame = { scopes: unknown[]; event: string; data: Record<string, unknown> }

type Harness = {
  app: FastifyInstance
  as: (actor: AuthorizedActionContext) => void
  frames: Frame[]
  member: AuthorizedActionContext
  memberId: string
  prisma: PrismaClient
  world: SyncWorld
}

const withHarness = async (run: (harness: Harness) => Promise<void>) => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  const memberId = randomUUID()
  await prisma.user.create({ data: { id: memberId, email: `${memberId}@folder-sync.test`, displayName: 'Member' } })
  await prisma.organizationMember.create({ data: { organizationId: world.organizationId, userId: memberId, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId: world.team.id, userId: memberId } })
  const member = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: memberId, roles: ['member'] },
    tenant: { organizationId: world.organizationId, teamId: world.team.id, projectId: world.project.id },
    actionContext: { requestId: randomUUID() },
  })
  const frames: Frame[] = []
  let current: AuthorizedActionContext = world.owner
  const app = Fastify({ logger: false })
  registerExecutorFolderSyncRoutes(app, {
    prisma,
    requireActorContext: () => current,
    requireUserActor: () => true,
    realtimeHub: {
      publishWs: async (scopes: unknown[], input: { event: string; data: Record<string, unknown> }) => {
        frames.push({ scopes, event: input.event, data: input.data })
        return {}
      },
    },
  } as unknown as RouteDeps)
  await app.ready()
  try {
    await run({ app, as: (actor) => { current = actor }, frames, member, memberId, prisma, world })
  } finally {
    await app.close()
    await prisma.auditLog.deleteMany({ where: { organizationId: world.organizationId } })
    await world.teardown()
    await prisma.user.deleteMany({ where: { id: memberId } })
    await prisma.$disconnect()
  }
}

const requestSync = (prisma: PrismaClient, world: SyncWorld) => handshakeFolderSync(prisma,
  { adminOrigin: 'https://acme.nessie.test', maxUploadBytes: 64 * 1024 * 1024 },
  world.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }) as never)

const post = (app: FastifyInstance, url: string, payload: object = {}) => app.inject({ method: 'POST', url, payload })

const auditCount = (prisma: PrismaClient, world: SyncWorld, action: string) =>
  prisma.auditLog.count({ where: { organizationId: world.organizationId, action, resourceId: world.executorId } })

dbTest('only the owner allows sync on their computer, as themselves, in its team', async () => {
  await withHarness(async ({ app, as, frames, member, prisma, world }) => {
    const base = `/api/v1/executors/${world.executorId}/folder-sync`
    const before = await app.inject({ method: 'GET', url: base })
    assert.equal(before.statusCode, 200, before.body)
    assert.equal(before.json().data.status, 'not_requested')

    await requestSync(prisma, world)

    // An organisation owner who is not the computer's owner may not allow it.
    as(world.colleague)
    const byAdmin = await post(app, `${base}/confirm`, {})
    assert.equal(byAdmin.statusCode, 403)
    assert.equal(byAdmin.json().error.code, 'EXECUTOR_FOLDER_SYNC_OWNER_ONLY')
    // A plain member of the team is told the computer does not exist.
    as(member)
    const byMember = await post(app, `${base}/confirm`, {})
    assert.equal(byMember.statusCode, 404)
    assert.equal((await app.inject({ method: 'GET', url: base })).statusCode, 404)
    // The owner standing in another team is told the same.
    const elsewhere = await prisma.team.findFirstOrThrow({
      where: { project: { organizationId: world.organizationId }, NOT: { id: world.team.id } },
    })
    as(AuthorizedActionContextSchema.parse({ ...world.owner, tenant: { ...world.owner.tenant, teamId: elsewhere.id } }))
    assert.equal((await post(app, `${base}/confirm`, {})).statusCode, 404)
    assert.equal((await app.inject({ method: 'GET', url: base })).statusCode, 404)
    assert.equal(await auditCount(prisma, world, 'executor.folder_sync.confirmed'), 0)

    as(world.owner)
    // Nothing to choose: the body is empty, and a field it never had is refused.
    assert.equal((await post(app, `${base}/confirm`, { choice: 'all' })).statusCode, 400)
    const allowed = await post(app, `${base}/confirm`, {})
    assert.equal(allowed.statusCode, 200, allowed.body)
    assert.equal(allowed.json().data.status, 'live')
    assert.equal(allowed.json().data.includeSensitive, true, 'every document is mirrored')
    const row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(AuthorizedActionContextSchema.parse(row.humanAuthority).actor.actorId, world.ownerId)
    assert.equal(await auditCount(prisma, world, 'executor.folder_sync.confirmed'), 1)
    // Allowing twice is a stale screen, not a second capture.
    assert.equal((await post(app, `${base}/confirm`, {})).json().error.code,
      'EXECUTOR_FOLDER_SYNC_STATE_INVALID')

    const frame = frames.at(-1)
    assert.equal(frame?.event, 'executor.folder_sync')
    assert.deepEqual(frame?.data, { type: 'executor.folder_sync', executorId: world.executorId, status: 'live', openConflicts: 0 })
    assert.deepEqual(frame?.scopes, [{
      kind: 'user', organizationId: world.organizationId, userId: world.ownerId, teamId: world.team.id,
    }])
  })
})

dbTest('an organisation owner sees the status but never a file name, and may turn sync off', async () => {
  await withHarness(async ({ app, as, prisma, world }) => {
    const base = `/api/v1/executors/${world.executorId}/folder-sync`
    await requestSync(prisma, world)
    // An admin release a native app still holds sends its retired choice; it is ignored.
    assert.equal((await post(app, `${base}/confirm`, { includeSensitive: false })).statusCode, 200)
    const batchId = randomUUID()
    await prisma.executorFolderSync.update({ where: { executorId: world.executorId }, data: {
      lastReportAt: new Date(),
      lastReport: {
        state: 'needs_attention', lastReconcileAt: new Date().toISOString(),
        counts: { entries: 12, pendingUploads: 0, pendingDownloads: 0, openConflicts: 1, waiting: 0, errors: 0,
          heldDeletes: 14, notSynced: 0 },
        heldDeletes: { batchId, count: 14, sample: ['Specs/Secret plan.md'], reason: 'mass_delete' },
      },
    } })
    await prisma.executorFolderSyncConflict.create({ data: {
      executorId: world.executorId, organizationId: world.organizationId, clientConflictId: randomUUID(),
      kind: 'conflicted_copy', reason: 'edited_on_both_sides', relPath: 'Specs/Payroll forecast.md',
      occurredAt: new Date(),
    } })

    const asOwner = await app.inject({ method: 'GET', url: base })
    assert.equal(asOwner.json().data.canManage, true)
    assert.equal(asOwner.json().data.conflicts.items[0].relPath, 'Specs/Payroll forecast.md')
    assert.equal(asOwner.json().data.heldDeletes.batchId, batchId)

    as(world.colleague)
    const asAdmin = await app.inject({ method: 'GET', url: base })
    assert.equal(asAdmin.statusCode, 200)
    const data = asAdmin.json().data
    assert.equal(data.status, 'live')
    assert.equal(data.canManage, false)
    assert.equal(data.canDisable, true)
    assert.equal(data.conflicts, null)
    assert.equal(data.heldDeletes, null)
    assert.equal(data.report.counts.openConflicts, 1)
    assert.ok(!asAdmin.body.includes('Payroll forecast') && !asAdmin.body.includes('Secret plan'))
    // The admin decides nothing that names a file.
    assert.equal((await post(app, `${base}/held-deletes/confirm`, { batchId })).statusCode, 403)
    assert.equal((await post(app, `${base}/pause`)).statusCode, 403)

    const off = await post(app, `${base}/disable`)
    assert.equal(off.statusCode, 200, off.body)
    assert.equal(off.json().data.status, 'disabled')
    const row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(row.humanAuthority, null)
    assert.equal(await prisma.auditLog.count({ where: {
      organizationId: world.organizationId, action: 'executor.folder_sync.disabled', actorId: world.colleagueId,
    } }), 1)

    // The Documents doorway lists only the caller's own computers.
    assert.deepEqual((await app.inject({ method: 'GET', url: '/api/v1/executors/folder-sync' })).json().data,
      { computers: [] })
    as(world.owner)
    const mine = (await app.inject({ method: 'GET', url: '/api/v1/executors/folder-sync' })).json().data
    assert.deepEqual(mine.computers, [{ executorId: world.executorId, name: 'Ondrej PC', status: 'disabled', openConflicts: 1 }])
  })
})

dbTest('the owner pauses, resumes, decides held deletes and resolves conflicts against what they saw', async () => {
  await withHarness(async ({ app, prisma, world }) => {
    const base = `/api/v1/executors/${world.executorId}/folder-sync`
    await requestSync(prisma, world)
    await post(app, `${base}/confirm`, {})

    assert.equal((await post(app, `${base}/pause`)).json().data.status, 'paused')
    assert.equal((await post(app, `${base}/pause`)).json().error.code, 'EXECUTOR_FOLDER_SYNC_STATE_INVALID')
    assert.equal((await post(app, `${base}/resume`)).json().data.status, 'live')
    assert.equal(await auditCount(prisma, world, 'executor.folder_sync.paused'), 1)
    assert.equal(await auditCount(prisma, world, 'executor.folder_sync.resumed'), 1)

    const reauthorized = await post(app, `${base}/reauthorize`)
    assert.equal(reauthorized.statusCode, 200, reauthorized.body)
    assert.equal(await auditCount(prisma, world, 'executor.folder_sync.reauthorized'), 1)

    const batchId = randomUUID()
    await prisma.executorFolderSync.update({ where: { executorId: world.executorId }, data: { lastReport: {
      state: 'syncing', lastReconcileAt: null,
      counts: { entries: 3, pendingUploads: 0, pendingDownloads: 0, openConflicts: 0, waiting: 0, errors: 0,
        heldDeletes: 12, notSynced: 0 },
      heldDeletes: { batchId, count: 12, sample: ['Specs/a.md'], reason: 'mass_delete' },
    } } })
    const stale = await post(app, `${base}/held-deletes/restore`, { batchId: randomUUID() })
    assert.equal(stale.json().error.code, 'EXECUTOR_FOLDER_SYNC_HELD_DELETES_CHANGED')
    assert.equal((await post(app, `${base}/held-deletes/restore`, { batchId })).statusCode, 200)
    const decided = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(decided.heldDeletesDecision, 'restore')

    const occurredAt = new Date('2026-11-03T10:00:00.000Z')
    const conflict = await prisma.executorFolderSyncConflict.create({ data: {
      executorId: world.executorId, organizationId: world.organizationId, clientConflictId: randomUUID(),
      kind: 'conflicted_copy', reason: 'edited_on_both_sides', relPath: 'Specs/Plan.md', occurredAt,
    } })
    const resolve = `${base}/conflicts/${conflict.id}/resolve`
    // The daemon re-reported the row since the screen was drawn.
    const raced = await post(app, resolve, { resolution: 'keep_mine', expectedOccurredAt: '2026-11-03T09:59:00.000Z' })
    assert.equal(raced.statusCode, 409)
    assert.equal(raced.json().error.code, 'EXECUTOR_FOLDER_SYNC_STATE_INVALID')
    const kept = await post(app, resolve, { resolution: 'keep_mine', expectedOccurredAt: occurredAt.toISOString() })
    assert.equal(kept.statusCode, 200, kept.body)
    assert.equal(kept.json().data.conflict.state, 'resolving')
    // A second press on the same row is stale too.
    assert.equal((await post(app, resolve, { resolution: 'keep_nessie', expectedOccurredAt: occurredAt.toISOString() }))
      .statusCode, 409)
    assert.equal((await post(app, `${base}/conflicts/not-an-id/resolve`, {
      resolution: 'dismiss', expectedOccurredAt: occurredAt.toISOString(),
    })).statusCode, 404)
  })
})
