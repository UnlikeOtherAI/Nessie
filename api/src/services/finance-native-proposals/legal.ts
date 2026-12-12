import { APPROVAL_ACTIONS, FinanceNativeReceiptSchema, type AuthorizedActionContext,
  type FinanceNativeReceipt, type FinanceProposalApprovalAction } from '@nessie/schemas'
import { FinanceNativeEvidenceProposalReviewSchema, FinanceNativeExistingEvidenceProposalSchema,
  FinanceNativeHumanDeclarationSchema, FinanceNativeLegalRecordCommandSchema, FinanceNativeResponsibilityRequestSchema,
  type FinanceNativeLegalRecordCommand, type FinanceNativeLegalTarget } from '@nessie/schemas/finance-native-legal'
import type { z } from 'zod'
import { financeNativeAttribution, lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { financeDraftFileSource } from '../finance-drafts/files.js'
import { refuseLegal } from '../finance-native-legal/errors.js'
import { plainTicketSource } from '../finance-native-legal/custody.js'
import { canReadLegalSourceFile } from '../finance-native-legal/source-access.js'
import { validateLegalAttempt } from '../finance-native-legal/state.js'
import { assertLegalTarget, loadLegalAttemptFacts, loadLegalFacts } from '../finance-native-legal/storage.js'
import { createFinanceProposalService, type FinanceProposalDb } from '../finance-proposals.js'
import { creditProposalView, invoiceProposalView, type DocumentProposalPort } from './documents.js'

type Kind = 'invoice' | 'credit'
type Subject = 'availability' | 'retention' | 'responsibility'
type DocumentTarget = Extract<FinanceNativeLegalTarget, { kind: 'document' }>
type Scope = { organizationId: string; teamId: string }
type ExistingEvidence = z.output<typeof FinanceNativeExistingEvidenceProposalSchema>
type Responsibility = z.output<typeof FinanceNativeResponsibilityRequestSchema>
type Review = z.output<typeof FinanceNativeEvidenceProposalReviewSchema>

const bindings = {
  invoice: {
    availability: APPROVAL_ACTIONS.financeNativeInvoiceAvailability,
    retention: APPROVAL_ACTIONS.financeNativeInvoiceRetention,
    responsibility: APPROVAL_ACTIONS.financeNativeInvoiceResponsibility,
  },
  credit: {
    availability: APPROVAL_ACTIONS.financeNativeCreditAvailability,
    retention: APPROVAL_ACTIONS.financeNativeCreditRetention,
    responsibility: APPROVAL_ACTIONS.financeNativeCreditResponsibility,
  },
} as const

async function currentDocument(tx: FinanceProposalDb, scope: Scope, ledgerId: string, target: DocumentTarget) {
  if (!await tx.financeNativeLedger.findFirst({ where: { id: ledgerId, ...scope }, select: { id: true } }))
    return refuseLegal('not_found')
  const document = await assertLegalTarget({ tx, ledgerId, ...scope }, target)
  if (!document) return refuseLegal('not_found')
  return { document, facts: await loadLegalFacts(tx, ledgerId, target) }
}

async function originalFile(tx: FinanceProposalDb, actor: AuthorizedActionContext,
  command: FinanceNativeLegalRecordCommand) {
  const evidence = command.evidence
  const file = await tx.attachment.findFirst({ where: { id: evidence.attachmentId,
    organizationId: actor.tenant.organizationId } })
  const holder = file && financeDraftFileSource(file)
  if (!file || file.removedAt || holder?.kind !== 'ticket' || holder.id !== evidence.source.id
    || !await plainTicketSource(tx, file.id) || !await canReadLegalSourceFile(tx, actor, file))
    return refuseLegal('source_unavailable')
  return { storageKey: file.storageKey, size: file.sizeBytes.toString() }
}

export function legalProposalServices(kind: Kind, runtime?: () => DocumentProposalPort) {
  const owned = () => {
    if (!runtime) throw new FinanceNativeAccessError('authority_unavailable')
    return runtime()
  }
  const base = {
    review: FinanceNativeEvidenceProposalReviewSchema, receipt: FinanceNativeReceiptSchema,
    view: kind === 'invoice' ? invoiceProposalView : creditProposalView,
    additionalViews: kind === 'credit' ? [invoiceProposalView] : [],
    extraProgramScopes: ['clients_read' as const], keyOf: (cmd: { key: string }) => cmd.key,
    normalize: <T extends { key: string }>(command: T): T => ({ ...command, key: command.key.toLowerCase() }),
    lockReview: (tx: Parameters<typeof lockFinanceNativeLedger>[0], _scope: Scope, command: { ledgerId: string }) =>
      lockFinanceNativeLedger(tx, command.ledgerId),
  }
  const fromExisting = (subject: Exclude<Subject, 'responsibility'>) => createFinanceProposalService<
    ExistingEvidence, Review, FinanceNativeReceipt>({
    ...base, action: bindings[kind][subject], command: FinanceNativeExistingEvidenceProposalSchema,
    reason: 'A connected program asked you to record the exact original Finance evidence.',
    verifyOpen: (actor, command) => owned().reviewLegalOriginal(actor, command),
    verifyRead: originalFile,
    readReview: async (tx, scope, command, actor) => {
      const { ledgerId, statement, evidence } = command
      const { target } = statement
      if (target.kind !== 'document' || target.documentKind !== kind || statement.kind !== subject)
        return refuseLegal('evidence_mismatch')
      const { document, facts } = await currentDocument(tx, scope, ledgerId, target)
      const file = await originalFile(tx, actor, command)
      if (statement.kind === 'availability') {
        const record = await loadLegalAttemptFacts(tx, ledgerId, statement.attemptId)
        validateLegalAttempt(record, statement, command.expectedAttemptRevision)
        if (statement.recipient.economicDebtorHash !== financeNativeHash(document.row.economicDebtor))
          return refuseLegal('evidence_mismatch')
      }
      if (statement.kind === 'retention' && statement.retainThrough
        && statement.retainThrough < document.evidence.minimumRetainThrough) return refuseLegal('evidence_mismatch')
      return { ledgerId, target, documentNumber: document.row.number, subject, role: null, statement, evidence,
        snapshotHash: financeNativeHash({ facts, original: evidence, file }) }
    },
    apply: (_db, actor, _key, command, approval) => owned().record(actor, command, approval),
  })
  const responsibility = createFinanceProposalService<Responsibility, Review, FinanceNativeReceipt>({
    ...base, action: bindings[kind].responsibility, command: FinanceNativeResponsibilityRequestSchema,
    reason: 'A connected program asked you to make your own Finance responsibility declaration.',
    humanConfirmation: FinanceNativeHumanDeclarationSchema,
    verifyOpen: async (actor, { ledgerId, target }) => {
      const current = await owned().readPreparation(actor, { ledgerId, documentId: target.documentId, kind })
      if (current.state.responsibilities.status === 'recorded') return refuseLegal('evidence_mismatch')
    },
    readReview: async (tx, scope, { ledgerId, target, referenceId, role }) => {
      if (target.documentKind !== kind) return refuseLegal('evidence_mismatch')
      const { document, facts } = await currentDocument(tx, scope, ledgerId, target)
      if (document.issue.issuer.issuingCountryCode !== 'CZ'
        || document.issue.facts.accountingResponsibilityReference !== referenceId)
        return refuseLegal('evidence_mismatch')
      if (facts.some(fact => fact.statement.kind === 'responsibility' && fact.statement.role === role
        && fact.statement.referenceId === referenceId)) return refuseLegal('evidence_mismatch')
      return { ledgerId, target, documentNumber: document.row.number, subject: 'responsibility' as const,
        role, statement: null, evidence: null, snapshotHash: financeNativeHash(facts) }
    },
    apply: (_db, actor, key, request, approval, declaration) => {
      const person = FinanceNativeHumanDeclarationSchema.parse(declaration)
      const command = FinanceNativeLegalRecordCommandSchema.parse({ contractVersion: 1, key, ledgerId: request.ledgerId,
        expectedAttemptRevision: 0, evidence: person.source,
        statement: { kind: 'responsibility', target: request.target, referenceId: request.referenceId, role: request.role,
          subject: financeNativeAttribution(actor).humanSubject, signature: 'authenticated_application_record',
          declaration: 'accepted', statement: person.text } })
      return owned().record(actor, command, approval)
    },
  })
  return { availability: fromExisting('availability'), retention: fromExisting('retention'), responsibility }
}

export const legalProposalRegistration = (action: FinanceProposalApprovalAction,
  runtime?: () => DocumentProposalPort) => {
  for (const kind of ['invoice', 'credit'] as const)
    for (const subject of ['availability', 'retention', 'responsibility'] as const)
      if (bindings[kind][subject] === action) return legalProposalServices(kind, runtime)[subject]
  return undefined
}
