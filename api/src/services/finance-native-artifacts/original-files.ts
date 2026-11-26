import { Prisma, type PrismaClient } from '@prisma/client'
import { lockAttachmentOwnershipInTransaction } from '@nessie/db'
import { FinanceDraftContentSchema } from '@nessie/schemas'
import { verifyFinanceNativeDocumentEvidence } from '../finance-native-core/evidence.js'
import type { FinanceNativeTransaction } from '../finance-native-core/transaction.js'
import { financeDraftFileSource, requireFinanceDraftFile } from '../finance-drafts/files.js'
import { FinanceNativeArtifactFilePinSchema, refuseArtifact } from './contract.js'

export async function readFinanceNativeArtifactSourceFiles(db: PrismaClient | Prisma.TransactionClient,
  ledgerId: string, documentId: string) {
  const rows = await db.$queryRaw<unknown[]>(Prisma.sql`SELECT attachment_id AS "attachmentId",
    source,storage_key AS "storageKey",size_bytes::text AS "sizeBytes" FROM finance_native_artifact_source_files
    WHERE ledger_id=${ledgerId}::uuid AND document_id=${documentId}::uuid ORDER BY attachment_id`)
  return rows.map(row => FinanceNativeArtifactFilePinSchema.parse(row))
}
/** Writer-only seam: after document/legal evidence, before its closing event in the existing native transaction.
 * No request-supplied source facts, issue operation, numbering, receipt or authority are created here.
 */
export async function persistFinanceNativeArtifactSources(db: PrismaClient, context: FinanceNativeTransaction,
  documentId: string): Promise<void> {
  if (context.action !== 'invoice.issue' && context.action !== 'credit.issue') return refuseArtifact('source_unavailable')
  const d = await context.tx.financeNativeDocument.findFirst({ where: { ledgerId: context.ledgerId,
    id: documentId, operationId: context.operationId }, include: { legalEvidence: true } })
  if (!d?.legalEvidence) return refuseArtifact('source_unavailable')
  const content = FinanceDraftContentSchema.parse(d.content)
  const evidence = verifyFinanceNativeDocumentEvidence({ documentId, operationId: context.operationId,
    rules: d.legalEvidence.rules, evidenceHash: d.legalEvidence.evidenceHash,
    minimumRetainThrough: d.legalEvidence.minimumRetainThrough.toISOString().slice(0, 10),
    legalHold: d.legalEvidence.legalHold, preparation: d.legalEvidence.preparation })
  const original = evidence.rules.kind === 'credit' ? evidence.rules.input.original.draft : null
  const ids = [...new Set([content, ...(original ? [original] : [])]
    .flatMap(value => value.evidence.map(file => file.attachmentId)))].sort()
  if (!ids.length) return
  // The existing file predicate takes a direct human reader. Do not invent one for a delegated run.
  if (context.actor.actor.actorType !== 'user' || context.actor.actionContext.agentId)
    return refuseArtifact('source_unavailable')
  const inherited = d.originalInvoiceId
    ? await readFinanceNativeArtifactSourceFiles(context.tx, context.ledgerId, d.originalInvoiceId) : []
  const files = []
  for (const attachmentId of ids) {
    const prior = inherited.find(file => file.attachmentId === attachmentId)
    if (original?.evidence.some(file => file.attachmentId === attachmentId) && !prior)
      return refuseArtifact('source_unavailable')
    const file = await requireFinanceDraftFile(db, context.actor, attachmentId, prior?.source)
    const source = financeDraftFileSource(file)
    if (!source || source.kind === 'ticket' && file.removedAt !== null
      || prior && (file.storageKey !== prior.storageKey || file.sizeBytes.toString() !== prior.sizeBytes))
      return refuseArtifact('source_unavailable')
    files.push({ file, pin: { attachmentId, source, storageKey: file.storageKey,
      sizeBytes: file.sizeBytes.toString() } })
  }
  await lockAttachmentOwnershipInTransaction(context.tx, context.organizationId, ids)
  for (const { file, pin } of files) {
    const locked = await context.tx.attachment.findFirst({
      where: { id: file.id, organizationId: context.organizationId } })
    if (!locked || locked.storageKey !== file.storageKey || locked.sizeBytes !== file.sizeBytes
      || JSON.stringify(financeDraftFileSource(locked)) !== JSON.stringify(pin.source))
      return refuseArtifact('source_unavailable')
    await requireFinanceDraftFile(db, context.actor, file.id, pin.source)
    await context.tx.$executeRaw`INSERT INTO finance_native_artifact_source_files
      (ledger_id,document_id,attachment_id,source,storage_key,size_bytes) VALUES
      (${context.ledgerId}::uuid,${documentId}::uuid,${file.id}::uuid,${JSON.stringify(pin.source)}::jsonb,
        ${pin.storageKey},${file.sizeBytes})`
  }
}
