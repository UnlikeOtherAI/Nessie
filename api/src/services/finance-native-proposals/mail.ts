import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION } from '@nessie/schemas/finance-invoice-appearance'
import { FinanceMailProposalCommandSchema, FinanceMailProposalReceiptSchema, FinanceMailProposalReviewSchema }
  from '@nessie/schemas/finance-native-legal'
import { MAILBOX_SEND_STALE_CLAIM_WINDOW_MS } from '@nessie/team-admin'
import type { FinanceNativeMailDelivery } from '../finance-native-delivery/service.js'
import { loadMailAttempt } from '../finance-native-delivery/store.js'
import { lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { refuseLegal } from '../finance-native-legal/errors.js'
import { createFinanceProposalService } from '../finance-proposals.js'

export type MailProposalPort = Pick<FinanceNativeMailDelivery, 'reviewProposal' | 'send'>
export const financeMailProposal = (kind: 'invoice' | 'credit', runtime?: () => MailProposalPort) => {
  const canonical = () => {
    if (!runtime) throw new FinanceNativeAccessError('authority_unavailable')
    return runtime()
  }
  return createFinanceProposalService({
    action: kind === 'invoice' ? APPROVAL_ACTIONS.financeNativeSendInvoice : APPROVAL_ACTIONS.financeNativeSendCredit,
    reason: 'A connected program prepared a message with the exact frozen Finance PDF.',
    command: FinanceMailProposalCommandSchema, review: FinanceMailProposalReviewSchema,
    receipt: FinanceMailProposalReceiptSchema,
    view: { resourceType: kind === 'invoice' ? 'finance_invoice' : 'finance_credit', action: 'view' },
    extraProgramScopes: ['clients_read'], staleDispatchMs: MAILBOX_SEND_STALE_CLAIM_WINDOW_MS,
    normalize: command => command, keyOf: command => command.key,
    verifyOpen: async (actor, { selection, message }) => {
      if (selection.documentKind !== kind) return refuseLegal('evidence_mismatch')
      const fresh = await canonical().reviewProposal(actor, selection)
      if (fresh.blocked || fresh.attempt || fresh.recipient !== message.recipient || fresh.number !== message.subject
        || !fresh.senders.some(row => row.id === message.senderId && row.address === message.sender))
        return refuseLegal('source_unavailable')
    },
    readReview: async (tx, scope, { selection, message, key }) => {
      const { ledgerId, documentId, artifactId } = selection
      if (selection.documentKind !== kind) return refuseLegal('evidence_mismatch')
      const [document, mailbox, pdf, attempt] = await Promise.all([
        tx.financeNativeDocument.findFirst({ where: { id: documentId, ledgerId, kind,
          operation: { ledger: scope }, legalPreparation: { isNot: null }, legalFinalization: { is: null } },
        select: { number: true, issueDate: true, evidenceHash: true } }),
        tx.mailboxConnection.findFirst({ where: { id: message.senderId, ...scope, address: message.sender,
          status: 'active', ownerUserId: null, clientsOnly: false, commsEndpoint: null, credential: { isNot: null } },
        select: { ownershipRevision: true, username: true, smtpSecurity: true, smtpHost: true, smtpPort: true } }),
        tx.financeNativeArtifactOutput.findFirst({ where: { artifactId, format: 'pdf', sha256: message.pdfSha256,
          artifact: { ledgerId, documentId, documentVersion: 1, renderVersion: FINANCE_NATIVE_RENDER_VERSION } },
        select: { attachmentId: true } }),
        loadMailAttempt(tx, scope, ledgerId, documentId),
      ])
      if (!document || !mailbox || !pdf || document.number !== message.subject
        || document.issueDate.toISOString().slice(0, 10) !== new Date().toISOString().slice(0, 10)
        || attempt && (attempt.id !== key || attempt.beganDispatch || attempt.observedAt))
        return refuseLegal('evidence_mismatch')
      return { selection, message, snapshotHash: financeNativeHash({ document: { ...document,
        issueDate: document.issueDate.toISOString() }, mailbox, pdf }) }
    },
    lockReview: (tx, _scope, { selection }) => lockFinanceNativeLedger(tx, selection.ledgerId),
    apply: (_db, actor, key, command, commit) =>
      canonical().send(actor, command.selection, command.message, { attemptId: key, commit }),
  })
}
