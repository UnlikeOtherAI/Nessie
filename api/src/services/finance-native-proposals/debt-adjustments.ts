import { APPROVAL_ACTIONS, FinanceClientRefSchema, FinanceNativeReceiptSchema,
  type AuthorizedActionContext, type FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeDisputeRecordCommandSchema, FinanceNativeDisputeResolveCommandSchema }
  from '@nessie/schemas/finance-native-disputes'
import { FinanceAssociationProposalCommandSchema, FinanceAssociationProposalReviewSchema,
  FinanceDisputeRecordProposalReviewSchema, FinanceDisputeResolveProposalReviewSchema,
  FINANCE_ASSOCIATION_PROPOSAL_ACTIONS } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { FinanceNativeAssociationReviewQuerySchema, type FinanceNativeAssociationReview } from '../finance-native-association/index.js'
import { readFinanceNativeAssociationState } from '../finance-native-association/documents.js'
import { refuseFinanceNativeAssociation } from '../finance-native-association/errors.js'
import { refuseFinanceNativeCore } from '../finance-native-core/errors.js'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { recordFinanceNativeDispute, resolveFinanceNativeDispute, reviewDisputeRecord, reviewDisputeResolution }
  from '../finance-native-disputes/commands.js'
import { createFinanceProposalService, type FinanceProposalCommit, type FinanceProposalDb } from '../finance-proposals.js'

export type DebtDocumentKind = 'invoice' | 'credit'
export type AssociationProposalPort = {
  review: (actor: AuthorizedActionContext, kind: DebtDocumentKind,
    input: unknown) => Promise<FinanceNativeAssociationReview>
  remap: (actor: AuthorizedActionContext, input: unknown,
    approval: FinanceProposalCommit<FinanceNativeReceipt> | undefined,
    expectedKind?: DebtDocumentKind) => Promise<unknown>
}
type Scope = { organizationId: string; teamId: string }
export const debtDocumentView = (kind: DebtDocumentKind) =>
  ({ resourceType: kind === 'invoice' ? 'finance_invoice' : 'finance_credit', action: 'view' } as const)
const shared = {
  receipt: FinanceNativeReceiptSchema,
  keyOf: (command: { key: string }) => command.key,
  lockReview: (tx: Parameters<typeof lockFinanceNativeLedger>[0], _scope: Scope, command: { ledgerId: string }) =>
    lockFinanceNativeLedger(tx, command.ledgerId),
}
async function readDocument<K extends DebtDocumentKind>(db: FinanceProposalDb, scope: Scope,
  input: { ledgerId: string; key: string }, kind: K, id: string) {
  const { ledgerId, key } = input
  const ledger = await db.financeNativeLedger.findFirst({ where: { id: ledgerId, ...scope }, select: { id: true } })
  if (!ledger) return refuseFinanceNativeCore('scope_not_found')
  const row = await db.financeNativeDocument.findFirst({ where: { ledgerId, id, kind,
    legalFinalization: { isNot: null } },
  select: { number: true, issueDate: true, evidenceHash: true, economicDebtor: true } })
  if (!row) return refuseFinanceNativeCore('scope_not_found')
  const debtor = FinanceClientRefSchema.parse(row.economicDebtor)
  if (debtor.organizationId !== scope.organizationId || debtor.teamId !== scope.teamId)
    return refuseFinanceNativeCore('evidence_mismatch')
  if (await db.financeNativeOperation.findFirst({ where: { ledgerId, key }, select: { id: true } }))
    return refuseFinanceNativeCore('operation_collision')
  return { id, kind, number: row.number, issueDate: row.issueDate.toISOString().slice(0, 10),
    evidenceHash: row.evidenceHash, debtor }
}

export const recordDisputeProposals = createFinanceProposalService({
  ...shared, action: APPROVAL_ACTIONS.financeNativeRecordDispute, view: debtDocumentView('invoice'),
  command: FinanceNativeDisputeRecordCommandSchema, review: FinanceDisputeRecordProposalReviewSchema,
  reason: 'A connected program asked you to record disputed invoice amounts.',
  normalize: command => command,
  readReview: async (tx, scope, command) => {
    const { ledgerId, disputeId, effectiveDate, reason, evidence, components, expectedThroughSequence } = command
    const document = await readDocument(tx, scope, command, 'invoice', command.invoiceId)
    const { outcome } = await reviewDisputeRecord({ tx, ...scope, ledgerId }, command)
    return { action: 'dispute.record', ledgerId, document, disputeId, effectiveDate, reason, evidence, components,
      throughSequence: expectedThroughSequence, resultingDisputed: outcome.disputedGross }
  },
  apply: (db, actor, _key, command, approval) => recordFinanceNativeDispute(db, actor, command, undefined, approval),
})

export const resolveDisputeProposals = createFinanceProposalService({
  ...shared, action: APPROVAL_ACTIONS.financeNativeResolveDispute, view: debtDocumentView('invoice'),
  command: FinanceNativeDisputeResolveCommandSchema, review: FinanceDisputeResolveProposalReviewSchema,
  reason: 'A connected program asked you to resolve a recorded invoice dispute.',
  normalize: command => command,
  readReview: async (tx, scope, command) => {
    const { ledgerId, disputeId, resolutionId, effectiveDate, reason, evidence, expectedThroughSequence } = command
    const document = await readDocument(tx, scope, command, 'invoice', command.invoiceId)
    const { original, outcome } = await reviewDisputeResolution({ tx, ...scope, ledgerId }, command)
    return { action: 'dispute.resolve', ledgerId, document, disputeId, resolutionId, effectiveDate, reason, evidence,
      original, throughSequence: expectedThroughSequence, resultingDisputed: outcome.disputedGross }
  },
  apply: (db, actor, _key, command, approval) => resolveFinanceNativeDispute(db, actor, command, undefined, approval),
})

export function associationRemappingProposals(kind: DebtDocumentKind, service?: () => AssociationProposalPort) {
  const port = () => {
    if (!service) throw new FinanceNativeAccessError('authority_unavailable')
    return service()
  }
  return createFinanceProposalService({
    ...shared, action: FINANCE_ASSOCIATION_PROPOSAL_ACTIONS[kind], view: debtDocumentView(kind),
    command: FinanceAssociationProposalCommandSchema, review: FinanceAssociationProposalReviewSchema,
    extraProgramScopes: ['clients_read'],
    reason: 'A connected program asked you to change the grouping of an issued document.',
    normalize: command => command,
    verifyOpen: async (actor, { key: _key, documentKind, reviewHash, ...query }) => {
      if (documentKind !== kind) return refuseFinanceNativeAssociation('review_mismatch')
      const current = await port().review(actor, kind, query)
      if (reviewHash !== current.reviewHash) return refuseFinanceNativeAssociation('review_mismatch')
    },
    readReview: async (tx, scope, command) => {
      const { documentKind, ledgerId, documentId, target, reason } = command
      if (documentKind !== kind) return refuseFinanceNativeAssociation('review_mismatch')
      const document = await readDocument(tx, scope, command, kind, documentId)
      const { previous } = await readFinanceNativeAssociationState(tx, scope,
        FinanceNativeAssociationReviewQuerySchema.parse({
          contractVersion: command.contractVersion, ledgerId, documentId, expectedRevision: command.expectedRevision,
          target, reason,
        }))
      if (financeNativeHash(previous.client) === financeNativeHash(target))
        return refuseFinanceNativeAssociation('review_mismatch')
      return { action: 'association.remap', ledgerId, document, previous, target, reason,
        meaning: 'reviewed_linkage_only' }
    },
    apply: (_db, actor, _key, { documentKind: _kind, ...command }, approval) => port().remap(actor, command, approval),
  })
}

export const debtDisputeProposals = {
  [APPROVAL_ACTIONS.financeNativeRecordDispute]: recordDisputeProposals,
  [APPROVAL_ACTIONS.financeNativeResolveDispute]: resolveDisputeProposals,
}
