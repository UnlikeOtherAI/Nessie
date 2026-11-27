import { FinanceNativeAllocationCreateSchema, FinanceNativeAllocationReverseSchema, FinanceNativeReceiptSchema,
  FinanceNativeRefundRecordSchema } from '@nessie/schemas'
import { FINANCE_NATIVE_APPLICATION_APPROVAL_ACTIONS as actions, FinanceNativeAllocationProposalReviewSchema,
  FinanceNativeRefundProposalReviewSchema, FinanceNativeReversalProposalReviewSchema }
  from '@nessie/schemas/finance-native-settlement'
import { allocateFinanceNativeSource, recordFinanceNativeRefund, reverseFinanceNativeAllocation,
  reviewAllocationCreation, reviewAllocationReversal, reviewRecordedRefund } from '../finance-native-allocation/index.js'
import type { AllocationContext, destinationState, sourceState } from '../finance-native-allocation/state.js'
import { refuseFinanceNativeCore } from '../finance-native-core/errors.js'
import { lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { createFinanceProposalService } from '../finance-proposals.js'
import { settlementProposalView } from './settlement.js'

const additionalViews = [
  { resourceType: 'finance_invoice', action: 'view' },
  { resourceType: 'finance_credit', action: 'view' },
] as const
export const applicationProposalViews = [settlementProposalView, ...additionalViews] as const

const shared = {
  receipt: FinanceNativeReceiptSchema, view: settlementProposalView, additionalViews,
  keyOf: (command: { key: string }) => command.key,
  lockReview: (tx: AllocationContext['tx'], _scope: unknown, command: { ledgerId: string }) =>
    lockFinanceNativeLedger(tx, command.ledgerId),
}
const sourceSummary = (source: Awaited<ReturnType<typeof sourceState>>) => ({
  capacity: source.capacity, debtor: source.compatibility.economicDebtor,
  sourceLabel: 'number' in source.record.value ? source.record.value.number : source.record.value.evidence.reference,
})
const invoiceSummary = (destination: Awaited<ReturnType<typeof destinationState>>) =>
  ({ number: destination.document.value.number, balance: destination.balance })

async function onlyNew(context: AllocationContext, key: string) {
  const { tx, ledgerId, organizationId, teamId } = context
  if (!await tx.financeNativeLedger.findFirst({
    where: { id: ledgerId, organizationId, teamId }, select: { id: true },
  }))
    return refuseFinanceNativeCore('scope_not_found')
  if (await tx.financeNativeOperation.findFirst({ where: { ledgerId, key }, select: { id: true } }))
    return refuseFinanceNativeCore('operation_collision')
}

export const allocationCreationProposals = createFinanceProposalService({
  ...shared, action: actions['allocation.create'],
  reason: 'A connected program asked you to apply recorded money or credit to an invoice.',
  command: FinanceNativeAllocationCreateSchema, review: FinanceNativeAllocationProposalReviewSchema,
  normalize: command => command,
  readReview: async (tx, scope, command) => {
    const { ledgerId, key, allocationId, money, effectiveDate, disputedAmount } = command
    const context = { tx, ...scope, ledgerId }
    await onlyNew(context, key)
    const { source, destination } = await reviewAllocationCreation(context, command)
    return { action: 'allocation.create', ledgerId, resultId: allocationId, money, date: effectiveDate, disputedAmount,
      ...sourceSummary(source), invoice: invoiceSummary(destination) }
  },
  apply: (db, actor, _key, command, approval) => allocateFinanceNativeSource(db, actor, command, undefined, approval),
})

export const allocationReversalProposals = createFinanceProposalService({
  ...shared, action: actions['allocation.reverse'],
  reason: 'A connected program asked you to reverse the entire reviewed allocation.',
  command: FinanceNativeAllocationReverseSchema, review: FinanceNativeReversalProposalReviewSchema,
  normalize: command => command,
  readReview: async (tx, scope, command) => {
    const { ledgerId, key, reversalId, allocationId, effectiveDate, reason } = command
    const context = { tx, ...scope, ledgerId }
    await onlyNew(context, key)
    const { source, destination, allocation } = await reviewAllocationReversal(context, command)
    return { action: 'allocation.reverse', ledgerId, resultId: reversalId, allocationId,
      money: allocation.value.money, date: effectiveDate, reason,
      ...sourceSummary(source), invoice: invoiceSummary(destination) }
  },
  apply: (db, actor, _key, command, approval) =>
    reverseFinanceNativeAllocation(db, actor, command, undefined, approval),
})

export const observedRefundProposals = createFinanceProposalService({
  ...shared, action: actions['refund.record'],
  reason: 'A connected program asked you to record a refund that already happened.',
  command: FinanceNativeRefundRecordSchema, review: FinanceNativeRefundProposalReviewSchema,
  normalize: command => command,
  readReview: async (tx, scope, command) => {
    const { ledgerId, key, refundId, money, refundedDate, evidence } = command
    const context = { tx, ...scope, ledgerId }
    await onlyNew(context, key)
    const { source } = await reviewRecordedRefund(context, command)
    return { action: 'refund.record', ledgerId, resultId: refundId, money,
      date: refundedDate, evidence, ...sourceSummary(source) }
  },
  apply: (db, actor, _key, command, approval) => recordFinanceNativeRefund(db, actor, command, undefined, approval),
})

export const applicationProposals = {
  [actions['allocation.create']]: allocationCreationProposals,
  [actions['allocation.reverse']]: allocationReversalProposals,
  [actions['refund.record']]: observedRefundProposals,
}
