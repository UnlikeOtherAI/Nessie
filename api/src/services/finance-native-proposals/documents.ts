import { APPROVAL_ACTIONS, FinanceNativeReceiptSchema, type FinanceNativeMutationResult,
  type FinanceNativeReceipt, type AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION } from '@nessie/schemas/finance-invoice-appearance'
import { FinanceNativeCreditFinalizeSchema, FinanceNativeCreditPrepareSchema, FinanceNativeDocumentProposalReviewSchema,
  FinanceNativeInvoiceFinalizeSchema, FinanceNativeInvoicePrepareSchema, type FinanceNativeLegalFinalize,
  type FinanceNativeLegalRecordCommand }
  from '@nessie/schemas/finance-native-legal'
import { z } from 'zod'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { financeNativeHash, financeNativeInputCommitment } from '../finance-native-core/commitment.js'
import { refuseFinanceNativeCore as refuse } from '../finance-native-core/errors.js'
import { lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { prepareFinanceNativeCredit } from '../finance-native-credit/preparation.js'
import { lockFinanceDraftTeam } from '../finance-drafts/receipts.js'
import { readFinanceNativeIssueSnapshot } from '../finance-native-issue/snapshot.js'
import { loadLegalFacts } from '../finance-native-legal/storage.js'
import type { financeDocumentLifecycleFor } from '../finance-native-legal/lifecycle.js'
import { requireLegalAvailabilityForFinalization } from '../finance-native-legal/state.js'
import { createFinanceProposalService, type FinanceProposalCommit, type FinanceProposalDb } from '../finance-proposals.js'

type Invoice = z.output<typeof FinanceNativeInvoicePrepareSchema>
type Credit = z.output<typeof FinanceNativeCreditPrepareSchema>
type InvoiceFinalize = z.output<typeof FinanceNativeInvoiceFinalizeSchema>
type CreditFinalize = z.output<typeof FinanceNativeCreditFinalizeSchema>
type Write<C> = (actor: AuthorizedActionContext, command: C,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>) => Promise<FinanceNativeMutationResult>
export type DocumentProposalPort = {
  reviewInvoice(actor: AuthorizedActionContext, command: Invoice): Promise<unknown>
  reviewCredit(actor: AuthorizedActionContext, query: { ledgerId: string; originalInvoiceId: string }): Promise<unknown>
  readPreparation: ReturnType<typeof financeDocumentLifecycleFor>['readPreparation']
  prepareInvoice: Write<Invoice>
  prepareCredit: Write<Credit>
  finalize: Write<FinanceNativeLegalFinalize>
  record: Write<FinanceNativeLegalRecordCommand>
  reviewLegalOriginal(actor: AuthorizedActionContext, command: FinanceNativeLegalRecordCommand): Promise<void>
}
export const invoiceProposalView = { resourceType: 'finance_invoice', action: 'view' } as const
export const creditProposalView = { resourceType: 'finance_credit', action: 'view' } as const
export const draftProposalView = { resourceType: 'finance_draft', action: 'view' } as const

type Scope = { organizationId: string; teamId: string }
type Review = z.output<typeof FinanceNativeDocumentProposalReviewSchema>

async function requireLedger(tx: FinanceProposalDb, scope: Scope, id: string) {
  const ledger = await tx.financeNativeLedger.findFirst({ where: { ...scope, id }, select: { id: true } })
  if (!ledger) return refuse('scope_not_found')
  return ledger.id
}
async function readFinalization(tx: FinanceProposalDb, scope: Scope,
  command: FinanceNativeLegalFinalize): Promise<Review> {
  const { preparation, preparedCommand, documentKind: kind, ledgerId, expectedLegalSequence, artifact } = command
  await requireLedger(tx, scope, ledgerId)
  const row = await tx.financeNativeDocument.findFirst({ where: { ledgerId, id: preparation.target.documentId,
    kind, evidenceHash: preparation.target.evidenceHash },
  include: { legalPreparation: true, legalFinalization: true } })
  const saved = row?.legalPreparation
  if (!row || !saved || row.legalFinalization || saved.operationId !== preparation.operationId
    || saved.inputHash !== preparation.inputHash
    || financeNativeHash(saved.command) !== financeNativeHash(preparedCommand)) return refuse('evidence_mismatch')
  const source = 'draftId' in preparedCommand ? { kind: 'draft' as const, draftId: preparedCommand.draftId,
    revision: preparedCommand.expectedDraftRevision, contentHash: preparedCommand.expectedDraftHash }
    : { kind: 'credit_preparation' as const, originalInvoiceId: preparedCommand.originalInvoiceId,
      commandHash: preparation.inputHash }
  const [facts, linked, frozen] = await Promise.all([
    loadLegalFacts(tx, ledgerId, preparation.target), loadLegalFacts(tx, ledgerId, source),
    tx.financeNativeArtifactOutput.findFirst({ where: { artifactId: artifact.id, sha256: artifact.sha256,
      artifact: { ledgerId, documentId: row.id, documentVersion: artifact.version,
        renderVersion: FINANCE_NATIVE_RENDER_VERSION } },
    select: { attachmentId: true } }),
  ])
  const through = [...facts, ...linked]
    .reduce((max, fact) => BigInt(fact.sequence) > max ? BigInt(fact.sequence) : max, 0n)
  if (through.toString() !== expectedLegalSequence || !frozen) return refuse('evidence_mismatch')
  const issueDate = row.issueDate.toISOString().slice(0, 10)
  requireLegalAvailabilityForFinalization(facts, command.availabilityRecordIds, artifact,
    financeNativeHash(row.economicDebtor), issueDate)
  return FinanceNativeDocumentProposalReviewSchema.parse({ ledgerId, subjectId: row.id, kind, issueDate,
    documentNumber: row.number,
    calculation: row.calculation, reason: row.reason, artifact,
    snapshotHash: financeNativeHash({ preparation, facts, linked, frozen }) })
}

export function documentProposals(runtime?: () => DocumentProposalPort) {
  const canonical = () => {
    if (!runtime) throw new FinanceNativeAccessError('authority_unavailable')
    return runtime()
  }
  const common = {
    review: FinanceNativeDocumentProposalReviewSchema, receipt: FinanceNativeReceiptSchema,
    extraProgramScopes: ['clients_read' as const],
    normalize: <T extends { key: string }>(command: T): T => ({ ...command, key: command.key.toLowerCase() }),
    keyOf: (command: { key: string }) => command.key,
    lockReview: (tx: Parameters<typeof lockFinanceNativeLedger>[0], _scope: Scope, command: { ledgerId: string }) =>
      lockFinanceNativeLedger(tx, command.ledgerId),
  }
  const verifyFinalization = async (actor: AuthorizedActionContext, command: FinanceNativeLegalFinalize) => {
    await canonical().readPreparation(actor, { ledgerId: command.ledgerId,
      documentId: command.preparation.target.documentId, kind: command.documentKind })
  }
  return {
    invoicePrepare: createFinanceProposalService<Invoice, Review, FinanceNativeReceipt>({
      ...common, action: APPROVAL_ACTIONS.financeNativePrepareInvoice, command: FinanceNativeInvoicePrepareSchema,
      reason: 'A connected program prepared an invoice for numbering.', view: invoiceProposalView,
      additionalViews: [draftProposalView],
      verifyOpen: async (actor, command) => { await canonical().reviewInvoice(actor, command) },
      lockReview: async (tx, scope, command) => {
        await lockFinanceDraftTeam(tx, scope.organizationId, scope.teamId)
        await lockFinanceNativeLedger(tx, command.ledgerId)
      },
      readReview: async (tx, scope, command) => {
        const snapshot = await readFinanceNativeIssueSnapshot(tx, scope, command)
        const { content, preview } = snapshot.saved
        return FinanceNativeDocumentProposalReviewSchema.parse({ ledgerId: command.ledgerId,
          kind: 'invoice', subjectId: command.draftId, calculation: preview,
          issueDate: content.issueDate?.value, documentNumber: snapshot.series.prefix + snapshot.series.nextNumber,
          reason: null, artifact: null, snapshotHash: financeNativeHash(snapshot) })
      },
      apply: (_db, actor, _key, command, approval) => canonical().prepareInvoice(actor, command, approval),
    }),
    creditPrepare: createFinanceProposalService<Credit, Review, FinanceNativeReceipt>({
      ...common, action: APPROVAL_ACTIONS.financeNativePrepareCredit, command: FinanceNativeCreditPrepareSchema,
      reason: 'A connected program prepared a credit note for numbering.', view: creditProposalView,
      additionalViews: [invoiceProposalView],
      verifyOpen: async (actor, command) => { await canonical().reviewCredit(actor, { ledgerId: command.ledgerId,
        originalInvoiceId: command.originalInvoiceId }) },
      readReview: async (tx, scope, command, actor) => {
        const ledgerId = await requireLedger(tx, scope, command.ledgerId)
        const action = 'credit.prepare' as const
        // Compute the canonical correction preview without invoking its retained-effect closure.
        const result = await prepareFinanceNativeCredit({ tx, ...scope, ledgerId, actor, command, action,
          operationId: command.key, inputHash: financeNativeInputCommitment(action, command) }, command)
        const series = await tx.financeNativeSeries.findFirstOrThrow({ where: { ledgerId, id: command.seriesId },
          select: { nextNumber: true, prefix: true } })
        const configuration = await tx.financeNativeIssuerVersion.findFirstOrThrow({ where: { ledgerId,
          issuerId: command.issuer.issuerId, version: command.issuer.configurationVersion },
        select: { configurationHash: true, commercialProfile: true } })
        return FinanceNativeDocumentProposalReviewSchema.parse({ ledgerId, kind: 'credit',
          subjectId: command.originalInvoiceId,
          calculation: result.calculation, issueDate: command.issueDate, reason: command.reason, artifact: null,
          documentNumber: series.prefix + series.nextNumber.toString(),
          snapshotHash: financeNativeHash({ original: result.original.evidence.evidenceHash, configuration }) })
      },
      apply: (_db, actor, _key, command, approval) => canonical().prepareCredit(actor, command, approval),
    }),
    invoiceIssue: createFinanceProposalService<InvoiceFinalize, Review, FinanceNativeReceipt>({
      ...common, action: APPROVAL_ACTIONS.financeNativeIssueInvoice, command: FinanceNativeInvoiceFinalizeSchema,
      reason: 'A connected program asked you to finalize a numbered invoice.', view: invoiceProposalView,
      additionalViews: [draftProposalView], verifyOpen: verifyFinalization,
      readReview: readFinalization,
      lockReview: async (tx, scope, command) => {
        await lockFinanceDraftTeam(tx, scope.organizationId, scope.teamId)
        await lockFinanceNativeLedger(tx, command.ledgerId)
      },
      apply: (_db, actor, _key, command, approval) => canonical().finalize(actor, command, approval),
    }),
    creditIssue: createFinanceProposalService<CreditFinalize, Review, FinanceNativeReceipt>({
      ...common, action: APPROVAL_ACTIONS.financeNativeIssueCredit, command: FinanceNativeCreditFinalizeSchema,
      reason: 'A connected program asked you to finalize a numbered credit note.', view: creditProposalView,
      additionalViews: [invoiceProposalView], verifyOpen: verifyFinalization,
      readReview: readFinalization,
      apply: (_db, actor, _key, command, approval) => canonical().finalize(actor, command, approval),
    }),
  }
}
