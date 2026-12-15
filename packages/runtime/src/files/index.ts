import { captureNodeFault } from '@nessie/error-reporting/node'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { lockAttachmentOwnershipInTransaction } from '@nessie/db'

import type { Attachment, PrismaClient } from '@prisma/client'

import type { BudgetScope } from '../budget.js'
import {
  currentStorageUsageBytes,
  recordStorageStored,
  type StorageUsageScope,
} from '../ledger.js'
import {
  checkStorageQuota,
  withStorageAdmission,
} from '../storage-quota.js'
import { ArchivedAttachmentPageError, FileTooLargeError, QuotaExceededError, ReferencedAttachmentError, kindFromMime,
  type FileScope, type FileService, type StoreFileInput } from './file-service-contract.js'
export { ArchivedAttachmentPageError, FileTooLargeError, QuotaExceededError, ReferencedAttachmentError, kindFromMime,
  type FileScope, type StoreFileInput, type FileService } from './file-service-contract.js'
import type { Storage } from '../storage/index.js'
import {
  createThumbnailOps,
  thumbnailColumns,
  thumbnailStorageKey,
} from './attachment-thumbnails.js'
import {
  resolveAttachmentDownload,
  SIGNED_DOWNLOAD_MIN_BYTES,
} from './download.js'
import { isStrippableImageMime, prepareImageUpload } from './strip-image-metadata.js'
import type { GeneratedThumbnail } from './thumbnail.js'
import { releasePageAttachment } from './page-file-purge.js'
import { createFileTransferOps } from './transfer.js'
import { createPublicObjectOps } from './public-objects.js'
import { createMultipartStoreOps, sha256PassThrough } from './multipart-store.js'
export { MultipartDigestMismatchError, MultipartPartMissingError, type MultipartStoreOps } from './multipart-store.js'
export { assertPublicObjectKey, PUBLIC_OBJECT_CACHE_CONTROL, PublicObjectKeyError } from './public-objects.js'

/**
 * The single chokepoint for blob file work. Everything that stores, streams,
 * or deletes a file goes through here so storage I/O, the Attachment table, and
 * the stored-bytes usage ledger stay in lockstep. Never call `storage.*` or
 * `prisma.attachment` for file bytes from anywhere else — usage accounting is
 * part of the file operation, not optional.
 *
 * Knowledge-base ROW creation (a KnowledgePage of kind=file plus its version)
 * stays in the knowledge provider; this service only owns the bytes those rows
 * point at. KB-aware scope is derived from the linked page so per-space/team
 * usage nets to zero on delete.
 *
 * Privacy: JPEG/PNG/WebP uploads have their EXIF/GPS metadata stripped here
 * (EXIF orientation applied to the pixels first, ICC profiles preserved), so
 * stored bytes never leak location/device data into multi-member teams.
 * Orgs can opt out via `Organization.stripImageMetadata`; accounting always
 * records the post-strip byte size. See ./strip-image-metadata.ts.
 *
 * Thumbnails: an attachment may own a second object, `<storageKey>.thumb.webp`,
 * so a feed can preview a file without transferring the original. It is a
 * derived artifact of the same file, which is exactly why it belongs here — the
 * quota gate covers it, it gets its own signed usage events, and `delete` frees
 * both objects. Every caller that deletes attachment bytes already routes
 * through this service, so nothing can leak a thumbnail by forgetting about it.
 */

export type { SetThumbnailInput } from './attachment-thumbnails.js'

// The download decision and the header vocabulary that goes with it. Exported
// from here rather than only from ./download.js so a route reaches for the
// FileService's own module and cannot end up with a second disposition rule.
export {
  type AttachmentDownload,
  attachmentDisposition,
  SIGNED_DOWNLOAD_EXPIRY_SECONDS,
  SIGNED_DOWNLOAD_MIN_BYTES,
} from './download.js'

const reportObjectCleanupFailure = (error: unknown): void => {
  captureNodeFault(error, { component: 'runtime', phase: 'files', faultCode: 'object_cleanup_failed' })
}

export const createFileService = (deps: {
  prisma: PrismaClient
  storage: Storage
  maxUploadBytes: number
  /**
   * `storage.signedDownloadMinBytes`. Optional so a test or a small wiring site
   * need not thread it through: the default is the same 8 MiB the config
   * carries, and it can only matter at all on a backend that can sign.
   */
  signedDownloadMinBytes?: number
}): FileService => {
  const { prisma, storage, maxUploadBytes } = deps
  const signedDownloadMinBytes = deps.signedDownloadMinBytes ?? SIGNED_DOWNLOAD_MIN_BYTES

  const budgetScope = (organizationId: string, scope?: FileScope): BudgetScope => ({
    organizationId,
    projectId: scope?.projectId ?? null,
    teamId: scope?.teamId ?? null,
  })

  // Org-level opt-out for EXIF/GPS stripping; defaults to stripping when the
  // org row is missing so privacy is the fail-safe posture.
  const shouldStripImageMetadata = async (organizationId: string): Promise<boolean> => {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { stripImageMetadata: true },
    })
    return org?.stripImageMetadata ?? true
  }

  // For delete accounting we must mirror the scope the store event used so the
  // per-space/team SUM nets to zero. If the attachment is a KB page attachment,
  // derive the scope from its page; otherwise fall back to org-only.
  const deriveScope = async (
    attachment: Attachment,
    override?: FileScope,
  ): Promise<StorageUsageScope> => {
    if (override) {
      return {
        organizationId: attachment.organizationId,
        projectId: override.projectId ?? null,
        teamId: override.teamId ?? null,
        spaceId: override.spaceId ?? null,
        uploaderId: attachment.uploaderId,
      }
    }
    // An email attachment nets against the mailbox's backing channel, which is
    // the same scope `storeEmailAttachmentScope` hands the store call. Any
    // delete path — the retention purge, an operator deleting a message —
    // therefore lands on the same bucket without having to remember to pass it.
    if (attachment.emailMessageId) {
      const email = await prisma.emailMessage.findUnique({
        where: { id: attachment.emailMessageId },
        select: { mailbox: { select: { channel: { select: { projectId: true, teamId: true } } } } },
      })
      const channel = email?.mailbox?.channel
      if (channel) {
        return {
          organizationId: attachment.organizationId,
          projectId: channel.projectId,
          spaceId: null,
          teamId: channel.teamId,
          uploaderId: attachment.uploaderId,
        }
      }
    }
    if (attachment.knowledgePageId) {
      const page = await prisma.knowledgePage.findUnique({
        where: { id: attachment.knowledgePageId },
        select: { projectId: true, teamId: true, spaceId: true },
      })
      if (page) {
        return {
          organizationId: attachment.organizationId,
          projectId: page.projectId,
          teamId: page.teamId,
          spaceId: page.spaceId,
          uploaderId: attachment.uploaderId,
        }
      }
    }
    return { organizationId: attachment.organizationId, uploaderId: attachment.uploaderId }
  }

  const storeFile = async (
    input: StoreFileInput, preserveStoredBytes = false,
  ): ReturnType<FileService['store']> => {
    const scope = budgetScope(input.organizationId, input.scope)
    // Advisory pre-check: rejects when already over the cap before we read bytes.
    const pre = await checkStorageQuota(prisma, scope, 0)
    if (!pre.allowed) {
      throw new QuotaExceededError(pre.reason, pre.usedBytes, pre.limitBytes)
    }

    // Privacy: strip EXIF/GPS metadata from JPEG/PNG/WebP uploads (applying
    // EXIF orientation first) unless the org opted out. Accounting below
    // records the post-strip byte size. Oversized or undecodable images pass
    // through unchanged — see strip-image-metadata.ts.
    let body = input.body
    let width = input.width ?? null
    let height = input.height ?? null
    // Preview derived from the same buffered bytes the strip step already
    // holds — no second decode, no queued job for the common chat photo.
    let thumbnail: GeneratedThumbnail | null = null
    if (isStrippableImageMime(input.mime)
      && (preserveStoredBytes || await shouldStripImageMetadata(input.organizationId))) {
      const prepared = await prepareImageUpload(body, preserveStoredBytes ? 'stored-copy' : 'upload')
      body = prepared.body
      thumbnail = prepared.thumbnail ?? null
      if (prepared.width !== null) {
        width = prepared.width
        height = prepared.height
      }
    }

    const storageKey = `${input.organizationId}/${randomUUID()}`
    const hashed = input.computeDigest ? sha256PassThrough(body) : null
    let bytesWritten: number
    try {
      const result = await storage.putStream(storageKey, hashed?.stream ?? body, {
        mime: input.mime,
        abortSignal: input.abortSignal,
      })
      bytesWritten = result.bytesWritten
    } catch (error) {
      await storage.delete(storageKey).catch(reportObjectCleanupFailure)
      throw error
    }

    if (bytesWritten > maxUploadBytes) {
      await storage.delete(storageKey).catch(reportObjectCleanupFailure)
      throw new FileTooLargeError(bytesWritten, maxUploadBytes)
    }

    // Write the preview before the quota transaction, for the same reason the
    // original bytes go first: object I/O has no business inside a database
    // transaction, and the transaction below is what serialises uploaders. A
    // failed preview write is not fatal — the upload succeeds without one — and
    // a preview whose upload is then refused is deleted with the original.
    const thumbnailKey = thumbnail ? thumbnailStorageKey(storageKey) : null
    let storedThumbnail: GeneratedThumbnail | null = null
    if (thumbnail && thumbnailKey) {
      try {
        await storage.put(thumbnailKey, thumbnail.data, thumbnail.mime)
        storedThumbnail = thumbnail
      } catch {
        await storage.delete(thumbnailKey).catch(reportObjectCleanupFailure)
      }
    }

    const discardObjects = async (): Promise<void> => {
      await storage.delete(storageKey).catch(reportObjectCleanupFailure)
      if (thumbnailKey) {
        await storage.delete(thumbnailKey).catch(reportObjectCleanupFailure)
      }
    }

    const usageScope = {
      organizationId: input.organizationId,
      projectId: input.scope?.projectId ?? null,
      teamId: input.scope?.teamId ?? null,
      spaceId: input.scope?.spaceId ?? null,
      uploaderId: input.uploaderId,
    }

    // Authoritative quota check now that the exact size is known, and the usage
    // events that make this upload visible to the next one — one transaction,
    // under the organisation's admission lock. Two uploads that each fit alone
    // but not together can no longer both pass: the second reads the first's
    // committed events. The thumbnail counts against the same quota, because it
    // is stored bytes like any other.
    const thumbnailBytes = storedThumbnail?.data.byteLength ?? 0
    let admission: Awaited<ReturnType<typeof withStorageAdmission<Attachment>>>
    try {
      admission = await withStorageAdmission(
        prisma,
        scope,
        bytesWritten + thumbnailBytes,
        async (tx) => {
          if (input.knowledgePageId) {
            const rows = await tx.$queryRaw<{ space_id: string }[]>`
              SELECT space_id FROM knowledge_pages
              WHERE id = ${input.knowledgePageId}::uuid AND organization_id = ${input.organizationId}::uuid
                AND status <> 'archived' AND deleted_at IS NULL FOR SHARE`
            if (!rows[0] || (input.scope?.spaceId && rows[0].space_id !== input.scope.spaceId)) {
              throw new ArchivedAttachmentPageError()
            }
          }
          const attachmentId = randomUUID()
          await input.admit?.(tx, attachmentId)
          const attachment = await tx.attachment.create({
            data: {
              id: attachmentId,
              organizationId: input.organizationId,
              uploaderId: input.uploaderId,
              messageId: input.messageId ?? null,
              knowledgePageId: input.knowledgePageId ?? null,
              emailMessageId: input.emailMessageId ?? null,
              commsMessageId: input.commsMessageId ?? null,
              executorCommandId: input.executorCommand?.id ?? null,
              contentDigest: input.executorCommand?.contentDigest ?? null,
              contentByteLength: input.executorCommand?.contentByteLength ?? null,
              kind: kindFromMime(input.mime),
              mime: input.mime,
              filename: input.filename,
              sizeBytes: BigInt(bytesWritten),
              storageKey,
              width,
              height,
              ...(storedThumbnail && thumbnailKey
                ? thumbnailColumns(thumbnailKey, storedThumbnail)
                : {}),
            },
          })
          await recordStorageStored(tx, {
            attribution: input.attribution,
            scope: usageScope,
            deltaBytes: BigInt(bytesWritten),
            operation: 'store',
            attachmentId: attachment.id,
          })
          if (storedThumbnail) {
            // A separate signed event, not a larger `store`: usage sums every
            // row, so the preview's bytes stay individually auditable and its
            // later `-bytes` counterpart nets it to zero.
            await recordStorageStored(tx, {
              attribution: input.attribution,
              scope: usageScope,
              deltaBytes: BigInt(storedThumbnail.data.byteLength),
              operation: 'store.thumbnail',
              attachmentId: attachment.id,
            })
          }
          await input.onStored?.(tx, attachment, hashed ? { contentDigest: hashed.digest() } : {})
          return attachment
        },
        input.admissionTimeoutMs,
      )
    } catch (error) {
      await discardObjects()
      throw error
    }

    if (!admission.admitted) {
      await discardObjects()
      throw new QuotaExceededError(
        admission.decision.reason,
        admission.decision.usedBytes,
        admission.decision.limitBytes,
      )
    }

    return { attachment: admission.value, bytesWritten, ...(hashed ? { contentDigest: hashed.digest() } : {}) }
  }

  // The tenancy gate both download entry points share: an attachment id that
  // resolves to another organisation's row is indistinguishable here from one
  // that resolves to nothing.
  const readOwnAttachment = async (
    attachmentId: string,
    organizationId: string,
  ): Promise<Attachment | null> => {
    const attachment = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    return attachment && attachment.organizationId === organizationId ? attachment : null
  }

  const openStream: FileService['openStream'] = async (attachmentId, organizationId, range) => {
    const attachment = await readOwnAttachment(attachmentId, organizationId)
    if (!attachment) {
      return null
    }
    if (range && (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
      || range.start < 0 || range.end < range.start)) throw new RangeError('Invalid attachment byte range')
    if (range && BigInt(range.start) >= attachment.sizeBytes) {
      return { stream: Readable.from([]), attachment }
    }
    const stream = await storage.getStream(attachment.storageKey,
      range ? { start: range.start, end: Math.min(range.end, Number(attachment.sizeBytes) - 1) } : undefined)
    if (!stream) {
      return null
    }
    return { stream, attachment }
  }

  const openDownload: FileService['openDownload'] = async (attachmentId, organizationId) => {
    const attachment = await readOwnAttachment(attachmentId, organizationId)
    if (!attachment) {
      return null
    }
    return resolveAttachmentDownload(storage, attachment, {
      minBytes: signedDownloadMinBytes,
    })
  }

  const deleteFile = async (
    attachmentId: string, organizationId: string, attribution: Parameters<FileService['delete']>[2],
    scope?: FileScope, options?: { onlyUnreferenced?: boolean; archivedPageId?: string;
      archive?: { operationId: string; before?: Date } },
  ) => {
    const attachment = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment || attachment.organizationId !== organizationId) {
      return false
    }
    // Keep removal and accounting uncommitted until both objects are gone.
    // A storage failure or interrupted transaction retains the keys for retry.
    return prisma.$transaction(async tx => {
      if (options?.archivedPageId) {
        if (options.archive && !(await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM knowledge_pages WHERE id = ${options.archivedPageId}::uuid
            AND organization_id = ${organizationId}::uuid AND status = 'archived'
            AND archive_operation_id = ${options.archive.operationId}::uuid
            AND (${options.archive.before ?? null}::timestamp IS NULL
              OR archived_at < ${options.archive.before ?? null}::timestamp)
            FOR SHARE`).length) return false
        if (!await releasePageAttachment(tx, organizationId, options.archivedPageId, attachmentId)) return false
      }
      if (options?.onlyUnreferenced) {
        const [locked] = await lockAttachmentOwnershipInTransaction(tx, organizationId, [attachmentId])
        if (!locked) return false
        if (await tx.knowledgePageVersion.count({ where: { attachmentId } }) > 0) {
          throw new ReferencedAttachmentError()
        }
      }
      const removed = await tx.attachment.delete({ where: { id: attachment.id } })
      const usageScope = await deriveScope(removed, scope)
      try {
        await storage.delete(removed.storageKey)
        if (removed.thumbnailKey) await storage.delete(removed.thumbnailKey)
      } catch (error) {
        reportObjectCleanupFailure(error)
        throw error
      }
      await recordStorageStored(tx, {
        attribution,
        scope: usageScope,
        deltaBytes: -removed.sizeBytes,
        operation: 'delete',
        attachmentId: removed.id,
      })
      if (removed.thumbnailKey && removed.thumbnailSizeBytes) {
        await recordStorageStored(tx, {
          attribution,
          scope: usageScope,
          deltaBytes: -removed.thumbnailSizeBytes,
          operation: 'delete.thumbnail',
          attachmentId: removed.id,
        })
      }
      return true
    }, { timeout: 30_000 })
  }

  const purgeKnowledgePageFiles: FileService['purgeKnowledgePageFiles'] = async (
    pageId,
    organizationId,
    attribution,
    archive,
  ) => {
    const page = await prisma.knowledgePage.findUnique({
      where: { id: pageId },
      select: { projectId: true, teamId: true, spaceId: true },
    })
    const scope: FileScope | undefined = page
      ? { projectId: page.projectId, teamId: page.teamId, spaceId: page.spaceId }
      : undefined
    const pageAttachments = await prisma.attachment.findMany({
      where: { knowledgePageId: pageId, organizationId },
      select: { id: true },
    })
    for (const attachment of pageAttachments) {
      await deleteFile(attachment.id, organizationId, attribution, scope, { archivedPageId: pageId, archive })
    }
    const versions = await prisma.knowledgePageVersion.findMany({
      where: { pageId, attachmentId: { not: null } },
      select: { attachmentId: true },
    })
    for (const version of versions) {
      if (version.attachmentId) {
        await deleteFile(version.attachmentId, organizationId, attribution, scope, { archivedPageId: pageId, archive })
      }
    }
  }

  const purgeEmailMessageFiles: FileService['purgeEmailMessageFiles'] = async (
    emailMessageId,
    organizationId,
    attribution,
  ) => {
    // Scope is left to `deriveScope`'s email arm so a purge and the original
    // store land on the same bucket even if a mailbox later moves team.
    const attachments = await prisma.attachment.findMany({
      where: { emailMessageId, organizationId },
      select: { id: true },
    })
    for (const attachment of attachments) {
      await deleteFile(attachment.id, organizationId, attribution)
    }
  }

  return {
    // Preview lifecycle (serve + attach-after-the-fact) lives in
    // ./attachment-thumbnails.ts, constructed with this service's own
    // prisma/storage/scope so it stays inside the chokepoint.
    ...createThumbnailOps({ prisma, storage, deriveScope: (row) => deriveScope(row) }),
    // copy + reassignScope, in ./transfer.ts only because this file is at its
    // size limit. `copy` is handed this service's own `store` rather than
    // rebuilding one: the quota gate, the `store` ledger event and the
    // thumbnail are all inside it, and a second way to reach them is precisely
    // what the chokepoint exists to prevent.
    ...createFileTransferOps({ prisma, storage, store: (input) => storeFile(input, true) }),
    // Public copies under the store's `public/` prefix, in ./public-objects.ts.
    ...createPublicObjectOps({ prisma, storage }),
    // Numbered parts stored as one file, in ./multipart-store.ts, through this
    // service's own `store` for the same reason `copy` is.
    ...createMultipartStoreOps({ storage, store: (input) => storeFile(input) }),
    store: (input) => storeFile(input),
    openDownload,
    openStream,
    delete: deleteFile,
    purgeEmailMessageFiles,
    purgeKnowledgePageFiles,
    checkQuota: (scope, addBytes) => checkStorageQuota(prisma, scope, addBytes),
    currentUsage: async (scope) => {
      const decision = await checkStorageQuota(prisma, scope, 0)
      return { usedBytes: decision.usedBytes, limitBytes: decision.limitBytes }
    },
    usageForScope: (scope) => currentStorageUsageBytes(prisma, scope),
  }
}
