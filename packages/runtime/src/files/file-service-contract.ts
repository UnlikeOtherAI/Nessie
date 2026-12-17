import type { Readable } from 'node:stream'
import type { StorageByteRange } from '../storage/base.js'
import type { BudgetScope } from '../budget.js'
import type { StorageQuotaDecision } from '../storage-quota.js'
import type { StorageUsageScope } from '../ledger.js'
import type { ThumbnailOps } from './attachment-thumbnails.js'
import type { FileTransferOps } from './transfer.js'
import type { PublicObjectOps } from './public-objects.js'
import type { MultipartStoreOps } from './multipart-store.js'
import type { AttachmentDownload } from './download.js'
import type { Attachment } from '@prisma/client'
import type { LedgerAttribution } from '../ledger.js'
import type { AdmissionPrismaClient } from '../admission-lock.js'

export class QuotaExceededError extends Error {
  constructor(
    message: string,
    readonly usedBytes: bigint,
    readonly limitBytes: bigint | null,
  ) {
    super(message)
    this.name = 'QuotaExceededError'
  }
}

export class ArchivedAttachmentPageError extends Error {
  constructor() {
    super('The document changed before its file could be attached.')
    this.name = 'ArchivedAttachmentPageError'
  }
}

export class ReferencedAttachmentError extends Error {
  constructor() {
    super('This file belongs to a saved document version. Upload a new version instead.')
    this.name = 'ReferencedAttachmentError'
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
  /**
   * Commit the stored attachment's owning domain rows with its bytes and ledger; a failure discards all of them.
   * `written.contentDigest` is set when `computeDigest` asked for it.
   */
  onStored?: (tx: AdmissionPrismaClient, attachment: Attachment, written: StoredFileDigest) => Promise<void>
  /** The transaction budget for quota admission and its atomic writes. Uses the Prisma default when omitted. */
  admissionTimeoutMs?: number
  /**
   * Hash the bytes as they are written (after any metadata stripping), and
   * hand the `sha256:<hex>` to `onStored` and back to the caller.
   */
  computeDigest?: boolean
  width?: number | null
  height?: number | null
  abortSignal?: AbortSignal
}

export type StoredFileDigest = { contentDigest?: string }

// `FileTransferOps` (copy, reassignScope) is declared in ./transfer.ts and is
// part of this service, not a second one: a transfer's bytes and its ledger
// events belong at the same chokepoint as every other file operation.
// `PublicObjectOps` (publishPublicObject, unpublishPublicObject) likewise lives
// in ./public-objects.ts and is part of this service.
// `MultipartStoreOps` (a file stored from numbered parts) lives in
// ./multipart-store.ts and is part of this service too.
export type FileService = ThumbnailOps & FileTransferOps & PublicObjectOps & MultipartStoreOps & {
  store(input: StoreFileInput): Promise<{ attachment: Attachment; bytesWritten: number } & StoredFileDigest>
  /** Optional inclusive byte bounds reach storage only after the attachment's tenancy check. */
  openStream(
    attachmentId: string,
    organizationId: string,
    range?: StorageByteRange,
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
  /** Object deletion failures reject; attachment keys and usage survive until the transaction commits. */
  delete(
    attachmentId: string,
    organizationId: string,
    attribution: LedgerAttribution,
    scope?: FileScope,
    options?: { onlyUnreferenced: boolean; expectedKnowledgePageId?: string },
  ): Promise<boolean>
  // Free every stored object a knowledge page owns (its file-node version
  // attachments + drawer attachments) and decrement usage. Used when a page is
  // archived/deleted so storage accounting stays correct.
  purgeKnowledgePageFiles(
    pageId: string,
    organizationId: string,
    attribution: LedgerAttribution,
    archive?: { operationId: string; before?: Date },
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
