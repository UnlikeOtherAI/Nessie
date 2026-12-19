import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import {
  EXECUTOR_FOLDER_SYNC_ENVELOPE_HEADER,
  EXECUTOR_FOLDER_SYNC_SIGNATURE_HEADER,
  FOLDER_SYNC_PART_BYTES,
  FolderSyncUploadBeginRequestSchema,
  FolderSyncUploadCompleteRequestSchema,
} from '@nessie/schemas'

import { ExecutorApiError } from '../../../executor/src/api-client.js'
import { recordFailure } from '../../../executor/src/folder-sync/engine-failures.js'
import { uploadSessionKey } from '../../../executor/src/folder-sync/reconcile-model.js'
import { createFolderSyncTransport } from '../../../executor/src/folder-sync/transport.js'
import { FolderSyncError } from '../src/folder-sync-errors.js'
import { pruneFolderSyncUploads } from '../src/folder-sync-sweeps.js'
import { beginFolderSyncUpload, completeFolderSyncUpload, putFolderSyncUploadPart } from '../src/folder-sync-uploads.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma } from './folder-sync-fixture.js'
import { digestOf, part, withinUploadDeadline } from './folder-sync-upload-fixture.js'

dbTest('the Computer resends a changed part and the sweep reclaims the rejected file', { timeout: 30_000 }, async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const filename = 'report.bin'
    const tail = Buffer.from('the remaining bytes')
    const bytes = Buffer.concat([Buffer.alloc(FOLDER_SYNC_PART_BYTES, 17), tail])
    const pageKey = randomUUID()
    const expectedHash = digestOf(bytes)
    const intent = {
      kind: 'new_page', pageKey, spaceId: world.spaces.project.id, parentPageId: null, title: filename,
    } as const
    const source = {
      byteLength: bytes.length, expectedHash,
      read: async (offset: number, length: number) => bytes.subarray(offset, offset + length),
    }
    const begins: Array<{ id: string; parts: number[] }> = []
    const puts: number[] = []
    let rejected: { id: string; key: string } | undefined
    let deletionFailures = 2
    const deleteObject = world.storage.delete.bind(world.storage)
    world.storage.delete = async key => {
      if (key === rejected?.key && deletionFailures > 0) {
        deletionFailures--
        throw new Error('temporary storage failure')
      }
      await deleteObject(key)
    }
    const raced = { ...world.deps, fileService: {
      ...world.fileService,
      completeMultipartStore: async (input: Parameters<typeof world.fileService.completeMultipartStore>[0]) => {
        const stored = await world.fileService.completeMultipartStore(input)
        if (!rejected) {
          rejected = { id: stored.attachment.id, key: stored.attachment.storageKey }
          assert.ok(await prisma.executorFolderSyncStagedFile.findUnique({ where: { attachmentId: rejected.id } }))
          await part(prisma, world, begins[0]!.id, 2, Buffer.alloc(tail.length, 42))
        }
        return stored
      },
    } }
    const client = createFolderSyncTransport(() => ({
      apiBaseUrl: 'http://folder-sync.test', executorId: world.executorId,
      machinePrivateKey: world.machinePrivateKey, connectionEpoch: '1',
    }), {
      pairing: async () => assert.fail('unexpected pairing'),
      syncGetBytes: async () => assert.fail('unexpected download'),
      syncPost: async <T>(_base: string, path: string, body: unknown): Promise<T> => {
        if (path.endsWith('/uploads')) {
          const result = await beginFolderSyncUpload(prisma, raced, FolderSyncUploadBeginRequestSchema.parse(body))
          begins.push({ id: result.uploadId, parts: result.partsReceived })
          return result as T
        }
        const request = FolderSyncUploadCompleteRequestSchema.parse(body)
        assert.ok(path.endsWith('/' + request.uploadId + '/complete'))
        try {
          return await completeFolderSyncUpload(prisma, raced, request.uploadId, request) as T
        } catch (error) {
          if (!(error instanceof FolderSyncError)) throw error
          throw new ExecutorApiError(error.message, { code: error.code, status: error.status, details: error.details })
        }
      },
      syncPutBytes: async <T>(_base: string, path: string, headers: Record<string, string>, data: Uint8Array) => {
        const [uploads, uploadId, parts, ordinal] = path.split('/').slice(-4)
        assert.ok(uploads === 'uploads' && uploadId && parts === 'parts' && ordinal)
        const partNumber = Number(ordinal)
        puts.push(partNumber)
        return await putFolderSyncUploadPart(prisma, raced, {
          uploadId, partNumber, bytes: Buffer.from(data),
          envelopeHeader: headers[EXECUTOR_FOLDER_SYNC_ENVELOPE_HEADER],
          signatureHeader: headers[EXECUTOR_FOLDER_SYNC_SIGNATURE_HEADER],
        }) as T
      },
    })
    const upload = () => client.uploadFile({
      sessionKey: uploadSessionKey({ relPath: filename }, expectedHash, pageKey),
      intent, filename, mime: 'application/octet-stream',
    }, source)
    const failure: unknown = await withinUploadDeadline(upload().then(
      () => assert.fail('superseded selection settled'), error => error,
    ))
    assert.ok(failure instanceof ExecutorApiError)
    assert.equal(failure.status, 400)
    assert.equal(failure.code, 'EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID')
    const ctx = { now: Date.now } as Parameters<typeof recordFailure>[0]
    assert.equal(await recordFailure(ctx, new Map(), { type: 'createRemote' } as Parameters<typeof recordFailure>[2],
      null, filename, failure), 'replan')
    assert.deepEqual(puts, [1, 2])
    assert.ok(rejected)
    assert.equal(deletionFailures, 1, 'request attempted immediate FileService deletion')
    assert.deepEqual(await world.storage.get(rejected.key), bytes)
    const scopedCharge = async (attachmentId: string) => {
      const aggregate = await prisma.storageUsageEvent.aggregate({
        where: { attachmentId, organizationId: world.organizationId, uploaderId: world.ownerId,
          projectId: world.project.id, teamId: world.spaces.project.teamId, spaceId: world.spaces.project.id },
        _sum: { deltaBytes: true },
      })
      return aggregate._sum.deltaBytes
    }
    assert.equal(await scopedCharge(rejected.id), BigInt(bytes.length))
    const afterRejection = new Date(Date.now() + 1000)
    await pruneFolderSyncUploads(prisma, world.fileService, afterRejection)
    assert.ok(await prisma.executorFolderSyncStagedFile.findUnique({ where: { attachmentId: rejected.id } }))
    const afterRetry = new Date(afterRejection.getTime() + 120_000)
    await pruneFolderSyncUploads(prisma, world.fileService, afterRetry)
    assert.equal(await world.storage.get(rejected.key), null)
    assert.equal(await prisma.attachment.findUnique({ where: { id: rejected.id } }), null)
    assert.equal(await scopedCharge(rejected.id), 0n)

    const answer = await withinUploadDeadline(upload())
    assert.deepEqual(begins.map(({ parts }) => parts), [[], [1]])
    assert.equal(begins[1]?.id, begins[0]?.id)
    assert.deepEqual(puts, [1, 2, 2])
    assert.equal(answer.outcome, 'created')
    assert.equal(answer.page.head?.contentHash, expectedHash)
    const version = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: answer.page.head!.versionId } })
    const bound = await prisma.attachment.findUniqueOrThrow({ where: { id: version.attachmentId! } })
    assert.equal(await prisma.executorFolderSyncStagedFile.count({ where: { attachmentId: bound.id } }), 0)
    // Even an obsolete candidate must go through the reference check in FileService.
    await prisma.executorFolderSyncStagedFile.create({ data: {
      attachmentId: bound.id, ownerUserId: world.ownerId, teamId: world.team.id, dueAt: afterRejection,
    } })
    await pruneFolderSyncUploads(prisma, world.fileService, afterRetry)
    assert.deepEqual(await world.storage.get(bound.storageKey), bytes)
    assert.equal(await scopedCharge(bound.id), BigInt(bytes.length))
    assert.equal(await prisma.executorFolderSyncStagedFile.count({ where: { attachmentId: bound.id } }), 0)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
