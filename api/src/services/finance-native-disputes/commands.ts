import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeDisputeRecordCommandSchema, FinanceNativeDisputeResolveCommandSchema,
  type FinanceNativeDisputeRecordCommand, type FinanceNativeDisputeResolveCommand } from '@nessie/schemas/finance-native-disputes'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import { executeFinanceNativeMutation, type FinanceNativeTransaction } from '../finance-native-core/transaction.js'
import type { FinanceNativeReadPoint } from '../finance-native-read/boundary.js'
import { evaluateFinanceNativeDisputeHistory, financeNativeDisputeEffectiveAt, type DisputeHistoryChange } from './history.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { refuseDispute as refuse } from './errors.js'
import { assertFinanceNativeDisputeClosure, requireFinanceNativeDisputeProtocol,
  loadFinanceNativeDisputeInvoices, loadFinanceNativeDisputeHistory, loadFinanceNativeDisputeAllocations } from './storage.js'

type ReviewedPrefix = { expectedThroughSequence: string; invoiceId: string; invoiceEvidenceHash: string;
  effectiveDate: string }
type DisputeContext = Pick<FinanceNativeTransaction, 'tx' | 'ledgerId' | 'teamId' | 'organizationId'>
async function prepareDispute(context: DisputeContext, command: ReviewedPrefix) {
  await requireFinanceNativeDisputeProtocol(context.tx)
  const rows = await context.tx.$queryRaw<Array<{ sequence: bigint; now: Date }>>`
    SELECT last_sequence AS sequence,date_trunc('milliseconds',clock_timestamp()) AS now
    FROM finance_native_ledgers WHERE id=${context.ledgerId}::uuid
      AND organization_id=${context.organizationId}::uuid AND team_id=${context.teamId}::uuid`
  const ledger = rows[0]
  if (!ledger) return refuse('not_found')
  if (ledger.sequence.toString() !== command.expectedThroughSequence) return refuse('stale_prefix')
  const now = ledger.now.toISOString()
  if (command.effectiveDate > now.slice(0, 10)) return refuse('invalid_date')
  const point: FinanceNativeReadPoint = { ledgerId: context.ledgerId, organizationId: context.organizationId,
    teamId: context.teamId, throughSequence: ledger.sequence.toString(), knownThrough: now, effectiveThrough: now }
  await assertFinanceNativeDisputeClosure(context.tx, point)
  const invoice = (await loadFinanceNativeDisputeInvoices(context.tx, point, [command.invoiceId]))[0]
  if (!invoice) return refuse('not_found')
  if (invoice.invoiceEvidenceHash !== command.invoiceEvidenceHash) return refuse('invoice_mismatch')
  const effectiveAt = financeNativeDisputeEffectiveAt(invoice, command.effectiveDate)
  if (command.effectiveDate < invoice.issueDate || effectiveAt.slice(0, 10) !== command.effectiveDate)
    return refuse('invalid_date')
  const history = await loadFinanceNativeDisputeHistory(context.tx, point, [command.invoiceId])
  const allocations = (await loadFinanceNativeDisputeAllocations(context.tx, point, [command.invoiceId]))
    .get(command.invoiceId) ?? []
  return { invoice, history, allocations, nextSequence: (ledger.sequence + 1n).toString(), now, effectiveAt }
}
const occurrence = (context: DisputeContext, operationId: string,
  prepared: { nextSequence: string; now: string; effectiveAt: string },
  id: string) => ({ ledgerId: context.ledgerId, operationId,
  sequence: prepared.nextSequence, entityId: id, knownAt: prepared.now, effectiveAt: prepared.effectiveAt })

export async function reviewDisputeRecord(context: DisputeContext, command: FinanceNativeDisputeRecordCommand,
  operationId = command.key) {
  const prepared = await prepareDispute(context, command)
  if (await context.tx.financeNativeDispute.findFirst({
    where: { ledgerId: context.ledgerId, id: command.disputeId }, select: { id: true },
  })) return refuse('invalid_history')
  if (command.components.some(part => part.money.currency !== prepared.invoice.currency))
    return refuse('invoice_mismatch')
  const entry: DisputeHistoryChange = { dispute: { id: command.disputeId, ledgerId: context.ledgerId,
    invoiceId: command.invoiceId, invoiceEvidenceHash: command.invoiceEvidenceHash,
    currency: prepared.invoice.currency,
    effectiveDate: command.effectiveDate, reason: command.reason, evidence: command.evidence,
    components: command.components, operationId }, resolution: null,
  recorded: { event: { ...occurrence(context, operationId, prepared, command.disputeId), kind: 'dispute.record' } } }
  const outcome = evaluateFinanceNativeDisputeHistory(prepared.invoice,
    [...prepared.history, entry], prepared.allocations)
  return { currency: prepared.invoice.currency, outcome }
}

export async function reviewDisputeResolution(context: DisputeContext, command: FinanceNativeDisputeResolveCommand,
  operationId = command.key) {
  const prepared = await prepareDispute(context, command)
  const original = prepared.history.find(item => item.dispute.id === command.disputeId)
  if (!original) return refuse('not_found')
  if (original.resolution) return refuse('already_resolved')
  if (await context.tx.financeNativeDisputeResolution.findFirst({
    where: { ledgerId: context.ledgerId, id: command.resolutionId }, select: { id: true },
  })) return refuse('invalid_history')
  if (command.effectiveDate < original.dispute.effectiveDate) return refuse('invalid_date')
  const resolution: NonNullable<DisputeHistoryChange['resolution']> = { value: {
    id: command.resolutionId, ledgerId: context.ledgerId, invoiceId: command.invoiceId,
    invoiceEvidenceHash: command.invoiceEvidenceHash, disputeId: command.disputeId,
    effectiveDate: command.effectiveDate, reason: command.reason, evidence: command.evidence, operationId },
  event: { ...occurrence(context, operationId, prepared, command.resolutionId), kind: 'dispute.resolve' } }
  const history = prepared.history.map(item => item === original ? { ...item, resolution } : item)
  const outcome = evaluateFinanceNativeDisputeHistory(prepared.invoice, history, prepared.allocations)
  return { outcome, original: original.dispute, resolution: resolution.value }
}

/** Records a reviewed human statement; never alters invoice principal, settles money or contacts a customer. */
export const recordFinanceNativeDispute = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>) => executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeDisputeRecordCommandSchema, action: 'dispute.record',
  prepare: async (context, command) => {
    const { currency } = await reviewDisputeRecord(context, command, context.operationId)
    return { resultId: command.disputeId, apply: async () => {
      await context.tx.financeNativeDispute.create({ data: { id: command.disputeId, ledgerId: context.ledgerId,
        invoiceId: command.invoiceId, invoiceEvidenceHash: command.invoiceEvidenceHash,
        currency, reviewedThroughSequence: BigInt(command.expectedThroughSequence),
        effectiveDate: new Date(command.effectiveDate), reason: command.reason,
        evidence: command.evidence as Prisma.InputJsonValue, operationId: context.operationId } })
      await context.tx.financeNativeDisputeComponent.createMany({ data: command.components.map(part => ({
        ledgerId: context.ledgerId, disputeId: command.disputeId, invoiceId: command.invoiceId,
        lineId: part.lineId, kind: part.kind, componentId: part.componentId, amount: part.money.amount,
      })) })
    } }
  },
}, runtime, approval)

/** Full resolution appends evidence once. Incompatible retained allocation partitions refuse. */
export const resolveFinanceNativeDispute = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>) => executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeDisputeResolveCommandSchema, action: 'dispute.resolve',
  prepare: async (context, command) => {
    const { resolution } = await reviewDisputeResolution(context, command, context.operationId)
    return { resultId: command.resolutionId, apply: async () => {
      await context.tx.financeNativeDisputeResolution.create({ data: {
        ...resolution, effectiveDate: new Date(command.effectiveDate),
        reviewedThroughSequence: BigInt(command.expectedThroughSequence),
        evidence: command.evidence as Prisma.InputJsonValue,
      } })
    } }
  },
}, runtime, approval)
