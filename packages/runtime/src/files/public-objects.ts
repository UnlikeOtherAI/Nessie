import type { PrismaClient } from '@prisma/client'

import { acquireAdmissionLock, type AdmissionPrismaClient } from '../admission-lock.js'
import type { LedgerAttribution } from '../ledger.js'
import { checkStorageQuota } from '../storage-quota.js'
import { recordStorageStored } from '../storage-usage-ledger.js'
import type { Storage } from '../storage/index.js'
import { QuotaExceededError } from './file-service-contract.js'

/**
 * Public copies of attachments: an object under the bucket's `public/` prefix
 * that the store serves anonymously when the deployment opened that prefix
 * (`storage.publicAssetUrl`, `mc anonymous set download …/public`). Declared
 * apart from `./index.ts` only because that file is at its size limit; it is
 * part of the same service and the same chokepoint.
 *
 * A public copy is a second object, so it is stored bytes like any other: a
 * `store.public` event when it is written and a `delete.public` event when it
 * is removed, at organisation scope (a public object belongs to no project or
 * space), each naming the key in its metadata. Both writers settle the key's
 * net to exactly the bytes now stored there, so re-publishing or unpublishing
 * twice never counts a byte twice.
 */
export type PublicObjectOps = {
  /**
   * Copy one attachment's bytes, with its type, to `publicKey`, overwriting
   * whatever was there. The same tenancy check as `openStream`: null when the
   * attachment is not this organisation's or its bytes are gone. Quota-gated;
   * a refused copy is removed again and `QuotaExceededError` thrown.
   */
  publishPublicObject(
    attachmentId: string,
    organizationId: string,
    publicKey: string,
    attribution: LedgerAttribution,
  ): Promise<{ publicKey: string; mime: string; bytesWritten: number } | null>
  /** Remove a public object. Idempotent: a key that holds nothing is a no-op. */
  unpublishPublicObject(
    publicKey: string,
    organizationId: string,
    attribution: LedgerAttribution,
  ): Promise<void>
}

export class PublicObjectKeyError extends Error {
  constructor(readonly publicKey: string) {
    super(`A public object key must sit under public/ and name its organisation: ${publicKey}`)
    this.name = 'PublicObjectKeyError'
  }
}

/** Long-lived on purpose: a key names immutable attachment bytes, and an unpublished one is gone anyway. */
export const PUBLIC_OBJECT_CACHE_CONTROL = 'public, max-age=86400'

const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/

/**
 * `public/<…>/<organizationId>/<…>`: the prefix the store opens, no empty,
 * dot-led or traversing segment, and the organisation as one whole segment so
 * one organisation can never publish over — or unpublish — another's object.
 */
export const assertPublicObjectKey = (publicKey: string, organizationId: string): void => {
  const segments = publicKey.split('/')
  if (segments[0] !== 'public' || segments.length < 3
    || !segments.slice(1).every((segment) => SEGMENT.test(segment))
    || !segments.slice(1, -1).includes(organizationId)) {
    throw new PublicObjectKeyError(publicKey)
  }
}

const PUBLIC_OPERATIONS = ['store.public', 'delete.public']

const netBytesAt = async (
  tx: AdmissionPrismaClient, organizationId: string, publicKey: string,
): Promise<bigint> => {
  const sum = await tx.storageUsageEvent.aggregate({
    _sum: { deltaBytes: true },
    where: { organizationId, operation: { in: PUBLIC_OPERATIONS },
      metadata: { path: ['publicKey'], equals: publicKey } },
  })
  return sum._sum.deltaBytes ?? 0n
}

export const createPublicObjectOps = (deps: {
  prisma: PrismaClient
  storage: Storage
}): PublicObjectOps => {
  const { prisma, storage } = deps

  const publishPublicObject: PublicObjectOps['publishPublicObject'] = async (
    attachmentId, organizationId, publicKey, attribution,
  ) => {
    assertPublicObjectKey(publicKey, organizationId)
    const attachment = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment || attachment.organizationId !== organizationId) return null
    const source = await storage.getStream(attachment.storageKey)
    if (!source) return null
    // Object I/O first, outside the admission transaction, exactly as `store`
    // does; the ledger then settles the key to the bytes written.
    const { bytesWritten } = await storage.putStream(publicKey, source,
      { mime: attachment.mime, cacheControl: PUBLIC_OBJECT_CACHE_CONTROL })
    const settled = await prisma.$transaction(async (tx) => {
      await acquireAdmissionLock(tx, `storage:organization:${organizationId}`)
      const delta = BigInt(bytesWritten) - await netBytesAt(tx, organizationId, publicKey)
      if (delta === 0n) return { admitted: true as const, delta }
      const decision = await checkStorageQuota(tx, { organizationId }, delta > 0n ? delta : 0n)
      if (!decision.allowed) return { admitted: false as const, decision, delta }
      await recordStorageStored(tx, {
        attribution,
        scope: { organizationId },
        deltaBytes: delta,
        operation: delta > 0n ? 'store.public' : 'delete.public',
        attachmentId: attachment.id,
        metadata: { publicKey },
      })
      return { admitted: true as const, delta }
    })
    if (!settled.admitted) {
      await storage.delete(publicKey).catch(() => undefined)
      throw new QuotaExceededError(settled.decision.reason, settled.decision.usedBytes,
        settled.decision.limitBytes)
    }
    return { publicKey, mime: attachment.mime, bytesWritten }
  }

  const unpublishPublicObject: PublicObjectOps['unpublishPublicObject'] = async (
    publicKey, organizationId, attribution,
  ) => {
    assertPublicObjectKey(publicKey, organizationId)
    await storage.delete(publicKey)
    await prisma.$transaction(async (tx) => {
      await acquireAdmissionLock(tx, `storage:organization:${organizationId}`)
      const net = await netBytesAt(tx, organizationId, publicKey)
      if (net === 0n) return
      await recordStorageStored(tx, {
        attribution,
        scope: { organizationId },
        deltaBytes: -net,
        operation: 'delete.public',
        metadata: { publicKey },
      })
    })
  }

  return { publishPublicObject, unpublishPublicObject }
}
