import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeLegalStatementSchema, type FinanceNativeLegalSource,
  type FinanceNativeLegalStatement } from '@nessie/schemas/finance-native-legal'
import { canReadLegalSourceFile } from './source-access.js'
import { financeDraftFileSource } from '../finance-drafts/files.js'
import { financeNativeHash } from '../finance-native-core/index.js'
import { refuseLegal as refuse } from './errors.js'

const MAX_STATEMENT_BYTES = 32768
export type PreparedLegalEvidence = {
  statement: FinanceNativeLegalStatement
  bytes: Buffer
  consume(tx: Prisma.TransactionClient, actor: AuthorizedActionContext): Promise<void>
}
/** Retain the strict structured statement, not just a source UUID or claimed digest.
 * No upload, share, send or source discovery is added.
 */
export async function prepareLegalEvidence(db: PrismaClient, files: FileService,
  actor: AuthorizedActionContext, source: FinanceNativeLegalSource,
  expected: FinanceNativeLegalStatement): Promise<PreparedLegalEvidence> {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentId || actor.actionContext.toolId)
    return refuse('unsupported')
  const original = await db.attachment.findFirst({ where: { id: source.attachmentId,
    organizationId: actor.tenant.organizationId } })
  const holder = original && financeDraftFileSource(original)
  if (!original || original.removedAt || !holder || holder.kind !== source.source.kind || holder.id !== source.source.id
    || original.mime !== 'application/json' || original.sizeBytes < 2n
    || original.sizeBytes > BigInt(MAX_STATEMENT_BYTES) || !await canReadLegalSourceFile(db, actor, original))
    return refuse('source_unavailable')
  const opened = await files.openStream(original.id, actor.tenant.organizationId)
  if (!opened) return refuse('source_unavailable')
  let bytes: Buffer
  try {
    if (opened.attachment.id !== original.id || opened.attachment.organizationId !== original.organizationId
      || opened.attachment.mime !== original.mime || opened.attachment.taskId !== original.taskId
      || opened.attachment.removedAt || opened.attachment.storageKey !== original.storageKey
      || opened.attachment.sizeBytes !== original.sizeBytes)
      return refuse('source_unavailable')
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of opened.stream) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += part.length
      if (size > MAX_STATEMENT_BYTES) return refuse('source_unavailable')
      chunks.push(part)
    }
    bytes = Buffer.concat(chunks)
  } finally { opened.stream.destroy() }
  if (BigInt(bytes.length) !== original.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== source.sha256)
    return refuse('evidence_mismatch')
  let statement: FinanceNativeLegalStatement
  try { statement = FinanceNativeLegalStatementSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))) }
  catch { return refuse('evidence_mismatch') }
  if (financeNativeHash(statement) !== financeNativeHash(expected)) return refuse('evidence_mismatch')
  return { statement, bytes, consume: async (tx, current) => {
    await tx.$queryRaw`SELECT id FROM attachments WHERE id=${original.id}::uuid FOR SHARE`
    const file = await tx.attachment.findFirst({ where: { id: original.id,
      organizationId: actor.tenant.organizationId } })
    const currentHolder = file && financeDraftFileSource(file)
    if (!file || file.removedAt || file.storageKey !== original.storageKey || file.sizeBytes !== original.sizeBytes
      || file.mime !== original.mime || !currentHolder
      || currentHolder.kind !== holder.kind || currentHolder.id !== holder.id
      || !await canReadLegalSourceFile(tx, current, file)) return refuse('source_unavailable')
  } }
}
