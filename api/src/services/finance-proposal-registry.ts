import type { PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, isFinanceProposalApprovalAction, type AuthorizedActionContext,
  type FinanceProposalApprovalAction } from '@nessie/schemas'

import { FinanceCashError } from './finance-cash/values.js'
import { cashEffectProposals } from './finance-cash-effects.js'
import { generalLedgerProposals } from './finance-general-ledger/proposals.js'
import type { FinanceNativeRequirement } from './finance-native-access.js'
import type { FinanceProposalGrantCheck } from './finance-proposals.js'
import { bankMatchProposals, bankStatementProposals } from './finance-bank-proposals.js'
import { receiptPostingProposals } from './finance-receipt-proposals.js'
import { financePayableProposalServices as payables } from './finance-payables/proposals.js'
import { schedulePostingProposals } from './finance-schedule-proposals.js'

type FinanceProposalRegistration = {
  view: FinanceNativeRequirement
  read: (db: PrismaClient, actor: AuthorizedActionContext, id: string) => Promise<unknown>
  cancel: (db: PrismaClient, actor: AuthorizedActionContext, id: string) => Promise<unknown>
  decide: (db: PrismaClient, actor: AuthorizedActionContext, id: string, decision: 'approved' | 'declined',
    intentHash: string, checkOriginalGrant: FinanceProposalGrantCheck) => Promise<unknown>
}

const services: Record<FinanceProposalApprovalAction, FinanceProposalRegistration> = {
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
  [APPROVAL_ACTIONS.financeCashStatement]: bankStatementProposals,
  [APPROVAL_ACTIONS.financeCashMatchGroup]: bankMatchProposals,
}

export async function financeProposalFor(db: PrismaClient, actor: AuthorizedActionContext, id: string) {
  const { organizationId, teamId } = actor.tenant
  const credentialId = actor.actionContext.agentCredentialId
  if (!teamId) throw new FinanceCashError('not_found')
  const row = await db.approvalRequest.findFirst({ where: { id, organizationId, teamId,
    requiredApproverUserId: actor.actor.actorId, ...(credentialId ? { agentAccessCredentialId: credentialId } : {}) },
  select: { action: true } })
  const service = row && isFinanceProposalApprovalAction(row.action) && services[row.action]
  if (!service) throw new FinanceCashError('not_found')
  return service
}
