import type { FinanceNativeLegalTarget } from '@nessie/schemas/finance-native-legal'
import type { FinanceNativeCommercialFacts } from '@nessie/schemas/finance-native-rules'
import { FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import { financeNativeHash, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { canReadLegalSourceFile } from './source-access.js'
import { financeDraftFileSource } from '../finance-drafts/files.js'
import { loadLegalFacts, assertLegalTarget } from './storage.js'
import { legalResponsibility } from './state.js'
import type { FinanceNativeLegalDependencies } from './record.js'
import { refuseLegal as refuse } from './errors.js'
import { readFinanceNativeLegalDocumentState } from './read.js'

/** Preparation guard under the real issue kernel, after exact commercial/source admission.
 * Returns preparation evidence only; never customer delivery or legal issue permission.
 */
export async function requireFinanceNativeLegalPreparation(context: FinanceNativeTransaction,
  target: FinanceNativeLegalTarget, facts: FinanceNativeCommercialFacts,
  dependencies: Pick<FinanceNativeLegalDependencies, 'fenceOriginalSource'>) {
  if (context.action === 'invoice.prepare') {
    const command = FinanceNativeInvoiceCommitSchema.parse(context.command)
    if (target.kind !== 'draft' || target.draftId !== command.draftId
      || target.revision !== command.expectedDraftRevision || target.contentHash !== command.expectedDraftHash
      || financeNativeHash(command.facts) !== financeNativeHash(facts)) return refuse('evidence_mismatch')
  } else if (context.action === 'credit.prepare') {
    const command = FinanceNativeCreditCommitSchema.parse(context.command)
    if (target.kind !== 'credit_preparation' || target.originalInvoiceId !== command.originalInvoiceId
      || target.commandHash !== context.inputHash) return refuse('evidence_mismatch')
    const original = await assertLegalTarget(context, target)
    if (!original || financeNativeHash(original.issue.facts) !== financeNativeHash(facts)) return refuse('evidence_mismatch')
  } else return refuse('unsupported')
  const records = await loadLegalFacts(context.tx, context.ledgerId, target)
  const responsibility = legalResponsibility(records, target, facts.accountingResponsibilityReference)
  for (const record of records) {
    if (!dependencies.fenceOriginalSource) return refuse('source_unavailable')
    await dependencies.fenceOriginalSource(context, record.source)
    const file = await context.tx.attachment.findFirst({ where: { id: record.source.attachmentId,
      organizationId: context.organizationId } })
    const holder = file && financeDraftFileSource(file)
    if (!file || file.removedAt || holder?.kind !== record.source.source.kind || holder.id !== record.source.source.id
      || !await canReadLegalSourceFile(context.tx, context.actor, file)) return refuse('source_unavailable')
  }
  return { status: 'preparation_evidence_only' as const, responsibility,
    customerAvailability: 'not_evidenced' as const, taxRecognition: 'not_determined' as const,
    issueReadiness: 'unavailable' as const }
}
/** Compose with financeNativeLegalRenderSource; stable linked roles are not printed signature images. */
export const financeNativeLegalLifecycleRenderSource = readFinanceNativeLegalDocumentState
