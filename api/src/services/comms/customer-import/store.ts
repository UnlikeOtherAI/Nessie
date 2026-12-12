import { randomUUID } from 'node:crypto'
import type { CommsCrmAuthority, CommsCustomerImportBatch, Prisma, PrismaClient } from '@prisma/client'
import { CommsCustomerImportSourceSchema, TeamIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import { CustomerImportError } from './errors.js'
import { importNow, type CustomerImportDeps } from './deps.js'
import { authorizeCustomerImportDocument, importAttachmentFingerprint } from './source.js'
import { sealImportStaging, type CustomerImportStaging } from './staging.js'

export const requireImportHuman = (actor: AuthorizedActionContext, allowPairedAccess = false): void => {
  if (actor.actor.actorType !== 'user' || (actor.actionContext.agentCredentialId && !allowPairedAccess)) {
    throw new CustomerImportError(403, 'IMPORT_HUMAN_REQUIRED', 'Spreadsheet imports require the current signed-in person.')
  }
}
/**
 * The caller needs live access to the selected team's CRM. Only the scoped
 * MCP entry point may admit a paired credential as its granting person.
 */
export const requireCustomerImportAuthority = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, teamId: string, allowPairedAccess = false,
): Promise<CommsCrmAuthority> => {
  requireImportHuman(actor, allowPairedAccess)
  const authority = await loadVisibleCustomerAuthority(prisma, actor, teamId)
  if (!authority) throw new CustomerImportError(404, 'CRM_SCOPE_NOT_FOUND', 'CRM scope not found.')
  return authority
}

export const importAuditActor = (actor: AuthorizedActionContext, teamId: string): AuthorizedActionContext =>
  ({ ...actor, tenant: { ...actor.tenant, teamId: TeamIdSchema.parse(teamId) } })

export const renewCustomerImportLease = async (
  deps: CustomerImportDeps, id: string, leaseToken: string,
): Promise<void> => {
  const now = importNow(deps)
  const updated = await deps.prisma.commsCustomerImportBatch.updateMany({ where: {
    id, leaseToken, expiresAt: { gt: now }, leaseUntil: { gt: now },
  }, data: { leaseUntil: new Date(now.getTime() + 120000) } })
  if (updated.count !== 1) throw new CustomerImportError(409, 'IMPORT_LEASE_LOST', 'The import claim expired. Read progress before continuing.')
}
export const loadCustomerImport = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string) => {
  requireImportHuman(actor, deps.source.allowPairedAccess)
  const teamId = actor.tenant.teamId
  if (!teamId) throw new CustomerImportError(404, 'IMPORT_NOT_FOUND', 'Import not found.')
  const batch = await deps.prisma.commsCustomerImportBatch.findFirst({ where: {
    id, organizationId: actor.tenant.organizationId, ownerSubject: actor.actor.actorId,
    teamId,
  } })
  if (!batch) throw new CustomerImportError(404, 'IMPORT_NOT_FOUND', 'Import not found.')
  const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, batch.teamId)
  if (!authority) throw new CustomerImportError(404, 'IMPORT_NOT_FOUND', 'Import not found.')
  if (authority.id !== batch.authorityId || authority.updatedAt.getTime() !== batch.authorityUpdatedAt.getTime()) {
    throw new CustomerImportError(409, 'IMPORT_AUTHORITY_CHANGED', 'The team’s CRM authority changed. Start a new import.')
  }
  const source = CommsCustomerImportSourceSchema.parse(batch.source)
  if (source.kind === 'document') {
    const fresh = await authorizeCustomerImportDocument(deps.source, actor,
      { pageId: source.pageId!, versionId: source.versionId! }, batch.teamId)
    const attachment = await deps.prisma.attachment.findFirst({ where: {
      id: fresh.attachmentId, organizationId: actor.tenant.organizationId,
    }, select: { id: true, storageKey: true, contentDigest: true,
      contentByteLength: true, sizeBytes: true, createdAt: true } })
    if (fresh.attachmentId !== batch.sourceAttachmentId || !attachment
      || importAttachmentFingerprint(attachment) !== batch.sourceAttachmentFingerprint) {
      throw new CustomerImportError(409, 'IMPORT_SOURCE_CHANGED', 'The pinned source bytes changed. Start a new import.')
    }
  }
  return { batch, authority }
}

/** A database CAS lease serializes edits/pages across processes without holding a transaction across network calls. */
export const withCustomerImportLease = async <T>(deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string,
  operation: (input: Awaited<ReturnType<typeof loadCustomerImport>> & { leaseToken: string }) => Promise<T>,
): Promise<T> => {
  const initial = await loadCustomerImport(deps, actor, id)
  const now = importNow(deps)
  if (initial.batch.expiresAt <= now || initial.batch.state === 'expired') {
    throw new CustomerImportError(410, 'IMPORT_EXPIRED', 'The temporary import expired. Choose the source again.')
  }
  const leaseToken = randomUUID()
  const claimed = await deps.prisma.commsCustomerImportBatch.updateMany({ where: {
    id, organizationId: actor.tenant.organizationId, ownerSubject: actor.actor.actorId,
    expiresAt: { gt: now }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
  }, data: { leaseToken, leaseUntil: new Date(now.getTime() + 120000) } })
  if (claimed.count !== 1) throw new CustomerImportError(409, 'IMPORT_BUSY', 'Another import request is still running. Read progress and try again.')
  try {
    const fresh = await loadCustomerImport(deps, actor, id)
    return await operation({ ...fresh, leaseToken })
  } finally {
    await deps.prisma.commsCustomerImportBatch.updateMany({ where: { id, leaseToken },
      data: { leaseToken: null, leaseUntil: null } })
  }
}

export const saveCustomerImport = async (deps: CustomerImportDeps, batch: CommsCustomerImportBatch,
  leaseToken: string, stage: CustomerImportStaging | null,
  data: Prisma.CommsCustomerImportBatchUncheckedUpdateManyInput,
) => {
  const saved = await deps.prisma.commsCustomerImportBatch.updateMany({ where: { id: batch.id, leaseToken }, data: {
    ...data, stagingCiphertext: stage ? sealImportStaging(deps.encryption, batch.id, stage) : null,
  } })
  if (saved.count !== 1) throw new CustomerImportError(409, 'IMPORT_LEASE_LOST', 'The import request lost its claim. Read current progress.')
}

export const assertImportEditable = (batch: CommsCustomerImportBatch): void => {
  if (batch.startedAt || ['completed', 'cancelled', 'expired'].includes(batch.state)) {
    throw new CustomerImportError(409, 'IMPORT_IMMUTABLE', 'This import has started. Start a new import to change its source or mapping.')
  }
}
