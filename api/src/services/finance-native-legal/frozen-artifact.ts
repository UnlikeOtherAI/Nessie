import { isSmtpLegalSource, type FinanceSmtpReceiptEvidence } from './smtp-receipt.js'
import type { FileService } from '@nessie/runtime'
import type { FinanceNativeLegalArtifact } from '@nessie/schemas/finance-native-legal'
import type { FinanceNativeTransaction } from '../finance-native-core/index.js'
import { FINANCE_NATIVE_RENDER_VERSION } from '../finance-native-render/contract.js'
import { FinanceNativeArtifactStoredInputSchema } from '../finance-native-artifacts/contract.js'
import { findArtifact, findOutput } from '../finance-native-artifacts/persistence.js'
import { readFrozenArtifactBytes } from '../finance-native-artifacts/bytes.js'
import { artifactInputHash, fenceArtifactTicketSources } from '../finance-native-artifacts/source.js'
import { requireRetainedOriginal, fenceFinanceLegalOriginal } from './custody.js'
import { refuseLegal as refuse } from './errors.js'
import type { LegalFact, LegalRetention } from './state.js'

export async function requireFrozenArtifact(context: FinanceNativeTransaction, files: FileService,
  documentId: string, selected: FinanceNativeLegalArtifact) {
  const { tx, ledgerId, organizationId } = context
  const artifact = await findArtifact(tx, ledgerId, documentId, selected.id)
  if (!artifact || artifact.documentVersion !== selected.version
    || artifact.renderVersion !== FINANCE_NATIVE_RENDER_VERSION) {
    return refuse('artifact_unavailable')
  }
  const input = FinanceNativeArtifactStoredInputSchema.parse(artifact.input)
  if (artifactInputHash(input) !== artifact.inputHash || input.render.legalSource.document.id !== documentId)
    return refuse('artifact_unavailable')
  await fenceArtifactTicketSources(tx, context.actor, input)
  for (const format of ['pdf', 'html'] as const) {
    const output = await findOutput(tx, artifact.id, format)
    if (!output || output.sha256 !== selected.sha256) continue
    const rows = await tx.$queryRaw<Array<{ same: boolean }>>`SELECT true AS same FROM finance_retained_files
      WHERE attachment_id=${output.attachmentId}::uuid AND kind='artifact'
        AND holder_id=${selected.id}::uuid AND sha256=${selected.sha256} AND octet_length(bytes)=${output.byteLength}`
    if (!rows.length) return refuse('retention_unavailable')
    // The independent FileService original must still match the database backup's verified content.
    await readFrozenArtifactBytes(files, organizationId, output)
    return output
  }
  return refuse('artifact_unavailable')
}

export async function consumeRetainedLegalCustody(context: FinanceNativeTransaction, documentId: string,
  artifactAttachmentId: string, retention: LegalRetention, history: readonly LegalFact[],
    smtp?: FinanceSmtpReceiptEvidence) {
  if (!history.length) return refuse('retention_unavailable')
  for (const record of history) {
    if (isSmtpLegalSource(record.source)) {
      await (smtp ?? refuse('unsupported')).fenceSmtpReceiptEvidence(context,record.source,record.statement)
      continue
    }
    await fenceFinanceLegalOriginal(context, record.source)
    await requireRetainedOriginal(context.tx, context.actor, record.source)
  }
  await context.tx.$executeRaw`INSERT INTO finance_retained_document_custody
    (document_id,artifact_attachment_id,minimum_retain_through,legal_hold,unresolved_claims,legal_record_ids)
    VALUES(${documentId}::uuid,${artifactAttachmentId}::uuid,${retention.minimumRetainThrough}::date,
      ${retention.legalHold},${JSON.stringify(retention.unresolvedClaims)}::jsonb,
      ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(history.map(r => r.id))}::jsonb)::uuid))`
}
