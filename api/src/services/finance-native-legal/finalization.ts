import { isSmtpLegalSource } from './smtp-receipt.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, FinanceNativeMutationResult, FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeLegalFinalizeSchema, type FinanceNativeLegalTarget } from '@nessie/schemas/finance-native-legal'
import { executeFinanceNativeMutation, financeNativeHash, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { canReadLegalSourceFile } from './source-access.js'
import { financeDraftFileSource } from '../finance-drafts/files.js'
import { FINANCE_NATIVE_RULES_V2_VERSION, getFinanceInvoicingJurisdiction } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { FinanceNativeIssuerCommercialProfileSchema } from '@nessie/schemas/finance-native-operations'
import { isStandalonePdfIssuePermitted } from '../finance-native-rules/eu-uk-helpers.js'
import { loadOriginalInvoiceHistory, loadLegalFacts } from './storage.js'
import { legalResponsibility, legalRetention, requireLegalAvailabilityForFinalization, type LegalFact, type LegalRetention } from './state.js'
import { requireFinanceNativePreparedDocument, type FinanceNativePreparedCommand } from './preparation.js'
import type { FinanceNativeLegalDependencies } from './record.js'
import { refuseLegal as refuse } from './errors.js'

/** Actual source/capacity/custody owners implement these under the same kernel locks.
 * No network refresh, caller flags, synthetic source or boolean readiness substitute is accepted.
 */
export type FinanceNativeLegalFinalizationDependencies = FinanceNativeLegalDependencies & {
  recheckPreparedSources(context: FinanceNativeTransaction, command: FinanceNativePreparedCommand): Promise<void>
  recheckFinancialFinalization(context: FinanceNativeTransaction, documentId: string): Promise<void>
  consumeRetainedLegalCustody(context: FinanceNativeTransaction, documentId: string,
    retention: LegalRetention, evidence: readonly LegalFact[]): Promise<void>
}
/** Append legal issue to the SAME prepared document/obligation/number. This sends nothing.
 * The kernel must parse invoice.issue/credit.issue with the strict full-original finalize schemas.
 */
export async function finalizeFinanceNativeLegalDocument(db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, dependencies: FinanceNativeLegalFinalizationDependencies,
  runtime?: FinanceNativeRuntime,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>,
): Promise<FinanceNativeMutationResult> {
  const command = FinanceNativeLegalFinalizeSchema.parse(input)
  const action = command.documentKind === 'invoice' ? 'invoice.issue' : 'credit.issue'
  return executeFinanceNativeMutation(db, actor, command, { action, schema: FinanceNativeLegalFinalizeSchema,
    prepare: async (context, current) => {
      const target = current.preparation.target
      if (target.documentKind !== current.documentKind) return refuse('evidence_mismatch')
      const original = await requireFinanceNativePreparedDocument(context, target)
      if (current.preparation.operationId !== original.preparation.operationId
        || current.preparation.inputHash !== original.preparation.inputHash
        || financeNativeHash(current.preparedCommand) !== financeNativeHash(original.preparedCommand))
        return refuse('evidence_mismatch')
      if (await context.tx.financeNativeLegalFinalization.findFirst({ where: {
        ledgerId: context.ledgerId, documentId: target.documentId } })) return refuse('already_finalized')
      // Defense-in-depth: refuse finalizing standalone PDFs where 2026+ mandatory e-invoicing clearance applies.
      const rulesEvidence = original.evidence.rules.kind === 'invoice'
        ? original.evidence.rules.result.evidence
        : original.evidence.rules.result.evidence
      if (rulesEvidence.rulesVersion === FINANCE_NATIVE_RULES_V2_VERSION) {
        const spec = getFinanceInvoicingJurisdiction(rulesEvidence.country)
        const facts = original.issue.facts
        const issuerVersion = await context.tx.financeNativeIssuerVersion.findFirst({
          where: { ledgerId: context.ledgerId, issuerId: original.row.issuerId, version: original.row.issuerVersion },
          select: { commercialProfile: true },
        })
        const parsedProfile = issuerVersion?.commercialProfile
          ? FinanceNativeIssuerCommercialProfileSchema.safeParse(issuerVersion.commercialProfile)
          : null
        const effectiveProfile = parsedProfile?.success ? parsedProfile.data : null
        const isDomestic = facts.debtorEstablishedCountryCode === rulesEvidence.country
          && facts.placeOfSupplyCountryCode === rulesEvidence.country
        if (spec && !isStandalonePdfIssuePermitted(spec, {
          isDomestic,
          isVatRegistered: facts.vatStatus === 'registered' || facts.vatStatus === 'identified_person',
          isVatGroup: facts.regime === 'vat_group' || effectiveProfile?.regime === 'vat_group',
          issueDate: original.row.issueDate.toISOString().slice(0, 10),
          enterpriseSizeTier: effectiveProfile?.enterpriseSizeTier ?? facts.enterpriseSizeTier,
        })) {
          return refuse('unsupported')
        }
      }
      if (!dependencies.recheckPreparedSources || !dependencies.recheckFinancialFinalization
        || !dependencies.consumeRetainedLegalCustody) return refuse('retention_unavailable')
      await dependencies.recheckPreparedSources(context, original.preparedCommand)
      await dependencies.recheckFinancialFinalization(context, target.documentId)
      const facts = await loadLegalFacts(context.tx, context.ledgerId, target)
      const prepared = original.preparedCommand
      const preparationTarget: FinanceNativeLegalTarget = 'draftId' in prepared
        ? { kind: 'draft', draftId: prepared.draftId, revision: prepared.expectedDraftRevision,
          contentHash: prepared.expectedDraftHash }
        : { kind: 'credit_preparation', originalInvoiceId: prepared.originalInvoiceId,
          commandHash: original.preparation.inputHash }
      const linked = await loadLegalFacts(context.tx, context.ledgerId, preparationTarget)
      const all = [...facts, ...linked]
      const through = all.reduce((max, r) => BigInt(r.sequence) > max ? BigInt(r.sequence) : max, 0n).toString()
      if (through !== current.expectedLegalSequence) return refuse('stale_legal_evidence')
      const { issueOccurredAt } = requireLegalAvailabilityForFinalization(facts,
        current.availabilityRecordIds, current.artifact, financeNativeHash(original.row.economicDebtor),
        original.row.issueDate.toISOString().slice(0, 10))
      const reference = original.issue.facts.accountingResponsibilityReference
      let roles = legalResponsibility(facts, target, reference)
      if (roles.status !== 'recorded') roles = legalResponsibility(linked, preparationTarget, reference)
      const roleIds = original.issue.issuer.issuingCountryCode === 'CZ'
        ? [roles.transactionRecordId, roles.accountingRecordId] : []
      if (roleIds.some(id => id === null) || financeNativeHash([...current.responsibilityRecordIds].sort())
        !== financeNativeHash(roleIds.filter((id): id is string => id !== null).sort())) return refuse('responsibility_missing')
      // Every failed/unknown/planned observation and signature remains part of retained legal history.
      const retained = all
      for (const fact of retained) {
        if (isSmtpLegalSource(fact.source)) {
          await (dependencies.smtp ?? refuse('unsupported')).fenceSmtpReceiptEvidence(context, fact.source, fact.statement)
          continue
        }
        if (!dependencies.fenceOriginalSource) return refuse('source_unavailable')
        await dependencies.fenceOriginalSource(context, fact.source)
        const file = await context.tx.attachment.findFirst({ where: { id: fact.source.attachmentId,
          organizationId: context.organizationId } })
        const holder = file && financeDraftFileSource(file)
        if (!file || file.removedAt || !holder
          || holder.kind !== fact.source.source.kind || holder.id !== fact.source.source.id
          || !await canReadLegalSourceFile(context.tx, context.actor, file)) return refuse('source_unavailable')
      }
      if (!dependencies.requireFrozenArtifact) return refuse('artifact_unavailable')
      await dependencies.requireFrozenArtifact(context, target.documentId, current.artifact)
      const parent = original.row.originalInvoiceId
        ? await loadOriginalInvoiceHistory(context.tx, context.ledgerId, original.row.originalInvoiceId) : null
      const inherited = parent?.facts ?? []
      const floor = [original.evidence.minimumRetainThrough, parent?.evidence.minimumRetainThrough ?? ''].sort()[1]!
      const retention = legalRetention(floor, original.evidence.legalHold || Boolean(parent?.evidence.legalHold),
        [...inherited, ...all])
      await dependencies.consumeRetainedLegalCustody(context, target.documentId, retention, [...inherited, ...retained])
      return { resultId: target.documentId, apply: async () => {
        await context.tx.financeNativeLegalFinalization.create({ data: { documentId: target.documentId,
          ledgerId: context.ledgerId, preparationOperationId: original.preparation.operationId,
          operationId: context.operationId, artifact: current.artifact as Prisma.InputJsonValue,
          selection: { availabilityRecordIds: current.availabilityRecordIds,
            responsibilityRecordIds: current.responsibilityRecordIds,
            expectedLegalSequence: current.expectedLegalSequence },
          issueOccurredAt: new Date(issueOccurredAt) } })
      } }
    } }, runtime, approval)
}
