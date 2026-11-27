import type { Prisma, PrismaClient } from '@prisma/client'
import { FinanceNativeAllocationCreateSchema, FinanceNativeAllocationReverseSchema,
  FinanceNativeRefundRecordSchema, type AuthorizedActionContext,
  type FinanceNativeAllocationSource, type FinanceNativeReceipt } from '@nessie/schemas'
import type { FinanceNativeAllocationCreate, FinanceNativeAllocationReverse, FinanceNativeRefundRecord } from '@nessie/schemas'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { executeFinanceNativeMutation } from '../finance-native-core/index.js'
import { allocationReadPoint, allocationState, sourceState, destinationState,
  conserveSource, conserveDestination, type AllocationContext } from './state.js'
import { refuseAllocation as refuse } from './errors.js'

export { FinanceNativeAllocationError, type FinanceNativeAllocationFailure } from './errors.js'
export { FinanceNativeAllocationCreateSchema, FinanceNativeAllocationReverseSchema, FinanceNativeRefundRecordSchema }
export type { FinanceNativeAllocationCreate, FinanceNativeAllocationReverse, FinanceNativeRefundRecord,
  FinanceNativeMutationResult } from '@nessie/schemas'
const sourceColumns = (source: FinanceNativeAllocationSource) => source.kind === 'settlement'
  ? { settlementId: source.settlementId, creditId: null } : { settlementId: null, creditId: source.creditId }
const date = (value: string) => new Date(value + 'T00:00:00.000Z')

export async function reviewAllocationCreation(context: AllocationContext, command: FinanceNativeAllocationCreate) {
  const point = await allocationReadPoint(context, command.expectedThroughSequence)
  const source = await sourceState(context, point, command.source)
  const destination = await destinationState(context, point, source, command.invoiceId)
  const pending = { kind: 'allocation' as const, money: command.money, effectiveDate: command.effectiveDate }
  conserveSource(source, pending)
  conserveDestination(destination, pending)
  if (await context.tx.financeNativeAllocation.findFirst({
    where: { ledgerId: context.ledgerId, id: command.allocationId },
    select: { id: true } })) return refuse('result_id_conflict')
  return { source, destination }
}

export async function reviewAllocationReversal(context: AllocationContext, command: FinanceNativeAllocationReverse) {
  const point = await allocationReadPoint(context, command.expectedThroughSequence)
  const { state, allocation, destination } = await allocationState(context, point, command.allocationId)
  if (allocation.reversal) return refuse('already_reversed')
  const pending = { kind: 'reversal' as const, allocationId: allocation.value.id,
    effectiveDate: command.effectiveDate }
  conserveSource(state, pending)
  conserveDestination(destination, pending)
  if (await context.tx.financeNativeAllocationReversal.findFirst({
    where: { ledgerId: context.ledgerId, id: command.reversalId },
    select: { id: true } })) return refuse('result_id_conflict')
  return { source: state, allocation, destination }
}

export async function reviewRecordedRefund(context: AllocationContext, command: FinanceNativeRefundRecord) {
  const point = await allocationReadPoint(context, command.expectedThroughSequence)
  // The current DTO cannot commit reviewed attachment bytes/holder/version. An ID grants no file authority.
  // Preserve explicit refusal until a supported source-evidence contract replaces this bounded manual path.
  if (command.evidence.attachmentId !== null) return refuse('evidence_unavailable')
  const now = await context.tx.$queryRaw<Array<{ date: string }>>
    `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS date`
  if (!now[0] || command.refundedDate > now[0].date) return refuse('invalid_effective_date')
  const source = await sourceState(context, point, command.source)
  conserveSource(source, { kind: 'refund', money: command.money, effectiveDate: command.refundedDate })
  if (await context.tx.financeNativeRefund.findFirst({ where: { ledgerId: context.ledgerId,
    sourceKey: command.evidence.sourceKey }, select: { id: true } })) return refuse('source_key_conflict')
  if (await context.tx.financeNativeRefund.findFirst({ where: { ledgerId: context.ledgerId, id: command.refundId },
    select: { id: true } })) return refuse('result_id_conflict')
  return { source }
}

/** Internal machine interface. Current permission is consumed by the actual kernel, independently per action. */
export const allocateFinanceNativeSource = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>) => executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeAllocationCreateSchema, action: 'allocation.create',
  prepare: async (context, command) => {
    await reviewAllocationCreation(context, command)
    return { resultId: command.allocationId, apply: async () => {
      await context.tx.financeNativeAllocation.create({ data: { id: command.allocationId,
        ledgerId: context.ledgerId, ...sourceColumns(command.source), invoiceId: command.invoiceId,
        currency: command.money.currency, amount: command.money.amount,
        disputedAmount: command.disputedAmount?.amount ?? null, effectiveDate: date(command.effectiveDate),
        operationId: context.operationId } })
    } }
  },
}, runtime, approval)

/** A full inverse references original evidence. No input can partially reverse or replenish credit issuance. */
export const reverseFinanceNativeAllocation = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>) => executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeAllocationReverseSchema, action: 'allocation.reverse',
  prepare: async (context, command) => {
    await reviewAllocationReversal(context, command)
    return { resultId: command.reversalId, apply: async () => {
      await context.tx.financeNativeAllocationReversal.create({ data: { id: command.reversalId,
        ledgerId: context.ledgerId, allocationId: command.allocationId, effectiveDate: date(command.effectiveDate),
        reason: command.reason, operationId: context.operationId } })
    } }
  },
}, runtime, approval)

/** Records a human-observed outflow, never bank execution or a second reduction of invoice due. */
export const recordFinanceNativeRefund = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>) => executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeRefundRecordSchema, action: 'refund.record',
  prepare: async (context, command) => {
    await reviewRecordedRefund(context, command)
    return { resultId: command.refundId, apply: async () => {
      await context.tx.financeNativeRefund.create({ data: { id: command.refundId, ledgerId: context.ledgerId,
        ...sourceColumns(command.source), currency: command.money.currency, amount: command.money.amount,
        refundedDate: date(command.refundedDate), sourceKey: command.evidence.sourceKey,
        evidence: command.evidence as Prisma.InputJsonValue, operationId: context.operationId } })
    } }
  },
}, runtime, approval)
