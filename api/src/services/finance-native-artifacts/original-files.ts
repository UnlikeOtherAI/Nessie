import { Prisma, type PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { FinanceDraftContentSchema } from '@nessie/schemas'
import { storedLegalDocumentEvidence } from '../finance-native-legal/storage.js'
import { retainTicketBytes } from '../finance-native-legal/custody.js'
import type { FinanceNativeTransaction } from '../finance-native-core/transaction.js'
import { financeDraftFileSource } from '../finance-drafts/files.js'
import { FinanceNativeArtifactFilePinSchema, refuseArtifact } from './contract.js'

export async function readFinanceNativeArtifactSourceFiles(db: PrismaClient | Prisma.TransactionClient,
  ledgerId: string, documentId: string) {
  const rows = await db.$queryRaw<unknown[]>(Prisma.sql`SELECT attachment_id AS "attachmentId",
    source,storage_key AS "storageKey",size_bytes::text AS "sizeBytes" FROM finance_native_artifact_source_files
    WHERE ledger_id=${ledgerId}::uuid AND document_id=${documentId}::uuid ORDER BY attachment_id`)
  return rows.map(row => FinanceNativeArtifactFilePinSchema.parse(row))
}

export async function persistFinanceNativeArtifactSources(_db: PrismaClient, context: FinanceNativeTransaction,
  documentId: string, files?: FileService): Promise<void> {
  if (context.action !== 'invoice.prepare' && context.action !== 'credit.prepare') return refuseArtifact('source_unavailable')
  const d = await context.tx.financeNativeDocument.findFirst({
    where: {
      ledgerId: context.ledgerId,
      id: documentId, operationId: context.operationId
    }, include: { legalEvidence: true }
  })
  if (!d?.legalEvidence) return refuseArtifact('source_unavailable')
  const content = FinanceDraftContentSchema.parse(d.content)
  const evidence = storedLegalDocumentEvidence(d.legalEvidence)
  const original = evidence.rules.kind === 'credit' ? evidence.rules.input.original.draft : null
  const ids = [...new Set([content, ...(original ? [original] : [])]
    .flatMap(value => value.evidence.map(file => file.attachmentId)))].sort()
  for (const attachmentId of ids) {
    const file = await context.tx.attachment.findFirst({
      where: { id: attachmentId, organizationId: context.organizationId } })
    const source = file && financeDraftFileSource(file)
    if (!file || !files || source?.kind !== 'ticket') return refuseArtifact('source_unavailable')
    await retainTicketBytes(context, files, { attachmentId, source })
    await context.tx.$executeRaw`INSERT INTO finance_native_artifact_source_files
      (ledger_id,document_id,attachment_id,source,storage_key,size_bytes) VALUES
      (${context.ledgerId}::uuid,${documentId}::uuid,${attachmentId}::uuid,${JSON.stringify(source)}::jsonb,
        ${file.storageKey},${file.sizeBytes})`
  }
}
