import { createHash } from 'node:crypto'
import type { Attachment, PrismaClient } from '@prisma/client'
import { resolveKnowledgeFileVersionSource, TaskSetSourceError, type TaskSetKnowledgeAccess } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import { COMMS_CUSTOMER_IMPORT_LIMITS, type AuthorizedActionContext, type CommsCustomerImportCreate,
  type CommsCustomerImportSourceSchema } from '@nessie/schemas'
import { z } from 'zod'
import { CustomerImportError } from './errors.js'

export type CustomerImportSourceDescriptor = z.infer<typeof CommsCustomerImportSourceSchema>
export type CustomerImportSourceDeps = {
  prisma: PrismaClient; fileService: Pick<FileService, 'openStream'>;
  /** Granted only by the scoped paired-agent entry point. */
  allowPairedAccess?: boolean;
  accessFor: (actor: AuthorizedActionContext) => Promise<TaskSetKnowledgeAccess>;
}
export type ResolvedCustomerImportSource = {
  bytes: Buffer; source: CustomerImportSourceDescriptor;
  attachmentId: string | null; attachmentFingerprint: string | null
}
const hash = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
export const importAttachmentFingerprint = (attachment: Pick<Attachment,
  'id' | 'storageKey' | 'contentDigest' | 'contentByteLength' | 'sizeBytes' | 'createdAt'>): string =>
  createHash('sha256').update(JSON.stringify({ id: attachment.id, storageKey: attachment.storageKey,
    contentDigest: attachment.contentDigest, contentByteLength: attachment.contentByteLength,
    sizeBytes: String(attachment.sizeBytes), createdAt: attachment.createdAt.toISOString() })).digest('hex')

export const authorizeCustomerImportDocument = async (deps: CustomerImportSourceDeps, actor: AuthorizedActionContext,
  source: { pageId: string; versionId: string }, teamId: string) => {
  const access = await deps.accessFor(actor)
  let resolved: Awaited<ReturnType<typeof resolveKnowledgeFileVersionSource>>
  try { resolved = await resolveKnowledgeFileVersionSource(access, source) } catch (error) {
    if (!(error instanceof TaskSetSourceError)) throw error
    throw new CustomerImportError(404, 'IMPORT_SOURCE_UNAVAILABLE', 'The exact source version is unavailable or no longer accessible.')
  }
  // Ordinary originals can be explicitly published by their current reader.
  // Retained derived content requires an audience proof: CRM has no matching
  // private-conversation/project audience contract, so those versions fail closed.
  if (resolved.disclosure.disclosureSources.length || resolved.retainedBasisScopes.some((scope) =>
    !(scope.scopeType === 'organization' && scope.scopeId === actor.tenant.organizationId)
      && !(scope.scopeType === 'team' && scope.scopeId === teamId))) {
    throw new CustomerImportError(403, 'IMPORT_DISCLOSURE_WIDENING', 'This saved version has retained private content that cannot be published to the CRM team.')
  }
  return resolved
}

/** Only the shared exact-version access boundary can authorize FileService reads. */
export const readCustomerImportDocument = async (deps: CustomerImportSourceDeps, actor: AuthorizedActionContext,
  source: { pageId: string; versionId: string }, teamId: string): Promise<ResolvedCustomerImportSource> => {
  const resolved = await authorizeCustomerImportDocument(deps, actor, source, teamId)
  const opened = await deps.fileService.openStream(resolved.attachmentId, actor.tenant.organizationId)
  if (!opened) throw new CustomerImportError(404, 'IMPORT_SOURCE_UNAVAILABLE', 'The saved source bytes are unavailable.')
  const chunks: Buffer[] = []
  let size = 0
  try {
    if (Number(opened.attachment.sizeBytes) > COMMS_CUSTOMER_IMPORT_LIMITS.bytes) {
      throw new CustomerImportError(400, 'INPUT_TOO_LARGE', 'Choose a spreadsheet no larger than 8 MiB.')
    }
    for await (const chunk of opened.stream) {
      const bytes = Buffer.from(chunk as Uint8Array); size += bytes.length
      if (size > COMMS_CUSTOMER_IMPORT_LIMITS.bytes) throw new CustomerImportError(400, 'INPUT_TOO_LARGE', 'The spreadsheet exceeds 8 MiB.')
      chunks.push(bytes)
    }
  } finally { opened.stream.destroy() }
  const bytes = Buffer.concat(chunks)
  return { bytes, attachmentId: resolved.attachmentId,
    attachmentFingerprint: importAttachmentFingerprint(opened.attachment), source: {
    kind: 'document', filename: opened.attachment.filename, hash: hash(bytes), pageId: source.pageId,
    versionId: source.versionId, savedAt: resolved.savedAt, native: resolved.native, label: null,
  } }
}

/** The bytes of a file source: an upload, or one exact saved document version. */
export const readCustomerImportSource = async (deps: CustomerImportSourceDeps, actor: AuthorizedActionContext,
  input: CommsCustomerImportCreate): Promise<ResolvedCustomerImportSource> => {
  if (input.source.kind === 'document') return readCustomerImportDocument(deps, actor, input.source, input.teamId)
  if (input.source.kind !== 'upload') throw new CustomerImportError(400, 'INVALID_SOURCE', 'This source is not a file.')
  const { contentBase64 } = input.source
  // Repeating a group of four characters can exhaust the regex stack on an
  // otherwise valid upload. Bound the padding and check the length separately.
  if (contentBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(contentBase64)) {
    throw new CustomerImportError(400, 'INVALID_SOURCE', 'The uploaded file encoding is invalid.')
  }
  const bytes = Buffer.from(contentBase64, 'base64')
  if (bytes.length > COMMS_CUSTOMER_IMPORT_LIMITS.bytes) throw new CustomerImportError(400, 'INPUT_TOO_LARGE', 'The spreadsheet exceeds 8 MiB.')
  return { bytes, attachmentId: null, attachmentFingerprint: null, source: { kind: 'upload', filename: input.source.filename,
    hash: hash(bytes), pageId: null, versionId: null, savedAt: null, native: false, label: null } }
}
