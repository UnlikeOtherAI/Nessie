import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { APPROVAL_ACTIONS, isFinanceProposalApprovalAction, type AuthorizedActionContext,
  type FinanceProposalApprovalAction } from '@nessie/schemas'

import { booksOwnershipProposals } from './finance-books/proposals.js'
import { FinanceCashError } from './finance-cash/values.js'
import { cashEffectProposals } from './finance-cash-effects.js'
import { generalLedgerProposals } from './finance-general-ledger/proposals.js'
import type { FinanceNativeRequirement } from './finance-native-access.js'
import type { FinanceProposalDecisionAdmission, FinanceProposalGrantCheck } from './finance-proposals.js'
import { bankMatchProposals, createBankStatementProposals } from './finance-bank-proposals.js'
import { receiptPostingProposals } from './finance-receipt-proposals.js'
import { financePayableProposalServices as payables } from './finance-payables/proposals.js'
import { schedulePostingProposals } from './finance-schedule-proposals.js'
import { settlementRecordingProposals, type SettlementProposalPort } from './finance-native-proposals/settlement.js'
import { issuerConfigurationProposals, seriesCreationProposals } from './finance-native-proposals/issuer.js'
import { documentProposals, type DocumentProposalPort } from './finance-native-proposals/documents.js'
import { financeMailProposal, type MailProposalPort } from './finance-native-proposals/mail.js'
import { legalProposalRegistration } from './finance-native-proposals/legal.js'

import { applicationProposals } from './finance-native-proposals/application.js'
import { associationRemappingProposals, debtDisputeProposals, type AssociationProposalPort }
  from './finance-native-proposals/debt-adjustments.js'

type FinanceProposalRegistration = {
  views: readonly FinanceNativeRequirement[]
  view: FinanceNativeRequirement
  read: (db: PrismaClient, actor: AuthorizedActionContext, id: string) => Promise<unknown>
  requireReadGrant: (db: PrismaClient, actor: AuthorizedActionContext) => Promise<void>
  verifyRead?: (db: PrismaClient, actor: AuthorizedActionContext, id: string) => Promise<void>
  cancel: (db: PrismaClient, actor: AuthorizedActionContext, id: string) => Promise<unknown>
  decide: (db: PrismaClient, actor: AuthorizedActionContext, id: string, decision: 'approved' | 'declined',
    intentHash: string, checkOriginalGrant: FinanceProposalGrantCheck, confirmation?: unknown,
    admission?: FinanceProposalDecisionAdmission) => Promise<unknown>
}

const services: Partial<Record<FinanceProposalApprovalAction, FinanceProposalRegistration>> = {
  [APPROVAL_ACTIONS.financeBooksDeclare]: booksOwnershipProposals.declare,
  [APPROVAL_ACTIONS.financeBooksRetire]: booksOwnershipProposals.retire,
  [APPROVAL_ACTIONS.financeCashPostReceipt]: receiptPostingProposals,
  [APPROVAL_ACTIONS.financeCashOpenAccount]: cashEffectProposals.account,
  [APPROVAL_ACTIONS.financeCashPostEntry]: cashEffectProposals.entry,
  [APPROVAL_ACTIONS.financeCashTransfer]: cashEffectProposals.transfer,
  [APPROVAL_ACTIONS.financeCashReverseEntry]: cashEffectProposals.reverseEntry,
  [APPROVAL_ACTIONS.financeCashVoidReceipt]: cashEffectProposals.voidReceipt,
  [APPROVAL_ACTIONS.financeGeneralLedgerSetup]: generalLedgerProposals.setup,
  [APPROVAL_ACTIONS.financeGeneralLedgerAccount]: generalLedgerProposals.account,
  [APPROVAL_ACTIONS.financeGeneralLedgerPost]: generalLedgerProposals.post,
  [APPROVAL_ACTIONS.financeGeneralLedgerReverse]: generalLedgerProposals.reverse,
  [APPROVAL_ACTIONS.financeGeneralLedgerClose]: generalLedgerProposals.close,
  [APPROVAL_ACTIONS.financePayableBill]: payables.bill,
  [APPROVAL_ACTIONS.financePayableCredit]: payables.credit,
  [APPROVAL_ACTIONS.financePayablePayment]: payables.payment,
  [APPROVAL_ACTIONS.financePayableReversal]: payables.reversal,
  [APPROVAL_ACTIONS.financePayableReverseCredit]: payables.reverseCredit,
  [APPROVAL_ACTIONS.financePayableVoidBill]: payables.voidBill,
  [APPROVAL_ACTIONS.financeCashPostScheduled]: schedulePostingProposals,
  [APPROVAL_ACTIONS.financeCashMatchGroup]: bankMatchProposals,
  [APPROVAL_ACTIONS.financeNativeConfigureIssuer]: issuerConfigurationProposals,
  [APPROVAL_ACTIONS.financeNativeCreateSeries]: seriesCreationProposals,
  ...applicationProposals,
  ...debtDisputeProposals,
}

export async function financeProposalFor(db: PrismaClient, actor: AuthorizedActionContext, id: string,
  settlement?: () => SettlementProposalPort, lifecycle?: () => DocumentProposalPort, mail?: () => MailProposalPort,
  association?: () => AssociationProposalPort, statementFiles?: FileService | null) {
  const { organizationId, teamId } = actor.tenant
  const credentialId = actor.actionContext.agentCredentialId
  if (!teamId) throw new FinanceCashError('not_found')
  const row = await db.approvalRequest.findFirst({ where: { id, organizationId, teamId,
    requiredApproverUserId: actor.actor.actorId, ...(credentialId ? { agentAccessCredentialId: credentialId } : {}) },
  select: { action: true } })
  if (row?.action === APPROVAL_ACTIONS.financeCashStatement) return createBankStatementProposals(statementFiles)
  if (row?.action === APPROVAL_ACTIONS.financeNativeRemapInvoice) return associationRemappingProposals('invoice', association)
  if (row?.action === APPROVAL_ACTIONS.financeNativeRemapCredit) return associationRemappingProposals('credit', association)
  const docs = documentProposals(lifecycle)
  const reviewed: Partial<Record<FinanceProposalApprovalAction, FinanceProposalRegistration>> = {
    [APPROVAL_ACTIONS.financeNativePrepareInvoice]: docs.invoicePrepare,
    [APPROVAL_ACTIONS.financeNativePrepareCredit]: docs.creditPrepare,
    [APPROVAL_ACTIONS.financeNativeIssueInvoice]: docs.invoiceIssue,
    [APPROVAL_ACTIONS.financeNativeIssueCredit]: docs.creditIssue,
    [APPROVAL_ACTIONS.financeNativeSendInvoice]: financeMailProposal('invoice', mail),
    [APPROVAL_ACTIONS.financeNativeSendCredit]: financeMailProposal('credit', mail),
  }
  const service = row?.action === APPROVAL_ACTIONS.financeNativeRecordSettlement
    ? settlementRecordingProposals(settlement)
    : row && isFinanceProposalApprovalAction(row.action)
      && (services[row.action] ?? reviewed[row.action] ?? legalProposalRegistration(row.action, lifecycle))
  if (!service) throw new FinanceCashError('not_found')
  return service
}
