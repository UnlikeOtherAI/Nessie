import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { FOLDER_SYNC_PART_BYTES, FolderSyncPageResponseSchema, folderSyncPartCount,
  type FolderSyncUploadIntent } from '@nessie/schemas'

import { FolderSyncError } from '../src/folder-sync-errors.js'
import { beginFolderSyncUpload, completeFolderSyncUpload, putFolderSyncUploadPart } from '../src/folder-sync-uploads.js'
import type { SyncWorld } from './folder-sync-fixture.js'

// Keep the five-second deadlock check on the upload itself. Seeding and
// deleting the tenant can take several seconds on a shared Postgres worker.
export async function withinUploadDeadline<T>(operation: Promise<T>): Promise<T> {
  const deadline = Promise.withResolvers<never>()
  const timer = setTimeout(() => deadline.reject(new Error('Upload did not settle within 5 seconds')), 5000)
  try {
    return await Promise.race([operation, deadline.promise])
  } finally {
    clearTimeout(timer)
  }
}

export const digestOf = (bytes: Buffer) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

export const refused = (code: string) => (error: unknown) => {
  assert.ok(error instanceof FolderSyncError, String(error))
  assert.equal(error.code, code)
  return true
}

export const begin = (
  prisma: PrismaClient, world: SyncWorld, intent: FolderSyncUploadIntent, bytes: Buffer, sessionKey = randomUUID(),
  filename = 'report.bin', mime = 'application/octet-stream',
) =>
  beginFolderSyncUpload(prisma, world.deps, world.signed('upload_begin', {
    sessionKey, intent, filename, mime, byteLength: bytes.length,
    digest: digestOf(bytes), partCount: folderSyncPartCount(bytes.length),
  }) as never)

export const part = (
  prisma: PrismaClient, world: SyncWorld, uploadId: string, partNumber: number, bytes: Buffer, signedBytes = bytes,
) => {
  const sealed = world.envelope('upload_part', {
    uploadId, partNumber, byteLength: signedBytes.length, digest: digestOf(signedBytes),
  })
  return putFolderSyncUploadPart(prisma, world.deps, {
    uploadId, partNumber, envelopeHeader: sealed.header, signatureHeader: sealed.signature, bytes,
  })
}

export const sendAll = async (prisma: PrismaClient, world: SyncWorld, uploadId: string, bytes: Buffer) => {
  for (let partNumber = 1; partNumber <= folderSyncPartCount(bytes.length); partNumber += 1) {
    const start = (partNumber - 1) * FOLDER_SYNC_PART_BYTES
    await part(prisma, world, uploadId, partNumber, bytes.subarray(start, start + FOLDER_SYNC_PART_BYTES))
  }
}

export const complete = (prisma: PrismaClient, world: SyncWorld, uploadId: string, now?: Date) =>
  completeFolderSyncUpload(prisma, world.deps, uploadId, world.signed('upload_complete', { uploadId }) as never, now)
    .then((answer) => FolderSyncPageResponseSchema.parse(answer))

export const newPage = (world: SyncWorld, title = 'report.bin'): FolderSyncUploadIntent => ({
  kind: 'new_page', pageKey: randomUUID(), spaceId: world.spaces.project.id, parentPageId: null, title,
})
