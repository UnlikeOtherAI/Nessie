import type { PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, isFinanceProposalApprovalAction, type AuthorizedActionContext,
  type FinanceProposalApprovalAction } from '@nessie/schemas'

import { FinanceCashError } from './finance-cash/values.js'
import type { FinanceNativeRequirement } from './finance-native-access.js'
import type { FinanceProposalGrantCheck } from './finance-proposals.js'
import { receiptPostingProposals } from './finance-receipt-proposals.js'
import { settlementRecordingProposals, type SettlementProposalPort } from './finance-native-proposals/settlement.js'

import { applicationProposals } from './finance-native-proposals/application.js'
import { associationRemappingProposals, debtDisputeProposals, type AssociationProposalPort }
  from './finance-native-proposals/debt-adjustments.js'

type FinanceProposalRegistration = {
  views: readonly FinanceNativeRequirement[]
  view: FinanceNativeRequirement
  read: (db: PrismaClient, actor: AuthorizedActionContext, id: string) => Promise<unknown>
  cancel: (db: PrismaClient, actor: AuthorizedActionContext, id: string) => Promise<unknown>
  decide: (db: PrismaClient, actor: AuthorizedActionContext, id: string, decision: 'approved' | 'declined',
    intentHash: string, checkOriginalGrant: FinanceProposalGrantCheck) => Promise<unknown>
}

const services: Partial<Record<FinanceProposalApprovalAction, FinanceProposalRegistration>> = {
  [APPROVAL_ACTIONS.financeCashPostReceipt]: receiptPostingProposals,
  ...applicationProposals,
  ...debtDisputeProposals,
}

export async function financeProposalFor(db: PrismaClient, actor: AuthorizedActionContext, id: string,
  settlement?: () => SettlementProposalPort, association?: () => AssociationProposalPort) {
  const { organizationId, teamId } = actor.tenant
  const credentialId = actor.actionContext.agentCredentialId
  if (!teamId) throw new FinanceCashError('not_found')
  const row = await db.approvalRequest.findFirst({ where: { id, organizationId, teamId,
    requiredApproverUserId: actor.actor.actorId, ...(credentialId ? { agentAccessCredentialId: credentialId } : {}) },
  select: { action: true } })
  if (row?.action === APPROVAL_ACTIONS.financeNativeRemapInvoice) return associationRemappingProposals('invoice', association)
  if (row?.action === APPROVAL_ACTIONS.financeNativeRemapCredit) return associationRemappingProposals('credit', association)
  const service = row?.action === APPROVAL_ACTIONS.financeNativeRecordSettlement
    ? settlementRecordingProposals(settlement)
    : row && isFinanceProposalApprovalAction(row.action) && services[row.action]
  if (!service) throw new FinanceCashError('not_found')
  return service
}
