import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import { loadConfig } from '@nessie/config'
import { confirmFolderSync } from '@nessie/executor-manage'
import { createSpreadsheetPage, createSpreadsheetService, createSpreadsheetSnapshot } from '@nessie/knowledge'
import Fastify from 'fastify'

import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import { rateLimitFor } from '../src/services/rate-limit-rules.js'
import { resolveGlobalRateLimitBucket } from '../src/routes/auth-rate-limit.js'
import { registerExecutorDaemonSyncRoutes } from '../src/routes/executor-daemon-sync-routes.js'
import { goLive, seedSyncWorld, syncPrisma } from '../../packages/executor-manage/test/folder-sync-fixture.js'

/**
 * The daemon's folder-sync routes over HTTP (docs/standards/folder-sync.md →
 * "Wire"): the `{ data }` envelope, refusals as `{ error: { code, details } }`
 * with the contract's statuses, the header-envelope byte routes with Range,
 * a raw upload part, and the per-IP buckets the global hook applies.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const digestOf = (bytes: Buffer) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

dbTest('the sync routes answer the contract over HTTP', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  const app = Fastify({ logger: false })
  registerRawBodyJsonParser(app)
  registerExecutorDaemonSyncRoutes(app, {
    prisma,
    config: loadConfig({ argv: [], env: {} }),
    fileService: world.fileService,
    humanAuthority: world.deps.humanAuthority,
    sharedModelClient: null,
  } as never)
  await app.ready()
  try {
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object })
    const handshake = await post('/api/executor-daemon/sync/handshake',
      world.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }))
    assert.equal(handshake.statusCode, 200, handshake.body)
    assert.equal(handshake.json().data.status, 'requested')
    assert.equal(await prisma.auditLog.count({
      where: { organizationId: world.organizationId, action: 'executor.folder_sync.requested' },
    }), 1)
    const waiting = await post('/api/executor-daemon/sync/snapshot', world.signed('snapshot', { cursor: null }))
    assert.equal(waiting.statusCode, 409)
    assert.equal(waiting.json().error.code, 'EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED')

    await confirmFolderSync(prisma, world.owner, world.executorId)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    const snapshot = await post('/api/executor-daemon/sync/snapshot', world.signed('snapshot', { cursor: null }))
    assert.equal(snapshot.statusCode, 200, snapshot.body)
    const page = snapshot.json().data.pages.find((entry: { id: string }) => entry.id === doc.id)
    assert.ok(page)

    // A write from a stale base answers 409 with the head and the reason.
    await world.provider.updatePage(doc.id, {
      organizationId: world.organizationId, body: '<p>Edited in Nessie</p>', authorType: 'user', authorId: world.colleagueId,
    })
    const stale = await post(`/api/executor-daemon/sync/pages/${doc.id}/document`, world.signed('write_document', {
      operationKey: randomUUID(), pageId: doc.id, baseRevision: page.revision, baseVersionId: page.head.versionId,
      markdown: 'Mine\n', changeComment: 'Synced from Ondrej PC',
    }))
    assert.equal(stale.statusCode, 409)
    assert.equal(stale.json().error.code, 'EXECUTOR_FOLDER_SYNC_CONFLICT')
    assert.equal(stale.json().error.details.reason, 'head_changed')
    // The path and the signed body must name the same page.
    const mismatched = await post(`/api/executor-daemon/sync/pages/${randomUUID()}/document`, world.signed('write_document', {
      operationKey: randomUUID(), pageId: doc.id, baseRevision: 0, baseVersionId: null, markdown: 'x\n',
      changeComment: 'x',
    }))
    assert.equal(mismatched.statusCode, 400)

    // Bytes: the header envelope, Range and the ETag.
    const head = (await post('/api/executor-daemon/sync/snapshot', world.signed('snapshot', { cursor: null })))
      .json().data.pages.find((entry: { id: string }) => entry.id === doc.id).head
    const sealed = world.envelope('download', { pageId: doc.id, versionId: head.versionId })
    const bytes = await app.inject({
      method: 'GET', url: `/api/executor-daemon/sync/pages/${doc.id}/versions/${head.versionId}/bytes`,
      headers: { 'x-nessie-executor-sync': sealed.header, 'x-nessie-executor-signature': sealed.signature, range: 'bytes=0-3' },
    })
    assert.equal(bytes.statusCode, 206, bytes.body)
    assert.equal(bytes.headers.etag, `"${head.versionId}-${head.contentHash}"`)
    assert.equal(bytes.rawPayload.length, 4)
    const unsigned = await app.inject({
      method: 'GET', url: `/api/executor-daemon/sync/pages/${doc.id}/versions/${head.versionId}/bytes`,
    })
    assert.equal(unsigned.statusCode, 400)
    assert.equal(unsigned.json().error.code, 'EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID')

    // An upload: begin, one raw part, complete.
    const file = randomBytes(300)
    const begun = await post('/api/executor-daemon/sync/uploads', world.signed('upload_begin', {
      sessionKey: randomUUID(),
      intent: { kind: 'new_page', pageKey: randomUUID(), spaceId: world.spaces.project.id, parentPageId: null, title: 'a.bin' },
      filename: 'a.bin', mime: 'application/octet-stream', byteLength: file.length, digest: digestOf(file), partCount: 1,
    }))
    assert.equal(begun.statusCode, 200, begun.body)
    const uploadId = begun.json().data.uploadId
    const partEnvelope = world.envelope('upload_part', { uploadId, partNumber: 1, byteLength: file.length, digest: digestOf(file) })
    const sent = await app.inject({
      method: 'PUT', url: `/api/executor-daemon/sync/uploads/${uploadId}/parts/1`, payload: file,
      headers: {
        'content-type': 'application/octet-stream',
        'x-nessie-executor-sync': partEnvelope.header, 'x-nessie-executor-signature': partEnvelope.signature,
      },
    })
    assert.equal(sent.statusCode, 200, sent.body)
    assert.deepEqual(sent.json().data.partsReceived, [1])
    const completed = await post(`/api/executor-daemon/sync/uploads/${uploadId}/complete`,
      world.signed('upload_complete', { uploadId }))
    assert.equal(completed.statusCode, 200, completed.body)
    assert.equal(completed.json().data.outcome, 'created')
    assert.equal(completed.json().data.page.head.contentHash, digestOf(file))
    assert.ok(await prisma.auditLog.count({
      where: { organizationId: world.organizationId, action: 'kb.page.created' },
    }) >= 1)
  } finally {
    await app.close()
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a new spreadsheet reaches the mirror through the process\'s one spreadsheet service', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  const touched = new Set<string>()
  const real = createSpreadsheetService({
    prisma, fileService: world.fileService,
    createPage: (input) => world.provider.createPage(input),
    addFileVersion: (input) => world.provider.addFileVersion(input),
  })
  // The renderer must read the instance it is handed, never build its own.
  const service = new Proxy(real, { get: (target, key, receiver) => {
    touched.add(String(key))
    return Reflect.get(target, key, receiver)
  } })
  const app = Fastify({ logger: false })
  registerRawBodyJsonParser(app)
  registerExecutorDaemonSyncRoutes(app, {
    prisma, config: loadConfig({ argv: [], env: {} }), fileService: world.fileService,
    humanAuthority: world.deps.humanAuthority, sharedModelClient: null,
  } as never, { service } as never)
  await app.ready()
  try {
    await goLive(prisma, world)
    const sheet = await createSpreadsheetPage(real, {
      organizationId: world.organizationId, projectId: world.project.id, spaceId: world.spaces.project.id,
      title: 'Budget', authorId: world.ownerId, authorType: 'user', createdBy: world.ownerId,
    })
    const describe = async () => (await app.inject({
      method: 'POST', url: '/api/executor-daemon/sync/snapshot',
      payload: world.signed('snapshot', { cursor: null }),
    })).json().data.pages.find((entry: { id: string }) => entry.id === sheet.id)
    // Created, never edited: no version, so nothing to put on disk yet.
    assert.equal((await describe()).notSyncedReason, 'no_content_yet')

    // The idle sweep's first version (worker/src/control/spreadsheet-compact.ts).
    await createSpreadsheetSnapshot(real, {
      organizationId: world.organizationId, pageId: sheet.id,
      actor: { type: 'user', id: world.ownerId, displayName: 'Nessie' },
      attribution: { organizationId: world.organizationId, actorType: 'system', actorId: 'spreadsheet-compaction' } as never,
      reason: 'compaction', changeComment: 'compaction',
    })
    touched.clear()
    const described = await describe()
    assert.equal(described.notSyncedReason, null)
    assert.equal(described.head.extension, 'xlsx')
    assert.ok(touched.has('prisma'), 'the rendition read the shared service')

    const download = async () => {
      const sealed = world.envelope('download', { pageId: sheet.id, versionId: described.head.versionId })
      return app.inject({
        method: 'GET', url: `/api/executor-daemon/sync/pages/${sheet.id}/versions/${described.head.versionId}/bytes`,
        headers: { 'x-nessie-executor-sync': sealed.header, 'x-nessie-executor-signature': sealed.signature },
      })
    }
    const first = await download()
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(digestOf(first.rawPayload), described.head.contentHash)
    // Rendered on demand every time, and the same bytes every time.
    assert.equal(digestOf((await download()).rawPayload), described.head.contentHash)
  } finally {
    await app.close()
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a quiet changes long-poll over a real connection waits for news, and a replayed archive is audited once', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  const app = Fastify({ logger: false })
  registerRawBodyJsonParser(app)
  registerExecutorDaemonSyncRoutes(app, {
    prisma, config: loadConfig({ argv: [], env: { DATABASE_URL: process.env.DATABASE_URL } }),
    fileService: world.fileService, humanAuthority: world.deps.humanAuthority, sharedModelClient: null,
  } as never)
  // A listening server, not inject: the request stream closing after its
  // body is read is what aborted every wait at once.
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  const post = async (path: string, body: unknown) => (await fetch(`${base}/api/executor-daemon/sync/${path}`, {
    body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST',
  })).json() as Promise<{ data: Record<string, unknown> }>
  try {
    await goLive(prisma, world)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    const { cursors } = (await post('snapshot', world.signed('snapshot', { cursor: null }))).data
    // The replica's first wait opens its LISTEN connection, and a newly
    // established LISTEN wakes every waiter to re-read (pg-listener's
    // onReconnect), so that first wait answers at once by design.
    await post('changes', world.signed('changes', { cursors, wait: true }))
    // Now a quiet wait must hold until there is news. Before the fix the
    // request stream's close aborted it after a millisecond, empty-handed.
    const waiting = post('changes', world.signed('changes', { cursors, wait: true }))
      .then((answer) => ({ answer, at: Date.now() }))
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const createdAt = Date.now()
    const late = await world.page(world.spaces.project.id, { title: 'Late', body: '<p>x</p>' })
    const { answer, at } = await waiting
    const changes = (answer.data as { changes: Array<{ pageId: string | null }> }).changes
    assert.ok(at >= createdAt, `the long-poll answered ${createdAt - at} ms before there was news`)
    assert.ok(changes.some((row) => row.pageId === late.id), `the answer names the new page: ${JSON.stringify(changes)}`)

    // The same archive twice (a lost answer retried): one archive, one audit row.
    const heldDeleteBatchId = randomUUID()
    const archive = world.signed('archive', {
      operationKey: randomUUID(), pageId: doc.id, baseRevision: doc.revision, descendantCount: 0, heldDeleteBatchId,
    })
    await post(`pages/${doc.id}/archive`, archive)
    await post(`pages/${doc.id}/archive`, archive)
    const audits = await prisma.auditLog.findMany({
      where: { organizationId: world.organizationId, action: 'kb.page.archived', resourceId: doc.id },
    })
    assert.equal(audits.length, 1)
    // The batch was never confirmed in Nessie, so its id is not taken on the daemon's word.
    const metadata = audits[0]!.metadata as Record<string, unknown>
    assert.equal(metadata.heldDeleteBatchId, null)
    assert.equal(metadata.heldDeleteDecidedOnComputer, true)
  } finally {
    await app.close()
    await world.teardown()
    await prisma.$disconnect()
  }
})

test('the sync routes pair with their own per-IP buckets', () => {
  const config = loadConfig({ argv: [], env: {} })
  assert.equal(resolveGlobalRateLimitBucket({
    isPublic: true, method: 'POST', routePath: '/api/executor-daemon/sync/report',
  }), 'executorSyncIp')
  // A download is one GET per file and has no body: an initial sync of
  // thousands of files must not stall at the upload part's 120 a minute.
  assert.equal(resolveGlobalRateLimitBucket({
    isPublic: true, method: 'GET', routePath: '/api/executor-daemon/sync/pages/:pageId/versions/:versionId/bytes',
  }), 'executorSyncDownloadIp')
  assert.equal(resolveGlobalRateLimitBucket({
    isPublic: true, method: 'PUT', routePath: '/api/executor-daemon/sync/uploads/:uploadId/parts/:partNumber',
  }), 'executorSyncBytesIp')
  assert.deepEqual(rateLimitFor(config, 'executorSyncIp').rule, { max: 300, windowMs: 60_000 })
  assert.deepEqual(rateLimitFor(config, 'executorSyncDownloadIp').rule, { max: 1_200, windowMs: 60_000 })
  assert.deepEqual(rateLimitFor(config, 'executorSyncBytesIp').rule, { max: 120, windowMs: 60_000 })
  assert.equal(rateLimitFor(config, 'executorSyncDownloadIp').bucket, 'executor.sync_download.ip')
  // Nothing else moves: the daemon session routes keep their floor.
  assert.equal(resolveGlobalRateLimitBucket({
    isPublic: true, method: 'POST', routePath: '/api/executor-daemon/heartbeat',
  }), 'executorDaemonSessionIp')
})
