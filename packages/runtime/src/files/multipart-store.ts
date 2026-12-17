import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import type { Attachment } from '@prisma/client'

import type { Storage } from '../storage/index.js'
// Type-only, so it is erased: no runtime cycle with ./index.js, which imports
// this module for the values.
import type { StoreFileInput } from './file-service-contract.js'

/**
 * A file that arrives in numbered parts — a folder-sync upload session — and is
 * stored as one attachment once every part is in.
 *
 * Part of `FileService`, declared apart only because `./index.ts` is at its
 * size limit: the parts are objects in the same store, under the uploading
 * organisation's prefix, never on an API replica's disk, so any replica can
 * take the next part or the completion. Completion streams the parts, in
 * order, through this service's own `store` — the quota gate, the `store`
 * ledger event, metadata stripping and the caller's `onStored` rows all happen
 * at the one chokepoint, exactly as for a single upload. One code path serves
 * every backend: S3/MinIO and the filesystem keep each part as its own object,
 * which also lets an empty file be one empty part (S3's native multipart
 * refuses parts under 5 MiB except the last, and an assembled object would have
 * to be copied into `store` anyway).
 *
 * Working parts are unaccounted. The caller retires the attempt keys after
 * completion or abandonment, and the stored attachment carries the charge.
 */

const UPLOAD_KEY = /^([0-9a-f-]{36})\/multipart\/([0-9a-f-]{36})$/

const partKey = (uploadKey: string, partNumber: number): string => `${uploadKey}/${partNumber}`

/** The whole upload's digest did not match what its sender declared. */
export class MultipartDigestMismatchError extends Error {
  constructor(readonly actual: string) {
    super('The assembled upload does not match its declared digest')
    this.name = 'MultipartDigestMismatchError'
  }
}

/** A part the completion needed is not in the store (freed, or never sent). */
export class MultipartPartMissingError extends Error {
  constructor(readonly partNumber: number) {
    super(`Upload part ${partNumber} is missing`)
    this.name = 'MultipartPartMissingError'
  }
}

/**
 * Passes `body` through unchanged while hashing it. Pull-based: nothing is read
 * until the returned stream is, so a source that fails before its consumer is
 * attached fails that consumer rather than the process.
 */
export const sha256PassThrough = (body: Readable): { stream: Readable; digest: () => string } => {
  const hash = createHash('sha256')
  let digest: string | null = null
  const stream = Readable.from((async function* hashed() {
    for await (const chunk of body) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
      hash.update(bytes)
      yield bytes
    }
    digest = `sha256:${hash.digest('hex')}`
  })())
  return {
    stream,
    digest: () => {
      if (digest === null) throw new Error('The stream has not been read to its end')
      return digest
    },
  }
}

export type CompleteMultipartStoreInput = Omit<StoreFileInput, 'body' | 'computeDigest'> & {
  uploadKey: string
  partCount: number
  /** When provided, each ordinal reads from its own immutable attempt prefix. */
  partUploadKeys?: readonly string[]
  /** `sha256:<hex>` of the bytes as they were sent; checked before any row is written. */
  expectedDigest: string
}

export type MultipartStoreOps = {
  /** A fresh upload key under the organisation's prefix. Stores nothing. */
  beginMultipartStore(input: { organizationId: string }): { uploadKey: string }
  /** Store one part (1-based). Sending a part again replaces it. */
  appendPart(input: { organizationId: string; uploadKey: string; partNumber: number; bytes: Buffer }): Promise<void>
  /**
   * Store parts `1..partCount`, in order, as one attachment through `store`.
   * The digest of the bytes as sent must equal `expectedDigest` before
   * `onStored` runs; otherwise nothing is kept (`MultipartDigestMismatchError`).
   * Answers the digest of the bytes as stored too, which differs when `store`
   * re-encoded an image. The caller remains responsible for the parts.
   */
  completeMultipartStore(input: CompleteMultipartStoreInput): Promise<{
    attachment: Attachment
    bytesWritten: number
    storedDigest: string
  }>
  /** Check the ordered parts before settling a write that needs no new attachment. */
  verifyMultipartDigest(input: Pick<CompleteMultipartStoreInput,
    'organizationId' | 'uploadKey' | 'partCount' | 'partUploadKeys' | 'expectedDigest'>): Promise<void>
  /** Delete a known attempt and surface failures so its cleanup can retry. */
  discardMultipartPart(input: { organizationId: string; uploadKey: string; partNumber: number }): Promise<void>
  /** Free every part of an upload. Missing parts are fine. */
  abortMultipartStore(input: { organizationId: string; uploadKey: string; partCount: number }): Promise<void>
}

type StoreWithDigest = (input: StoreFileInput) => Promise<{
  attachment: Attachment
  bytesWritten: number
  contentDigest?: string
}>

const assertUploadKey = (organizationId: string, uploadKey: string): void => {
  const match = UPLOAD_KEY.exec(uploadKey)
  if (!match || match[1] !== organizationId) throw new Error('The upload key is not this organisation\'s')
}

const assertPartNumber = (partNumber: number): void => {
  if (!Number.isInteger(partNumber) || partNumber < 1) throw new RangeError(`Part ${partNumber} is not a part number`)
}

export const createMultipartStoreOps = (deps: { storage: Storage; store: StoreWithDigest }): MultipartStoreOps => {
  const { storage, store } = deps

  const assembled = (uploadKey: string, partCount: number, partUploadKeys?: readonly string[]): Readable =>
    Readable.from((async function* parts() {
      for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
        const key = partUploadKeys ? partUploadKeys[partNumber - 1] : uploadKey
        if (!key) throw new MultipartPartMissingError(partNumber)
        const part = await storage.getStream(partKey(key, partNumber))
        if (!part) throw new MultipartPartMissingError(partNumber)
        for await (const chunk of part) yield chunk as Buffer
      }
    })())

  return {
    beginMultipartStore: ({ organizationId }) => ({ uploadKey: `${organizationId}/multipart/${randomUUID()}` }),

    appendPart: async ({ organizationId, uploadKey, partNumber, bytes }) => {
      assertUploadKey(organizationId, uploadKey)
      assertPartNumber(partNumber)
      await storage.put(partKey(uploadKey, partNumber), bytes, 'application/octet-stream')
    },

    completeMultipartStore: async (input) => {
      const { uploadKey, partCount, partUploadKeys, expectedDigest, onStored, ...storeInput } = input
      assertUploadKey(input.organizationId, uploadKey)
      assertPartNumber(partCount)
      partUploadKeys?.forEach(key => assertUploadKey(input.organizationId, key))
      const sent = sha256PassThrough(assembled(uploadKey, partCount, partUploadKeys))
      const stored = await store({
        ...storeInput,
        body: sent.stream,
        computeDigest: true,
        onStored: async (tx, attachment, written) => {
          // The bytes are fully read before the admission transaction opens,
          // so the digest of what was sent is known here.
          const actual = sent.digest()
          if (actual !== expectedDigest) throw new MultipartDigestMismatchError(actual)
          await onStored?.(tx, attachment, written)
        },
      })
      if (!stored.contentDigest) throw new Error('The store did not report the stored digest')
      return { attachment: stored.attachment, bytesWritten: stored.bytesWritten, storedDigest: stored.contentDigest }
    },

    verifyMultipartDigest: async ({ organizationId, uploadKey, partCount, partUploadKeys, expectedDigest }) => {
      assertUploadKey(organizationId, uploadKey)
      assertPartNumber(partCount)
      const digest = createHash('sha256')
      partUploadKeys?.forEach(key => assertUploadKey(organizationId, key))
      for await (const chunk of assembled(uploadKey, partCount, partUploadKeys)) digest.update(chunk)
      const actual = `sha256:${digest.digest('hex')}`
      if (actual !== expectedDigest) throw new MultipartDigestMismatchError(actual)
    },

    discardMultipartPart: async ({ organizationId, uploadKey, partNumber }) => {
      assertUploadKey(organizationId, uploadKey)
      assertPartNumber(partNumber)
      await storage.delete(partKey(uploadKey, partNumber))
    },

    abortMultipartStore: async ({ organizationId, uploadKey, partCount }) => {
      assertUploadKey(organizationId, uploadKey)
      for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
        await storage.delete(partKey(uploadKey, partNumber)).catch(() => undefined)
      }
    },
  }
}
