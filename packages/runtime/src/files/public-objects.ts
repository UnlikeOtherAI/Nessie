import { createHash, randomUUID } from 'node:crypto'
import type { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'

import type { LedgerAttribution } from '../ledger.js'
import { checkStorageQuota } from '../storage-quota.js'
import type { Storage } from '../storage/index.js'
import { QuotaExceededError } from './file-service-contract.js'
import { sha256PassThrough } from './multipart-store.js'
import { createPublicObjectCleanup } from './public-object-cleanup.js'
import { lockPublicObjects, reconcileLegacyPublicAccounting, settlePublicObject } from './public-object-references.js'

export type PublicObjectOps = {
  /** The requested key is a logical name. Always use the returned generation key. */
  publishPublicObject(attachmentId: string, organizationId: string, publicKey: string,
    attribution: LedgerAttribution): Promise<{ publicKey: string; mime: string; bytesWritten: number } | null>
  /** Refuses active references; retires only known operation-owned keys. */
  unpublishPublicObject(publicKey: string, organizationId: string, attribution: LedgerAttribution): Promise<void>
  retryPublicObjectDeletions(): Promise<void>
}

export { assertPublicObjectKey, PublicObjectKeyError, PUBLIC_OBJECT_CACHE_CONTROL } from './public-object-key.js'
import { assertPublicObjectKey, PUBLIC_OBJECT_CACHE_CONTROL } from './public-object-key.js'

const PREPARATION_MS = 10 * 60_000

const fingerprint = async (source: Readable): Promise<{ size: bigint; sha256: string }> => {
  const hash = createHash('sha256')
  let size = 0n
  for await (const chunk of source) {
    const bytes = Buffer.from(chunk as Uint8Array)
    hash.update(bytes)
    size += BigInt(bytes.length)
  }
  return { size, sha256: hash.digest('hex') }
}

export const createPublicObjectOps = (deps: { prisma: PrismaClient; storage: Storage }): PublicObjectOps => {
  const { prisma, storage } = deps
  const { clean, retryPublicObjectDeletions } = createPublicObjectCleanup(prisma, storage)
  const publishPublicObject: PublicObjectOps['publishPublicObject'] = async (
    attachmentId, organizationId, logicalKey, attribution,
  ) => {
    assertPublicObjectKey(logicalKey, organizationId)
    const attachment = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment || attachment.organizationId !== organizationId) return null
    const source = await storage.getStream(attachment.storageKey)
    if (!source) return null
    // Fingerprint immutable source bytes without buffering files. Persist the
    // exact source, digest, size and operation before dispatching any public PUT.
    const { size, sha256 } = await fingerprint(source)
    if (size !== attachment.sizeBytes) throw new Error('Public object source size changed')
    // Adopted stable keys are never PUT again. Verify their bytes once so a
    // normal Save can keep them without needing space for a second copy.
    const legacy = await prisma.publicObjectPublication.findFirst({ where: {
      organizationId, attachmentId, logicalKey, state: 'active', legacy: true, sha256: null,
    } })
    const legacyStream = legacy && await storage.getStream(legacy.publicKey)
    const legacyBytes = legacyStream ? await fingerprint(legacyStream) : null
    const verifiedLegacy = legacyBytes?.sha256 === sha256 && legacyBytes.size === size ? legacy : null
    const id = randomUUID()
    const slash = logicalKey.lastIndexOf('/')
    const publicKey = logicalKey.slice(0, slash) + '/' + id + logicalKey.slice(slash)
    const intent = await prisma.$transaction(async (tx) => {
      await lockPublicObjects(tx, organizationId)
      await reconcileLegacyPublicAccounting(tx, organizationId)
      if (verifiedLegacy) await tx.publicObjectPublication.updateMany({ where: {
        id: verifiedLegacy.id, state: 'active',
      }, data: { sha256, sourceKey: attachment.storageKey, mime: attachment.mime, sizeBytes: size } })
      const existing = await tx.publicObjectPublication.findFirst({ where: {
        organizationId, attachmentId, logicalKey, sha256, state: 'active',
        sourceKey: attachment.storageKey, mime: attachment.mime, sizeBytes: size,
      } })
      if (existing && await tx.emailSignatureImage.findFirst({ where: { organizationId,
        attachmentId, publicKey: existing.publicKey } })) return { row: existing, reused: true }
      const decision = await checkStorageQuota(tx, { organizationId }, size)
      if (!decision.allowed) throw new QuotaExceededError(decision.reason, decision.usedBytes, decision.limitBytes)
      const row = await tx.publicObjectPublication.create({ data: {
        id, organizationId, attachmentId, logicalKey, publicKey, sourceKey: attachment.storageKey,
        sha256, mime: attachment.mime, sizeBytes: size, state: 'preparing',
        actorId: attribution.actorId, actorType: attribution.actorType, requestId: attribution.requestId,
        correlationId: attribution.correlationId, expiresAt: new Date(Date.now() + PREPARATION_MS),
      } })
      // Reservation is charged before PUT, so concurrent uploads see it too.
      await settlePublicObject(tx, row, size)
      return { row, reused: false }
    })
    if (intent.reused) return { publicKey: intent.row.publicKey, mime: attachment.mime, bytesWritten: Number(size) }
    try {
      const body = await storage.getStream(attachment.storageKey)
      if (!body) throw new Error('Public object source disappeared')
      const checked = sha256PassThrough(body)
      const result = await storage.putStream(publicKey, checked.stream, {
        mime: attachment.mime, cacheControl: PUBLIC_OBJECT_CACHE_CONTROL,
      }).finally(() => { body.destroy(); checked.stream.destroy() })
      if (BigInt(result.bytesWritten) !== size || checked.digest() !== `sha256:${sha256}`) {
        throw new Error('Public object source changed during copy')
      }
      const ready = await prisma.$transaction(async (tx) => {
        await lockPublicObjects(tx, organizationId)
        return tx.publicObjectPublication.updateMany({ where: { id, state: 'preparing',
          expiresAt: { gt: new Date() } }, data: { state: 'ready' } })
      })
      if (ready.count !== 1) throw new Error('Public object preparation expired')
      return { publicKey, mime: attachment.mime, bytesWritten: result.bytesWritten }
    } catch (error) {
      // This is only the fast path. The committed intent survives failed DB
      // access, failed DELETE, and process death before this catch can run.
      await clean(publicKey, organizationId, true).catch(() => undefined)
      throw error
    }
  }
  return { publishPublicObject, retryPublicObjectDeletions,
    unpublishPublicObject: async (publicKey, organizationId) => {
      assertPublicObjectKey(publicKey, organizationId)
      await clean(publicKey, organizationId, true)
    } }
}
