import { lockAttachmentOwnershipInTransaction } from '@nessie/db'
import type { FileService } from '@nessie/runtime'
import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceNativeLegalSource } from '@nessie/schemas/finance-native-legal'
import type { FinanceNativeTransaction } from '../finance-native-core/index.js'
import { financeDraftFileSource } from '../finance-drafts/files.js'
import { artifactSha256 } from '../finance-native-artifacts/bytes.js'
import { canReadLegalSourceFile } from './source-access.js'
import { refuseLegal as refuse } from './errors.js'

type Reader = Pick<FinanceNativeTransaction, 'tx' | 'organizationId' | 'teamId' | 'actor'>
type Original = { attachmentId: string; source: { kind: string; id: string } }

/** Only a ticket with explicit team ownership (or a directly owned project) has this commit fence. */
async function lockTicketFile(context: Reader, source: Original) {
  const { tx, organizationId, teamId, actor } = context
  if (source.source.kind !== 'ticket' || actor.actor.actorType !== 'user'
    || actor.actionContext.agentId || actor.actionContext.toolId) return refuse('unsupported')
  await lockAttachmentOwnershipInTransaction(tx, organizationId, [source.attachmentId])
  const file = await tx.attachment.findFirst({ where: { id: source.attachmentId, organizationId } })
  if (!file || file.removedAt || file.taskId !== source.source.id || financeDraftFileSource(file)?.kind !== 'ticket')
    return refuse('source_unavailable')
  const [ticket] = await tx.$queryRaw<Array<{ projectId: string | null; teamId: string | null }>>`SELECT
    project_id AS "projectId",team_id AS "teamId" FROM tasks
    WHERE id=${file.taskId}::uuid AND organization_id=${organizationId}::uuid FOR SHARE`
  if (!ticket) return refuse('source_unavailable')
  if (ticket.projectId) {
    const projects = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM projects WHERE
      id=${ticket.projectId}::uuid AND organization_id=${organizationId}::uuid AND team_id=${teamId}::uuid
      AND deleted_at IS NULL FOR SHARE`
    if (!projects.length) return refuse('source_unavailable')
    await tx.$queryRaw`SELECT user_id FROM project_members WHERE project_id=${ticket.projectId}::uuid
      AND user_id=${actor.actor.actorId}::uuid FOR SHARE`
  } else if (ticket.teamId !== teamId) return refuse('source_unavailable')
  await tx.$queryRaw`SELECT user_id FROM organization_members WHERE organization_id=${organizationId}::uuid
    AND user_id=${actor.actor.actorId}::uuid FOR SHARE`
  if (!await plainTicketSource(tx, file.id) || !await canReadLegalSourceFile(tx, actor, file))
    return refuse('source_unavailable')
  return file
}

export async function fenceFinanceLegalOriginal(context: Reader, source: Original): Promise<void> {
  await lockTicketFile(context, source)
}

/** Other ownership tables take precedence over the ticket predicate. Never borrow their audience. */
export async function plainTicketSource(tx: Prisma.TransactionClient, id: string) {
  return !await tx.smsDocument.findFirst({ where: { attachmentId: id }, select: { id: true } })
    && !await tx.toolImageAttachment.findUnique({ where: { attachmentId: id }, select: { attachmentId: true } })
    && !await tx.dashboardDataset.findFirst({ where: { attachmentId: id }, select: { id: true } })
    && !await tx.dashboardSourceMaterial.findFirst({ where: { originalAttachmentId: id }, select: { sourceId: true } })
}

const limit = 16 * 1024 * 1024
/** Preserve uploaded bytes verbatim under their original FileService and ticket identity. */
export async function retainTicketBytes(context: Reader, files: FileService, source: Original, expected?: string) {
  const file = await lockTicketFile(context, source)
  if (file.sizeBytes > BigInt(limit)) return refuse('retention_unavailable')
  const opened = await files.openStream(file.id, context.organizationId)
  if (!opened) return refuse('source_unavailable')
  try {
    const live = opened.attachment
    if (live.id !== file.id || live.organizationId !== file.organizationId || live.taskId !== file.taskId
      || live.storageKey !== file.storageKey || live.mime !== file.mime || live.sizeBytes !== file.sizeBytes)
      return refuse('source_unavailable')
    const parts: Buffer[] = []
    let size = 0
    for await (const chunk of opened.stream) {
      const part = Buffer.from(chunk)
      size += part.length
      if (size > limit || BigInt(size) > file.sizeBytes) return refuse('retention_unavailable')
      parts.push(part)
    }
    const bytes = Buffer.concat(parts)
    const sha256 = artifactSha256(bytes)
    if (BigInt(size) !== file.sizeBytes || expected && expected !== sha256
      || file.storedSha256 && file.storedSha256 !== 'sha256:' + sha256) return refuse('evidence_mismatch')
    await retainBytes(context.tx, file.id, 'ticket', source.source.id, sha256, bytes)
    return sha256
  } finally { opened.stream.destroy() }
}
export async function retainBytes(tx: Prisma.TransactionClient, id: string, kind: 'ticket' | 'artifact',
  holderId: string, sha256: string, bytes: Buffer) {
  // FileService now holds the digest of the same stored original observed by this transaction.
  await tx.attachment.updateMany({ where: { id, storedSha256: null }, data: { storedSha256: 'sha256:' + sha256 } })
  await tx.$executeRaw`INSERT INTO finance_retained_files(attachment_id,kind,holder_id,sha256,bytes)
    VALUES (${id}::uuid,${kind},${holderId}::uuid,${sha256},${bytes}) ON CONFLICT (attachment_id) DO NOTHING`
  const rows = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT true AS ok FROM finance_retained_files
    WHERE attachment_id=${id}::uuid AND kind=${kind} AND holder_id=${holderId}::uuid AND sha256=${sha256}`
  if (!rows.length) return refuse('evidence_mismatch')
}
export async function requireRetainedOriginal(tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  source: FinanceNativeLegalSource) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT f.id FROM finance_retained_files r
    JOIN attachments f ON f.id=r.attachment_id
    WHERE f.organization_id=${actor.tenant.organizationId}::uuid AND r.attachment_id=${source.attachmentId}::uuid
      AND r.kind='ticket' AND r.holder_id=${source.source.id}::uuid AND r.sha256=${source.sha256}
      AND f.task_id=r.holder_id AND f.storage_key=r.storage_key AND f.removed_at IS NULL`
  if (!rows.length) return refuse('retention_unavailable')
}
