import { randomUUID } from 'node:crypto'
import type { Readable } from 'node:stream'

import type { Attachment, PrismaClient } from '@prisma/client'

import type { BudgetScope } from '../budget.js'
import { prepareCompanyStorageAdmission } from '../company-storage-admission.js'
import {
  currentStorageUsageBytes,
  type LedgerAttribution,
  recordStorageStored,
  type StorageUsageScope,
} from '../ledger.js'
import {
  checkStorageQuota,
  type StorageQuotaDecision,
  withStorageAdmission,
} from '../storage-quota.js'
import type { AdmissionPrismaClient } from '../admission-lock.js'
import type { Storage } from '../storage/index.js'
import {
  createThumbnailOps,
  type SetThumbnailInput,
  thumbnailColumns,
  thumbnailStorageKey,
  type ThumbnailOps,
} from './attachment-thumbnails.js'
import {
  type AttachmentDownload,
  resolveAttachmentDownload,
  SIGNED_DOWNLOAD_MIN_BYTES,
} from './download.js'
import { isStrippableImageMime, prepareImageUpload } from './strip-image-metadata.js'
import type { GeneratedThumbnail } from './thumbnail.js'
import { createFileTransferOps, type FileTransferOps } from './transfer.js'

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

export class QuotaExceededError extends Error {
  constructor(
    message: string,
    readonly usedBytes: bigint,
    readonly limitBytes: bigint | null,
    readonly quotaCode?: string,
  ) {
    super(message)
    this.name = 'QuotaExceededError'
  }
}

export class FileTooLargeError extends Error {
  constructor(
    readonly bytesWritten: number,
    readonly maxBytes: number,
  ) {
    super(`File exceeds the ${maxBytes}-byte upload limit (${bytesWritten} bytes)`)
    this.name = 'FileTooLargeError'
  }
}

// Derive a coarse attachment `kind` from the MIME type for cheap UI branching
// (inline preview vs. download) without re-parsing MIME everywhere.
export const kindFromMime = (mime: string): string => {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('text/')) return 'text'
  return 'file'
}

export type FileScope = {
  projectId?: string | null
  teamId?: string | null
  spaceId?: string | null
}

export type StoreFileInput = {
  attribution: LedgerAttribution
  organizationId: string
  uploaderId: string | null
  filename: string
  mime: string
  body: Readable
  scope?: FileScope
  messageId?: string | null
  knowledgePageId?: string | null
  // A hosted-mailbox email's MIME part. Inbound attachments hang off the email
  // rather than off the compact chat reference message, so chat visibility
  // never becomes an email attachment's authority.
  emailMessageId?: string | null
  // A Clients message's file: one a customer sent, fetched from the provider.
  // Readable by whoever may read the conversation, like a message's files.
  commsMessageId?: string | null
  // An image a local program returned in an executor command's result, named
  // by the digest and decoded size the daemon uploaded it with (the stored
  // bytes may differ once metadata is stripped).
  executorCommand?: { id: string; contentDigest: string; contentByteLength: number } | null
  // The caller's own admission rule, run in the quota's transaction and under
  // its organisation lock just before the row is written, so a cap across
  // several concurrent uploads holds exactly. Throwing refuses the upload and
  // discards its objects.
  admit?: (tx: AdmissionPrismaClient, attachmentId: string) => Promise<void>
  width?: number | null
  height?: number | null
  abortSignal?: AbortSignal
}

export type { SetThumbnailInput }

// The download decision and the header vocabulary that goes with it. Exported
// from here rather than only from ./download.js so a route reaches for the
// FileService's own module and cannot end up with a second disposition rule.
export {
  type AttachmentDownload,
  attachmentDisposition,
  SIGNED_DOWNLOAD_EXPIRY_SECONDS,
  SIGNED_DOWNLOAD_MIN_BYTES,
} from './download.js'

// `FileTransferOps` (copy, reassignScope) is declared in ./transfer.ts and is
// part of this service, not a second one: a transfer's bytes and its ledger
// events belong at the same chokepoint as every other file operation.
export type FileService = ThumbnailOps & FileTransferOps & {
  store(input: StoreFileInput): Promise<{ attachment: Attachment; bytesWritten: number }>
  openStream(
    attachmentId: string,
    organizationId: string,
  ): Promise<{ stream: Readable; attachment: Attachment } | null>
  /**
   * What a download route serves: the same tenancy check `openStream` makes,
   * and then either a stream or a signed URL depending on the object's size and
   * whether the backend can mint one (./download.ts).
   *
   * **This is the only place a signed URL is minted, and it is downstream of
   * every authorisation check.** The route decides whether the caller may read
   * the attachment; this decides how the bytes travel. The key is never taken
   * from the request — it comes off the row read here by id, which is refused
   * outright when it belongs to another organisation — so there is no input a
   * caller can shape into a URL for an object they were not already cleared
   * for.
   */
  openDownload(
    attachmentId: string,
    organizationId: string,
  ): Promise<AttachmentDownload | null>
  delete(
    attachmentId: string,
    organizationId: string,
    attribution: LedgerAttribution,
    scope?: FileScope,
  ): Promise<boolean>
  // Free every stored object a knowledge page owns (its file-node version
  // attachments + drawer attachments) and decrement usage. Used when a page is
  // archived/deleted so storage accounting stays correct.
  purgeKnowledgePageFiles(
    pageId: string,
    organizationId: string,
    attribution: LedgerAttribution,
  ): Promise<void>
  /** Retention deletion for a hosted-mailbox email's stored MIME parts. */
  purgeEmailMessageFiles(
    emailMessageId: string,
    organizationId: string,
    attribution: LedgerAttribution,
  ): Promise<void>
  checkQuota(scope: BudgetScope, addBytes: number | bigint): Promise<StorageQuotaDecision>
  currentUsage(scope: BudgetScope): Promise<{ usedBytes: bigint; limitBytes: bigint | null }>
  usageForScope(scope: StorageUsageScope): Promise<bigint>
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

  const store: FileService['store'] = async (input) => {
    const scope = budgetScope(input.organizationId, input.scope)
    // Advisory pre-check: rejects when already over the cap before we read bytes.
    const pre = await checkStorageQuota(prisma, scope, 0)
    if (!pre.allowed) {
      throw new QuotaExceededError(pre.reason, pre.usedBytes, pre.limitBytes)
    }
    const company = await prepareCompanyStorageAdmission(prisma, input.organizationId, 0n)
    if ('denied' in company) throw new QuotaExceededError(company.denied.reason,
      company.denied.usedBytes, company.denied.limitBytes, company.denied.code)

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
    if (isStrippableImageMime(input.mime) && (await shouldStripImageMetadata(input.organizationId))) {
      const prepared = await prepareImageUpload(body)
      body = prepared.body
      thumbnail = prepared.thumbnail ?? null
      if (prepared.width !== null) {
        width = prepared.width
        height = prepared.height
      }
    }

    const storageKey = `${input.organizationId}/${randomUUID()}`
    let bytesWritten: number
    try {
      const result = await storage.putStream(storageKey, body, {
        mime: input.mime,
        abortSignal: input.abortSignal,
      })
      bytesWritten = result.bytesWritten
    } catch (error) {
      await storage.delete(storageKey).catch(() => undefined)
      throw error
    }

    if (bytesWritten > maxUploadBytes) {
      await storage.delete(storageKey).catch(() => undefined)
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
        await storage.delete(thumbnailKey).catch(() => undefined)
      }
    }

    const discardObjects = async (): Promise<void> => {
      await storage.delete(storageKey).catch(() => undefined)
      if (thumbnailKey) {
        await storage.delete(thumbnailKey).catch(() => undefined)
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
          return attachment
        },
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
        admission.decision.code,
      )
    }

    return { attachment: admission.value, bytesWritten }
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

  const openStream: FileService['openStream'] = async (attachmentId, organizationId) => {
    const attachment = await readOwnAttachment(attachmentId, organizationId)
    if (!attachment) {
      return null
    }
    const stream = await storage.getStream(attachment.storageKey)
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

  const deleteFile: FileService['delete'] = async (
    attachmentId,
    organizationId,
    attribution,
    scope,
  ) => {
    const attachment = await prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment || attachment.organizationId !== organizationId) {
      return false
    }
    const usageScope = await deriveScope(attachment, scope)
    // Delete the row first so a re-delete is a clean no-op, then the objects
    // (best-effort — a missing object is harmless), then the negative deltas.
    // The thumbnail is freed here and nowhere else: every caller that deletes
    // attachment bytes goes through this function, so one place covers them all.
    await prisma.attachment.delete({ where: { id: attachment.id } })
    await storage.delete(attachment.storageKey).catch(() => undefined)
    if (attachment.thumbnailKey) {
      await storage.delete(attachment.thumbnailKey).catch(() => undefined)
    }
    await recordStorageStored(prisma, {
      attribution,
      scope: usageScope,
      deltaBytes: -attachment.sizeBytes,
      operation: 'delete',
      attachmentId: attachment.id,
    })
    if (attachment.thumbnailKey && attachment.thumbnailSizeBytes) {
      await recordStorageStored(prisma, {
        attribution,
        scope: usageScope,
        deltaBytes: -attachment.thumbnailSizeBytes,
        operation: 'delete.thumbnail',
        attachmentId: attachment.id,
      })
    }
    return true
  }

  const purgeKnowledgePageFiles: FileService['purgeKnowledgePageFiles'] = async (
    pageId,
    organizationId,
    attribution,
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
      await deleteFile(attachment.id, organizationId, attribution, scope)
    }
    const versions = await prisma.knowledgePageVersion.findMany({
      where: { pageId, attachmentId: { not: null } },
      select: { attachmentId: true },
    })
    for (const version of versions) {
      if (version.attachmentId) {
        await deleteFile(version.attachmentId, organizationId, attribution, scope)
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
    ...createFileTransferOps({ prisma, storage, store }),
    store,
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
