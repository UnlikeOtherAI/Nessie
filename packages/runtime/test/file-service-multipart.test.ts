import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  createFileService,
  MultipartDigestMismatchError,
  MultipartPartMissingError,
} from '../src/files/index.js'
import { collectStream } from '../src/storage/base.js'
import { FilesystemStorage } from '../src/storage/filesystem.js'

/**
 * `FileService`'s multipart capability against the filesystem backend and real
 * rows: parts are objects under the organisation's prefix, completion stores
 * them as one accounted attachment through `store`, a wrong whole-file digest
 * or a missing part keeps nothing, and abort frees the parts.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const digestOf = (bytes: Buffer): string => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

const seed = async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `multipart-${organizationId}` } })
  await prisma.user.create({ data: { id: userId, email: `${userId}@multipart.test`, displayName: 'Uploader' } })
  const storageDir = await mkdtemp(join(tmpdir(), 'nessie-multipart-'))
  const storage = new FilesystemStorage(storageDir)
  const files = createFileService({ prisma, storage, maxUploadBytes: 64 * 1024 * 1024 })
  const teardown = async () => {
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.delete({ where: { id: userId } })
    await prisma.$disconnect()
    await rm(storageDir, { force: true, recursive: true })
  }
  const attribution = { organizationId, userId, actorType: 'user' as const, actorId: userId }
  return { prisma, organizationId, userId, storageDir, files, teardown, attribution }
}

dbTest('parts become one accounted attachment with the digests of what was sent and stored', async () => {
  const s = await seed()
  try {
    const parts = [randomBytes(1024), randomBytes(1024), randomBytes(17)]
    const whole = Buffer.concat(parts)
    const { uploadKey } = s.files.beginMultipartStore({ organizationId: s.organizationId })
    // Out of order, and part 2 twice: a resend replaces the part.
    await s.files.appendPart({ organizationId: s.organizationId, uploadKey, partNumber: 3, bytes: parts[2]! })
    await s.files.appendPart({ organizationId: s.organizationId, uploadKey, partNumber: 2, bytes: randomBytes(5) })
    await s.files.appendPart({ organizationId: s.organizationId, uploadKey, partNumber: 1, bytes: parts[0]! })
    await s.files.appendPart({ organizationId: s.organizationId, uploadKey, partNumber: 2, bytes: parts[1]! })
    let seenInTransaction: string | undefined
    const stored = await s.files.completeMultipartStore({
      attribution: s.attribution, organizationId: s.organizationId, uploaderId: s.userId,
      filename: 'notes.bin', mime: 'application/octet-stream', uploadKey, partCount: 3,
      expectedDigest: digestOf(whole),
      onStored: async (_tx, _attachment, written) => { seenInTransaction = written.contentDigest },
    })
    assert.equal(stored.bytesWritten, whole.length)
    assert.equal(stored.storedDigest, digestOf(whole))
    assert.equal(seenInTransaction, digestOf(whole))
    const opened = await s.files.openStream(stored.attachment.id, s.organizationId)
    assert.ok(opened)
    assert.deepEqual(await collectStream(opened.stream), whole)
    const usage = await s.prisma.storageUsageEvent.aggregate({
      where: { organizationId: s.organizationId }, _sum: { deltaBytes: true },
    })
    assert.equal(usage._sum.deltaBytes, BigInt(whole.length))

    await s.files.abortMultipartStore({ organizationId: s.organizationId, uploadKey, partCount: 3 })
    const left = await readdir(join(s.storageDir, s.organizationId, 'multipart', uploadKey.split('/')[2]!))
    assert.deepEqual(left, [], 'abort frees every part')
  } finally {
    await s.teardown()
  }
})

dbTest('a wrong whole-file digest or a missing part keeps nothing', async () => {
  const s = await seed()
  try {
    const bytes = randomBytes(64)
    const { uploadKey } = s.files.beginMultipartStore({ organizationId: s.organizationId })
    await s.files.appendPart({ organizationId: s.organizationId, uploadKey, partNumber: 1, bytes })
    let ran = false
    await assert.rejects(s.files.completeMultipartStore({
      attribution: s.attribution, organizationId: s.organizationId, uploaderId: s.userId,
      filename: 'x.bin', mime: 'application/octet-stream', uploadKey, partCount: 1,
      expectedDigest: digestOf(randomBytes(64)),
      onStored: async () => { ran = true },
    }), MultipartDigestMismatchError)
    assert.equal(ran, false)
    await assert.rejects(s.files.completeMultipartStore({
      attribution: s.attribution, organizationId: s.organizationId, uploaderId: s.userId,
      filename: 'x.bin', mime: 'application/octet-stream', uploadKey, partCount: 2,
      expectedDigest: digestOf(bytes),
    }), MultipartPartMissingError)
    assert.equal(await s.prisma.attachment.count({ where: { organizationId: s.organizationId } }), 0)
    assert.equal(await s.prisma.storageUsageEvent.count({ where: { organizationId: s.organizationId } }), 0)
  } finally {
    await s.teardown()
  }
})

dbTest('an empty file is one empty part, and an upload key names its organisation', async () => {
  const s = await seed()
  try {
    const { uploadKey } = s.files.beginMultipartStore({ organizationId: s.organizationId })
    await s.files.appendPart({ organizationId: s.organizationId, uploadKey, partNumber: 1, bytes: Buffer.alloc(0) })
    const stored = await s.files.completeMultipartStore({
      attribution: s.attribution, organizationId: s.organizationId, uploaderId: s.userId,
      filename: 'empty.txt', mime: 'text/plain', uploadKey, partCount: 1, expectedDigest: digestOf(Buffer.alloc(0)),
    })
    assert.equal(stored.bytesWritten, 0)
    await assert.rejects(s.files.appendPart({
      organizationId: randomUUID(), uploadKey, partNumber: 1, bytes: Buffer.alloc(1),
    }), /not this organisation/)
  } finally {
    await s.teardown()
  }
})
