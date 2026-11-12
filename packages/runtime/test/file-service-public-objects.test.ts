import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { assertPublicObjectKey, createFileService, PublicObjectKeyError } from '../src/files/index.js'
import { FilesystemStorage } from '../src/storage/filesystem.js'
import type { PutStreamOptions, Storage } from '../src/storage/base.js'

/**
 * `FileService.publishPublicObject` / `unpublishPublicObject`: a copy of an
 * attachment under the store's `public/` prefix, tenancy-checked, with the
 * attachment's type, and settled in the usage ledger so publishing twice or
 * unpublishing twice never counts a byte twice.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('a public key sits under public/ and names its organisation as a whole segment', () => {
  const org = randomUUID()
  assertPublicObjectKey(`public/email-signature/${org}/a.png`, org)
  for (const key of [`${org}/a.png`, `public/${org}`, `/public/x/${org}/a.png`, `public/x/${org}/../b.png`,
    `public/x/${org}x/a.png`, `public/x//${org}/a.png`, `public/x/${org}/.hidden`, `private/x/${org}/a.png`,
    `public/x/${randomUUID()}/a.png`]) {
    assert.throws(() => assertPublicObjectKey(key, org), PublicObjectKeyError, key)
  }
})

dbTest('publish copies the bytes and type, settles the ledger, and unpublish is idempotent', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const foreignId = randomUUID()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-public-objects-'))
  await prisma.organization.createMany({ data: [{ id: organizationId, name: `pub-${organizationId}` },
    { id: foreignId, name: `pub-${foreignId}` }] })
  t.after(async () => {
    await prisma.publicObjectPublication.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, foreignId] } } })
    await prisma.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })
  const filesystem = new FilesystemStorage(directory)
  const writes: { key: string; opts: PutStreamOptions }[] = []
  const storage: Storage = Object.assign(Object.create(filesystem) as Storage, {
    putStream: (key: string, body: Readable, opts: PutStreamOptions) => {
      writes.push({ key, opts })
      return filesystem.putStream(key, body, opts)
    },
  })
  const files = createFileService({ prisma, storage, maxUploadBytes: 1024 * 1024 })
  const attribution = { organizationId, actorId: 'test', actorType: 'service' as const, systemComponent: 'test' }
  // A GIF passes through `store` byte for byte, so the copy can be compared exactly.
  const bytes = Buffer.from('GIF89a-public-object-bytes')
  const { attachment } = await files.store({ attribution, organizationId, uploaderId: null,
    filename: 'logo.gif', mime: 'image/gif', body: Readable.from(bytes) })
  const key = `public/email-signature/${organizationId}/${attachment.id}.gif`
  const publicUsage = async () => (await prisma.storageUsageEvent.aggregate({ _sum: { deltaBytes: true },
    where: { organizationId, operation: { in: ['store.public', 'delete.public'] } } }))._sum.deltaBytes ?? 0n

  // Another organisation's attachment, and a key outside public/, are refused.
  assert.equal(await files.publishPublicObject(attachment.id, foreignId,
    `public/email-signature/${foreignId}/${attachment.id}.gif`, { ...attribution, organizationId: foreignId }), null)
  await assert.rejects(files.publishPublicObject(attachment.id, organizationId, `${organizationId}/x.gif`,
    attribution), PublicObjectKeyError)
  await assert.rejects(files.unpublishPublicObject(attachment.storageKey, organizationId, attribution),
    PublicObjectKeyError)
  assert.equal(await publicUsage(), 0n)

  const published = await files.publishPublicObject(attachment.id, organizationId, key, attribution)
  assert.ok(published)
  const actualKey = published.publicKey
  assert.notEqual(actualKey, key)
  assert.deepEqual(published, { publicKey: actualKey, mime: 'image/gif', bytesWritten: bytes.length })
  assert.deepEqual(await readFile(join(directory, actualKey)), bytes)
  assert.equal(writes.at(-1)?.key, actualKey)
  assert.equal(writes.at(-1)?.opts.mime, 'image/gif')
  assert.equal(writes.at(-1)?.opts.cacheControl, 'public, max-age=86400')
  assert.equal(await publicUsage(), BigInt(bytes.length))

  // Unreferenced preparations have distinct ownership and reserve distinct bytes.
  const second = await files.publishPublicObject(attachment.id, organizationId, key, attribution)
  assert.ok(second)
  assert.notEqual(second.publicKey, actualKey)
  assert.equal(await publicUsage(), 2n * BigInt(bytes.length))
  await files.unpublishPublicObject(second.publicKey, organizationId, attribution)

  await files.unpublishPublicObject(actualKey, organizationId, attribution)
  await assert.rejects(stat(join(directory, actualKey)), { code: 'ENOENT' })
  assert.equal(await publicUsage(), 0n)
  // A second unpublish is a no-op, and the original attachment is untouched.
  await files.unpublishPublicObject(actualKey, organizationId, attribution)
  assert.equal(await publicUsage(), 0n)
  const original = await files.openStream(attachment.id, organizationId)
  assert.ok(original)
  original.stream.destroy()
})
