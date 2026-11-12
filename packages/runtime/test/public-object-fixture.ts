import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'

import { createFileService, withSignaturePublicObjectReferences } from '../src/files/index.js'
import { FilesystemStorage } from '../src/storage/filesystem.js'
import type { PutStreamOptions, Storage } from '../src/storage/base.js'

export const barrier = () => {
  let release!: () => void
  const wait = new Promise<void>((resolve) => { release = resolve })
  return { wait, release }
}

export const publicObjectFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-public-lifecycle-'))
  const disk = new FilesystemStorage(directory)
  const hooks = {
    put: async (_key: string): Promise<void> => {},
    afterPut: async (_key: string): Promise<void> => {},
    delete: async (_key: string): Promise<void> => {},
    db: (_model: string, _operation: string): void => {},
  }
  const client = prisma.$extends({ query: { $allModels: { async $allOperations({ model, operation, args, query }) {
    hooks.db(model, operation)
    return query(args)
  } } } }) as unknown as PrismaClient
  const storage: Storage = Object.assign(Object.create(disk) as Storage, {
    putStream: async (key: string, body: Readable, options: PutStreamOptions) => {
      if (key.startsWith('public/')) await hooks.put(key)
      const result = await disk.putStream(key, body, options)
      if (key.startsWith('public/')) await hooks.afterPut(key)
      return result
    },
    delete: async (key: string) => { await hooks.delete(key); await disk.delete(key) },
  })
  await prisma.organization.create({ data: { id: organizationId, name: `public-${organizationId}` } })
  t.after(async () => {
    await prisma.publicObjectPublication.deleteMany({ where: { organizationId } })
    await prisma.budget.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })
  const makeFiles = () => createFileService({ prisma: client, storage, maxUploadBytes: 1024 * 1024 })
  const files = makeFiles()
  const attribution = { organizationId, actorId: 'public-fixture', actorType: 'service' as const }
  const bytes = Buffer.from('GIF89a-lifecycle')
  const { attachment } = await files.store({ attribution, organizationId, uploaderId: null,
    filename: 'logo.gif', mime: 'image/gif', body: Readable.from(bytes) })
  const logicalKey = `public/email-signature/${organizationId}/${attachment.id}.gif`
  const publish = () => files.publishPublicObject(attachment.id, organizationId, logicalKey, attribution)
  const save = (key: string | null, fail = false) => client.$transaction((tx) =>
    withSignaturePublicObjectReferences(tx, organizationId, async () => {
      await tx.emailSignatureImage.deleteMany({ where: { organizationId } })
      if (key) await tx.emailSignatureImage.create({ data: { organizationId, attachmentId: attachment.id, publicKey: key } })
      if (fail) throw new Error('publication row rollback')
    }))
  const usage = async () => (await prisma.storageUsageEvent.aggregate({ _sum: { deltaBytes: true }, where: {
    organizationId, operation: { in: ['store.public', 'delete.public'] },
  } }))._sum.deltaBytes ?? 0n
  const expire = () => prisma.publicObjectPublication.updateMany({ where: { organizationId },
    data: { expiresAt: new Date(0), nextAttemptAt: new Date(0) } })
  const sweep = async () => { await expire(); await makeFiles().retryPublicObjectDeletions() }
  return { prisma, organizationId, disk, hooks, files, makeFiles, attribution, bytes, attachment,
    logicalKey, publish, save, usage, expire, sweep }
}
