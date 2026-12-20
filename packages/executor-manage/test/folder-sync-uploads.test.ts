import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import { collectStream, getStorage } from '@nessie/runtime'
import {
  FOLDER_SYNC_PART_BYTES,
  folderSyncDownloadEtag,
  type FolderSyncUploadIntent,
} from '@nessie/schemas'

import { readFolderSyncVersionBytes } from '../src/folder-sync-bytes.js'
import { FolderSyncError } from '../src/folder-sync-errors.js'
import { pruneFolderSyncUploads } from '../src/folder-sync-sweeps.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma } from './folder-sync-fixture.js'
import { begin, complete, digestOf, newPage, part, refused, sendAll, withinUploadDeadline } from './folder-sync-upload-fixture.js'

/**
 * Upload sessions and downloads (docs/standards/folder-sync.md → "Wire"):
 * parts checked against their signed digests, the whole file against its
 * digest, storage quota before any row, a completed session answering its
 * retry after its parts are gone, a completion racing the expiry sweep, and
 * the bytes route's Range and ETag.
 */

dbTest('a two-part file becomes a page; corrupt parts are refused; a retried complete answers again', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = randomBytes(FOLDER_SYNC_PART_BYTES + 1234)
    const sessionKey = randomUUID()
    const intent = newPage(world)
    const session = await begin(prisma, world, intent, bytes, sessionKey)
    assert.equal(session.partCount, 2)
    assert.deepEqual(session.partsReceived, [])
    // Resuming the same session answers the same upload.
    assert.equal((await begin(prisma, world, intent, bytes, sessionKey)).uploadId, session.uploadId)
    await assert.rejects(begin(prisma, world, newPage(world), bytes, sessionKey), refused('EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH'))

    const tail = bytes.subarray(FOLDER_SYNC_PART_BYTES)
    const corrupt = Buffer.from(tail)
    corrupt[0] = corrupt[0]! ^ 0xff
    await assert.rejects(part(prisma, world, session.uploadId, 2, corrupt, tail), refused('EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID'))
    await assert.rejects(part(prisma, world, session.uploadId, 2, tail.subarray(1)), refused('EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID'))
    await assert.rejects(complete(prisma, world, session.uploadId), refused('EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID'))

    await sendAll(prisma, world, session.uploadId, bytes)
    const created = await complete(prisma, world, session.uploadId)
    assert.equal(created.outcome, 'created')
    assert.equal(created.page.kind, 'file')
    assert.equal(created.page.head?.contentHash, digestOf(bytes), 'the stored digest')
    const head = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: created.page.head!.versionId } })
    const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: head.attachmentId! } })
    assert.equal(stored.storedSha256, digestOf(bytes), 'kept on the attachment as it was stored')
    const row = await prisma.executorFolderSyncUpload.findUniqueOrThrow({ where: { id: session.uploadId } })
    assert.ok(row.completedAt)

    // The expired part leases are reclaimed. A retried complete answers from the session.
    await pruneFolderSyncUploads(prisma, world.fileService, new Date(Date.now() + 2 * 60 * 60 * 1000))
    assert.equal(await prisma.executorFolderSyncPartAttempt.count({ where: { uploadId: session.uploadId } }), 0)
    assert.deepEqual(await complete(prisma, world, session.uploadId), created)
    const usage = await prisma.storageUsageEvent.aggregate({
      where: { organizationId: world.organizationId }, _sum: { deltaBytes: true },
    })
    assert.equal(usage._sum.deltaBytes, BigInt(bytes.length), 'stored and accounted once')

    // Downloading it: the whole file, then a range, bound to the version.
    const versionId = created.page.head!.versionId
    const download = async (range?: string) => {
      const sealed = world.envelope('download', { pageId: created.page.id, versionId })
      return readFolderSyncVersionBytes(prisma, world.deps, {
        pageId: created.page.id, versionId, envelopeHeader: sealed.header, signatureHeader: sealed.signature,
        ...(range ? { range } : {}),
      })
    }
    const whole = await download()
    assert.equal(whole.status, 200)
    assert.equal(whole.headers.etag, folderSyncDownloadEtag(versionId, digestOf(bytes)))
    assert.deepEqual(await collectStream(whole.body as Readable), bytes)
    const ranged = await download(`bytes=${FOLDER_SYNC_PART_BYTES - 2}-${FOLDER_SYNC_PART_BYTES + 3}`)
    assert.equal(ranged.status, 206)
    assert.equal(ranged.headers['content-range'], `bytes ${FOLDER_SYNC_PART_BYTES - 2}-${FOLDER_SYNC_PART_BYTES + 3}/${bytes.length}`)
    assert.deepEqual(await collectStream(ranged.body as Readable),
      bytes.subarray(FOLDER_SYNC_PART_BYTES - 2, FOLDER_SYNC_PART_BYTES + 4))
    assert.equal((await download(`bytes=${bytes.length + 5}-`)).status, 416)
    const transfers = await prisma.connectorUsageEvent.findMany({
      where: { organizationId: world.organizationId, connectorType: 'storage', operation: 'download' },
    })
    assert.ok(transfers.every((event) => (event.metadata as { source?: string }).source === 'executor.folder_sync'))
    assert.equal(transfers.reduce((sum, event) => sum + Number(event.units), 0), bytes.length + 6)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a second session for a page key already used answers its page and keeps no second copy', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = randomBytes(256)
    const intent = newPage(world)
    const first = await begin(prisma, world, intent, bytes)
    await sendAll(prisma, world, first.uploadId, bytes)
    const created = await complete(prisma, world, first.uploadId)
    // The daemon lost its session (a crash before it was recorded) and begins
    // the same page again under a new session key.
    const again = await begin(prisma, world, intent, bytes)
    assert.notEqual(again.uploadId, first.uploadId)
    await sendAll(prisma, world, again.uploadId, bytes)
    const replayed = await complete(prisma, world, again.uploadId)
    assert.equal(replayed.page.id, created.page.id)
    assert.equal(await prisma.knowledgePage.count({ where: { organizationId: world.organizationId, kind: 'file' } }), 1)
    assert.equal(await prisma.attachment.count({ where: { organizationId: world.organizationId } }), 1,
      'the replayed session\'s bytes are not left stored and accounted')
    const usage = await prisma.storageUsageEvent.aggregate({
      where: { organizationId: world.organizationId }, _sum: { deltaBytes: true },
    })
    assert.equal(usage._sum.deltaBytes, BigInt(bytes.length), 'accounted once')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a full quota refuses the upload and leaves no page, no receipt and no bytes', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = randomBytes(64)
    const session = await begin(prisma, world, newPage(world), bytes)
    await sendAll(prisma, world, session.uploadId, bytes)
    await prisma.budget.create({ data: {
      mode: 'off', organizationId: world.organizationId, scopeId: world.organizationId,
      scopeType: 'organization', storageLimitBytes: 10n,
    } })
    await assert.rejects(complete(prisma, world, session.uploadId), refused('EXECUTOR_FOLDER_SYNC_QUOTA_EXCEEDED'))
    assert.equal(await prisma.knowledgePage.count({ where: { organizationId: world.organizationId, kind: 'file' } }), 0)
    assert.equal(await prisma.executorFolderSyncOperation.count({ where: { executorId: world.executorId } }), 0)
    assert.equal(await prisma.attachment.count({ where: { organizationId: world.organizationId } }), 0)
    await assert.rejects(begin(prisma, world, newPage(world), bytes), refused('EXECUTOR_FOLDER_SYNC_QUOTA_EXCEEDED'))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a new version from a stale base is a 409; bytes equal to the head store nothing', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const first = randomBytes(100)
    const page = await (async () => {
      const session = await begin(prisma, world, newPage(world), first)
      await sendAll(prisma, world, session.uploadId, first)
      return (await complete(prisma, world, session.uploadId)).page
    })()
    const version = (operationKey = randomUUID()): FolderSyncUploadIntent => ({
      kind: 'new_version', operationKey, pageId: page.id, baseRevision: page.revision,
      baseVersionId: page.head!.versionId, changeComment: 'Synced from Ondrej PC',
    })
    const forged = await begin(prisma, world, version(), first)
    await sendAll(prisma, world, forged.uploadId, Buffer.from(first.map(byte => byte ^ 1)))
    await assert.rejects(complete(prisma, world, forged.uploadId), refused('EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID'))
    const same = await begin(prisma, world, version(), first)
    await sendAll(prisma, world, same.uploadId, first)
    const current = await complete(prisma, world, same.uploadId)
    assert.equal(current.outcome, 'already_current')
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId: page.id } }), 1)

    const second = randomBytes(100)
    const operationKey = randomUUID()
    const next = await begin(prisma, world, version(operationKey), second)
    await sendAll(prisma, world, next.uploadId, second)
    const written = await complete(prisma, world, next.uploadId)
    assert.equal(written.outcome, 'written')
    assert.equal(written.page.head?.contentHash, digestOf(second))

    const stale = await begin(prisma, world, version(), randomBytes(100))
    const third = randomBytes(100)
    const staleSession = await begin(prisma, world, version(), third)
    await sendAll(prisma, world, staleSession.uploadId, third)
    await assert.rejects(complete(prisma, world, staleSession.uploadId), (error: unknown) => {
      refused('EXECUTOR_FOLDER_SYNC_CONFLICT')(error)
      assert.equal((error as FolderSyncError).details?.reason, 'head_changed')
      return true
    })
    assert.ok(stale.uploadId)
    assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId: page.id } }), 2)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('original local bytes settle remote_only after the same draft id changes remotely', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = Buffer.from('original mirror bytes')
    const store = (text: Buffer) => world.fileService.store({
      organizationId: world.organizationId, uploaderId: world.ownerId, filename: 'report.bin',
      mime: 'application/octet-stream', body: Readable.from([text]),
      attribution: { organizationId: world.organizationId, actorId: world.ownerId, actorType: 'user' },
    })
    const first = await store(bytes)
    const page = await world.page(world.spaces.project.id, { kind: 'file', attachmentId: first.attachment.id })
    const base = page.latestVersion!
    const intent = (): FolderSyncUploadIntent => ({ kind: 'new_version', operationKey: randomUUID(), pageId: page.id,
      baseRevision: page.revision, baseVersionId: base.id, changeComment: 'Synced original bytes' })
    const upload = await begin(prisma, world, intent(), bytes)
    const forged = await begin(prisma, world, intent(), bytes)
    await sendAll(prisma, world, forged.uploadId, Buffer.alloc(bytes.length, 1))
    const original = await prisma.attachment.findUniqueOrThrow({ where: { id: first.attachment.id } })
    assert.equal(original.storedSha256, digestOf(bytes))
    await sendAll(prisma, world, upload.uploadId, bytes)
    const replacement = await store(Buffer.from('new server bytes'))
    const edited = await world.provider.addFileVersion({
      organizationId: world.organizationId, authorId: world.ownerId, authorType: 'user',
      pageId: page.id, attachmentId: replacement.attachment.id,
    })
    assert.equal(edited?.id, base.id)
    assert.equal(edited?.releasedAttachmentId, first.attachment.id)
    await world.fileService.delete(first.attachment.id, world.organizationId,
      { organizationId: world.organizationId, actorId: world.ownerId, actorType: 'user' },
      undefined, { onlyUnreferenced: true })
    await assert.rejects(complete(prisma, world, forged.uploadId), refused('EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID'))
    const settled = await complete(prisma, world, upload.uploadId)
    assert.equal(settled.outcome, 'remote_only')
    const intermediate = Buffer.from('new server bytes')
    assert.equal(settled.page.head?.contentHash, digestOf(intermediate))
    assert.equal(await prisma.attachment.count({ where: { organizationId: world.organizationId } }), 1)
    await prisma.knowledgePageVersion.update({ where: { id: base.id }, data: { draftPinned: true } })
    const newest = await store(Buffer.from('third server revision'))
    const fork = await world.provider.addFileVersion({
      organizationId: world.organizationId, authorId: world.ownerId, authorType: 'user',
      pageId: page.id, attachmentId: newest.attachment.id,
    })
    assert.notEqual(fork?.id, base.id)
    const replayBase = await begin(prisma, world, intent(), bytes)
    await sendAll(prisma, world, replayBase.uploadId, bytes)
    assert.equal((await complete(prisma, world, replayBase.uploadId)).outcome, 'remote_only')
    const localEdit = await begin(prisma, world, intent(), intermediate)
    await sendAll(prisma, world, localEdit.uploadId, intermediate)
    await assert.rejects(complete(prisma, world, localEdit.uploadId), refused('EXECUTOR_FOLDER_SYNC_CONFLICT'))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a retried part invalidates a no-op completion with an older selection', { timeout: 30_000 }, async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = Buffer.from('the current file')
    const initial = await begin(prisma, world, newPage(world), bytes)
    await sendAll(prisma, world, initial.uploadId, bytes)
    const { page } = await complete(prisma, world, initial.uploadId)
    const upload = await begin(prisma, world, { kind: 'new_version', operationKey: randomUUID(),
      pageId: page.id, baseRevision: page.revision, baseVersionId: page.head!.versionId,
      changeComment: 'Retry original file' }, bytes)
    await sendAll(prisma, world, upload.uploadId, bytes)

    const raced = { ...world, deps: { ...world.deps, fileService: {
      ...world.fileService,
      verifyMultipartDigest: async (input: Parameters<typeof world.fileService.verifyMultipartDigest>[0]) => {
        await part(prisma, world, upload.uploadId, 1, Buffer.alloc(bytes.length, 42))
        // The retired key is still readable. The receipt has to reject the changed selection.
        await world.fileService.verifyMultipartDigest(input)
      },
    } } }
    await withinUploadDeadline(assert.rejects(
      complete(prisma, raced, upload.uploadId), refused('EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID'),
    ))
    assert.equal(await prisma.executorFolderSyncOperation.count({ where: { executorId: world.executorId } }), 0)
    await assert.rejects(complete(prisma, world, upload.uploadId), refused('EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID'))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a PUT finishing after session completion cannot change the verified bytes', { timeout: 30_000 }, async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  const putStarted = Promise.withResolvers<string>()
  const finishPut = Promise.withResolvers<void>()
  let retry: Promise<unknown> | undefined
  try {
    await goLive(prisma, world)
    const bytes = Buffer.from('the current file')
    const initial = await begin(prisma, world, newPage(world), bytes)
    await sendAll(prisma, world, initial.uploadId, bytes)
    const { page } = await complete(prisma, world, initial.uploadId)
    const upload = await begin(prisma, world, { kind: 'new_version', operationKey: randomUUID(),
      pageId: page.id, baseRevision: page.revision, baseVersionId: page.head!.versionId,
      changeComment: 'Retry original file' }, bytes)
    await sendAll(prisma, world, upload.uploadId, bytes)

    const selected = await prisma.executorFolderSyncPartAttempt.findFirstOrThrow({
      where: { uploadId: upload.uploadId, state: 'selected' },
    })
    const replacement = Buffer.alloc(bytes.length, 42)
    const raced = { ...world, deps: { ...world.deps, fileService: {
      ...world.fileService,
      appendPart: async (input: Parameters<typeof world.fileService.appendPart>[0]) => {
        putStarted.resolve(input.uploadKey)
        await finishPut.promise
        await world.fileService.appendPart(input)
      },
      discardMultipartPart: async () => { throw new Error('Inline cleanup unavailable') },
    } } }
    const pending = part(prisma, raced, upload.uploadId, 1, replacement)
    retry = pending.catch(() => undefined)
    const lateKey = await withinUploadDeadline(Promise.race([
      putStarted.promise, pending.then(() => assert.fail('PUT did not start')),
    ]))
    assert.notEqual(lateKey, selected.uploadKey)

    // The pending PUT owns no database connection or lock while completion runs.
    const completed = await withinUploadDeadline(complete(prisma, world, upload.uploadId))
    assert.equal(completed.outcome, 'already_current')
    assert.equal(completed.page.head?.contentHash, digestOf(bytes))
    const abandoned = await prisma.executorFolderSyncPartAttempt.findFirstOrThrow({ where: { uploadKey: lateKey } })
    assert.equal(abandoned.state, 'retired')
    assert.equal(abandoned.putSettled, false, 'cleanup remembers a PUT that has not returned')
    const storage = getStorage({ provider: 'filesystem', localPath: world.storageDir })
    assert.equal(await storage.get(lateKey + '/1'), null)
    assert.deepEqual(await storage.get(selected.uploadKey + '/1'), bytes, 'the committed bytes are still leased')

    finishPut.resolve()
    assert.deepEqual((await pending).partsReceived, [1])
    assert.deepEqual(await storage.get(lateKey + '/1'), replacement, 'the late PUT really landed')
    await pruneFolderSyncUploads(prisma, world.fileService, new Date(Date.now() + 2 * 60 * 60 * 1000))
    assert.equal(await storage.get(lateKey + '/1'), null)
    assert.equal(await storage.get(selected.uploadKey + '/1'), null)
    assert.equal(await prisma.executorFolderSyncPartAttempt.count({ where: { uploadId: upload.uploadId } }), 0)
    assert.deepEqual(await complete(prisma, world, upload.uploadId), completed)
  } finally {
    finishPut.resolve()
    await retry
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a completion racing the expiry sweep either completes intact or is told to begin again', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    for (let round = 0; round < 3; round += 1) {
      const bytes = randomBytes(2048)
      const session = await begin(prisma, world, newPage(world, `race-${round}.bin`), bytes)
      await sendAll(prisma, world, session.uploadId, bytes)
      const later = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
      const [completion] = await Promise.allSettled([
        complete(prisma, world, session.uploadId),
        pruneFolderSyncUploads(prisma, world.fileService, later),
      ])
      if (completion.status === 'fulfilled') {
        const attachmentId = (await prisma.knowledgePageVersion.findFirstOrThrow({
          where: { id: completion.value.page.head!.versionId },
        })).attachmentId!
        const opened = await world.fileService.openStream(attachmentId, world.organizationId)
        assert.deepEqual(await collectStream(opened!.stream), bytes, 'a completed upload is intact')
      } else {
        refused('EXECUTOR_FOLDER_SYNC_UPLOAD_EXPIRED')(completion.reason)
      }
    }
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
