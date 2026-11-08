import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'

import { rateLimitKeyHash } from '@nessie/db'
import { canonicalExecutorPayload } from '@nessie/schemas'

import { reportExecutorHeartbeat } from '../src/executor-daemon.js'
import { ExecutorError } from '../src/executor-errors.js'
import { FOLDER_SYNC_RATE, FolderSyncError } from '../src/folder-sync-errors.js'
import { folderSyncHealthEventKey } from '../src/folder-sync-health.js'
import {
  disableFolderSync,
  pauseFolderSync,
  reauthorizeFolderSync,
  resumeFolderSync,
} from '../src/folder-sync-person.js'
import { readFolderSyncVersionBytes } from '../src/folder-sync-bytes.js'
import { pullFolderSyncChanges } from '../src/folder-sync-changes.js'
import { handshakeFolderSync } from '../src/folder-sync-record.js'
import { snapshotFolderSync } from '../src/folder-sync-snapshot.js'
import { writeFolderSyncDocument } from '../src/folder-sync-writes.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma } from './folder-sync-fixture.js'

/**
 * Admission of a daemon's sync request (docs/standards/folder-sync.md →
 * "Principals and consent"): the signature, epoch and freshness checks; a
 * private computer only; the row's status; the owner's captured authority,
 * prepared live, with one alert on the transition to needs_reauthorization.
 */

const handshakeDeps = { adminOrigin: 'https://acme.nessie.test', maxUploadBytes: 64 * 1024 * 1024 }

const code = (expected: string) => (error: unknown) => {
  assert.ok(error instanceof FolderSyncError || error instanceof ExecutorError, String(error))
  assert.equal((error as { code: string }).code, expected)
  return true
}

const snapshotBody = (world: Awaited<ReturnType<typeof seedSyncWorld>>, at?: Date) =>
  world.signed('snapshot', { cursor: null }, at) as never

dbTest('a forged, fenced or stale request is refused before anything is read', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    await assert.rejects(snapshotFolderSync(prisma, world.deps, world.forged('snapshot', { cursor: null }) as never),
      code('EXECUTOR_DAEMON_PROOF_INVALID'))
    await assert.rejects(snapshotFolderSync(prisma, world.deps, { ...snapshotBody(world), connectionEpoch: '2' } as never),
      code('EXECUTOR_CONNECTION_FENCED'))
    await assert.rejects(snapshotFolderSync(prisma, world.deps, snapshotBody(world, new Date(Date.now() - 5 * 60_000))),
      code('EXECUTOR_HEARTBEAT_STALE'))
    // The operation is signed: a snapshot body cannot be replayed as a handshake.
    const replayed = { ...snapshotBody(world), operation: 'handshake', requested: { rootLabel: 'x', includeSensitive: true } }
    await assert.rejects(handshakeFolderSync(prisma, handshakeDeps, replayed as never), code('EXECUTOR_DAEMON_PROOF_INVALID'))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a shared computer is refused; a private one asks once and waits for its owner', async () => {
  const prisma = syncPrisma()
  const shared = await seedSyncWorld(prisma, { scopeKind: 'organization' })
  const world = await seedSyncWorld(prisma)
  try {
    await assert.rejects(handshakeFolderSync(prisma, handshakeDeps,
      shared.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }) as never),
    code('EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY'))
    await assert.rejects(snapshotFolderSync(prisma, world.deps, snapshotBody(world)), code('EXECUTOR_FOLDER_SYNC_NOT_REQUESTED'))
    const first = await handshakeFolderSync(prisma, handshakeDeps,
      world.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }) as never)
    assert.equal(first.requested, true)
    assert.equal(first.response.status, 'requested')
    assert.equal(first.response.teamLabel, 'UnlikeOtherAI')
    // The label Nessie shows, for conflicted copies: never the host name.
    assert.equal(first.response.computerLabel, 'Ondrej PC')
    assert.equal(first.response.manageUrl, `https://acme.nessie.test/admin/computers/${world.executorId}?tab=sync`)
    assert.equal(first.sync.teamId, world.team.id)
    const again = await handshakeFolderSync(prisma, handshakeDeps,
      world.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }) as never)
    assert.equal(again.requested, false, 'a second handshake asks nothing new')
    await assert.rejects(snapshotFolderSync(prisma, world.deps, snapshotBody(world)), code('EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED'))
  } finally {
    await shared.teardown()
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('the organisation is named only to a daemon that asks for it', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  const asked: string[] = []
  const deps = { ...handshakeDeps, organizationName: async (executor: { id: string }) => {
    asked.push(executor.id)
    return 'Acme Holdings'
  } }
  try {
    const older = await handshakeFolderSync(prisma, deps,
      world.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }) as never)
    assert.equal('organizationName' in older.response, false, 'an older daemon parses the answer strictly')
    assert.deepEqual(asked, [], 'nothing is read for a daemon that did not ask')
    const newer = await handshakeFolderSync(prisma, deps, world.signed('handshake', {
      requested: { rootLabel: 'Nessie', includeSensitive: true }, wantsOrganizationName: true,
    }) as never)
    assert.equal(newer.response.organizationName, 'Acme Holdings')
    assert.deepEqual(asked, [world.executorId])
    const unreadable = await handshakeFolderSync(prisma, { ...handshakeDeps, organizationName: async () => null },
      world.signed('handshake', {
        requested: { rootLabel: 'Nessie', includeSensitive: true }, wantsOrganizationName: true,
      }) as never)
    assert.equal('organizationName' in unreadable.response, false, 'an unreadable name is left out, never guessed')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('paused refuses reads and writes; turned off refuses everything and drops the authority', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    const head = (await snapshotFolderSync(prisma, world.deps, snapshotBody(world))).pages
      .find((page) => page.id === doc.id)!.head!
    await pauseFolderSync(prisma, world.owner, world.executorId)
    // A pause stops downloads too, so the daemon's next pull tells it.
    await assert.rejects(snapshotFolderSync(prisma, world.deps, snapshotBody(world)), code('EXECUTOR_FOLDER_SYNC_PAUSED'))
    const sealed = world.envelope('download', { pageId: doc.id, versionId: head.versionId })
    await assert.rejects(readFolderSyncVersionBytes(prisma, world.deps, {
      pageId: doc.id, versionId: head.versionId, envelopeHeader: sealed.header, signatureHeader: sealed.signature,
    }), code('EXECUTOR_FOLDER_SYNC_PAUSED'))
    await assert.rejects(writeFolderSyncDocument(prisma, world.deps, doc.id, world.signed('write_document', {
      operationKey: randomUUID(), pageId: doc.id, baseRevision: doc.revision,
      baseVersionId: doc.latestVersion!.id, markdown: 'Two\n', changeComment: 'Edited here',
    }) as never), code('EXECUTOR_FOLDER_SYNC_PAUSED'))
    // The handshake still answers, which is how the daemon learns of the resume.
    const asking = await handshakeFolderSync(prisma, handshakeDeps,
      world.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }) as never)
    assert.equal(asking.response.status, 'paused')
    await resumeFolderSync(prisma, world.owner, world.executorId)
    await snapshotFolderSync(prisma, world.deps, snapshotBody(world))
    await disableFolderSync(prisma, world.colleague, world.executorId)
    const row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(row.status, 'disabled')
    assert.equal(row.humanAuthority, null)
    await assert.rejects(snapshotFolderSync(prisma, world.deps, snapshotBody(world)), code('EXECUTOR_FOLDER_SYNC_DISABLED'))
    // The machine asking again after a turn-off starts over as a request.
    const asked = await handshakeFolderSync(prisma, handshakeDeps,
      world.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }) as never)
    assert.equal(asked.requested, true)
    assert.equal(asked.response.status, 'requested')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('downloads spend a window of their own, per executor', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    // One instant for every call, so all of them land in the same window.
    const now = new Date()
    const head = (await snapshotFolderSync(prisma, world.deps, snapshotBody(world, now), now)).pages
      .find((page) => page.id === doc.id)!.head!
    const download = () => {
      const sealed = world.envelope('download', { pageId: doc.id, versionId: head.versionId }, now)
      return readFolderSyncVersionBytes(prisma, world.deps, {
        pageId: doc.id, versionId: head.versionId, envelopeHeader: sealed.header, signatureHeader: sealed.signature,
      }, now)
    }
    const countOf = async (bucket: string) => Number((await prisma.$queryRaw<{ count: number }[]>`
      SELECT "count" FROM "rate_limit_buckets" WHERE "key_hash" = ${rateLimitKeyHash(bucket, world.executorId)}
      ORDER BY "window_start" DESC LIMIT 1`)[0]?.count ?? 0)
    const calls = await countOf(FOLDER_SYNC_RATE.calls.bucket)
    await download()
    assert.equal(await countOf(FOLDER_SYNC_RATE.downloads.bucket), 1)
    assert.equal(await countOf(FOLDER_SYNC_RATE.calls.bucket), calls, 'a download spends no call')

    // A spent download window refuses downloads and nothing else.
    await prisma.$executeRaw`UPDATE "rate_limit_buckets" SET "count" = ${FOLDER_SYNC_RATE.downloads.max}
      WHERE "key_hash" = ${rateLimitKeyHash(FOLDER_SYNC_RATE.downloads.bucket, world.executorId)}`
    await assert.rejects(download(), code('EXECUTOR_FOLDER_SYNC_RATE_LIMITED'))
    await snapshotFolderSync(prisma, world.deps, snapshotBody(world, now), now)
  } finally {
    await prisma.$executeRaw`DELETE FROM "rate_limit_buckets" WHERE "key_hash" IN (
      ${rateLimitKeyHash(FOLDER_SYNC_RATE.downloads.bucket, world.executorId)},
      ${rateLimitKeyHash(FOLDER_SYNC_RATE.calls.bucket, world.executorId)})`
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('an idle long-poll answers a pause within one fallback poll', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const { cursors } = await snapshotFolderSync(prisma, world.deps, snapshotBody(world))
    const started = Date.now()
    // Nothing changes in Nessie, so only the pause can end this wait early.
    const waiting = assert.rejects(pullFolderSyncChanges(prisma, { ...world.deps, fallbackPollMs: 100 },
      world.signed('changes', { cursors, wait: true }) as never), code('EXECUTOR_FOLDER_SYNC_PAUSED'))
    await new Promise((resolve) => setTimeout(resolve, 300))
    await pauseFolderSync(prisma, world.owner, world.executorId)
    await waiting
    assert.ok(Date.now() - started < 10_000, 'well before the 25 s long-poll ends')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a long-poll answers with what the owner may read after the wait, not before it', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const secret = await world.page(world.spaces.sensitive.id, { title: 'Salaries', body: '<p>One</p>' })
    const { cursors } = await snapshotFolderSync(prisma, world.deps, snapshotBody(world))
    assert.ok(world.spaces.sensitive.id in cursors)
    const waiting = pullFolderSyncChanges(prisma, { ...world.deps, fallbackPollMs: 100 },
      world.signed('changes', { cursors, wait: true }) as never)
    await new Promise((resolve) => setTimeout(resolve, 300))
    // While it waits, the space becomes an agent's own, then one of its pages changes.
    await prisma.knowledgeSpace.update({
      where: { id: world.spaces.sensitive.id }, data: { privateToAgentId: world.agent.id },
    })
    await world.provider.updatePage(secret.id, {
      organizationId: world.organizationId, body: '<p>Two</p>', authorType: 'user', authorId: world.colleagueId,
    })
    const answer = await waiting
    assert.equal(answer.pages.some((page) => page.id === secret.id), false, 'the page is not described')
    assert.equal(answer.spacesChanged, true, 'the daemon is sent to a snapshot')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a denied authority moves the row to needs_reauthorization with exactly one alert', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    await prisma.organizationMember.updateMany({
      where: { organizationId: world.organizationId, userId: world.ownerId }, data: { deactivatedAt: new Date() },
    })
    await assert.rejects(snapshotFolderSync(prisma, world.deps, snapshotBody(world)), code('EXECUTOR_FOLDER_SYNC_REAUTHORIZE'))
    await assert.rejects(snapshotFolderSync(prisma, world.deps, snapshotBody(world)), code('EXECUTOR_FOLDER_SYNC_REAUTHORIZE'))
    const row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(row.status, 'needs_reauthorization')
    assert.equal(row.healthReason, 'needs_reauthorization')
    const alerts = await prisma.userAlert.findMany({ where: { executorId: world.executorId } })
    assert.equal(alerts.length, 1, 'one transition, one alert')
    assert.equal(alerts[0]!.userId, world.ownerId)
    assert.equal(alerts[0]!.eventKey, folderSyncHealthEventKey(world.executorId, row.healthRevision))

    await prisma.organizationMember.updateMany({
      where: { organizationId: world.organizationId, userId: world.ownerId }, data: { deactivatedAt: null },
    })
    // Signing in again changes nothing: recovery is the explicit button.
    await assert.rejects(snapshotFolderSync(prisma, world.deps, snapshotBody(world)), code('EXECUTOR_FOLDER_SYNC_REAUTHORIZE'))
    await reauthorizeFolderSync(prisma, world.owner, world.executorId)
    const healed = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(healed.status, 'live')
    assert.equal(healed.healthReason, null)
    await snapshotFolderSync(prisma, world.deps, snapshotBody(world))
    assert.equal(await prisma.userAlert.count({ where: { executorId: world.executorId } }), 1)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('an authority that cannot be checked now is a retryable 503 that changes nothing', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const withoutAuthority = { ...world.deps, humanAuthority: undefined }
    await assert.rejects(snapshotFolderSync(prisma, withoutAuthority, snapshotBody(world)), (error: unknown) => {
      assert.ok(error instanceof FolderSyncError)
      assert.equal(error.code, 'EXECUTOR_FOLDER_SYNC_UNAVAILABLE')
      assert.equal(error.status, 503)
      return true
    })
    const row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(row.status, 'live')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('the heartbeat stores its folder-sync summary on the sync row, signed when present', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const executor = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })
    assert.ok(executor.machinePublicKey)
    const summary = { requested: true, state: 'up_to_date' as const, pending: 0, openConflicts: 1, heldDeletes: 0,
      lastReconcileAt: new Date().toISOString() }
    const observedAt = new Date().toISOString()
    // A forged summary does not verify against the machine key.
    const { privateKey } = generateKeyPairSync('ed25519')
    const payload = { connectionEpoch: '1', executorId: world.executorId, folderSync: summary, observedAt }
    const forged = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
      privateKey).toString('base64url')
    await assert.rejects(reportExecutorHeartbeat(prisma, { ...payload, signature: forged }),
      code('EXECUTOR_DAEMON_PROOF_INVALID'))
    await reportExecutorHeartbeat(prisma, { ...payload, signature: world.signHeartbeat(payload) })
    const row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.deepEqual(row.heartbeatSummary, summary)
    assert.equal(row.heartbeatSummaryAt?.toISOString(), observedAt)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
