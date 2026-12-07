import { cashBusinessDate } from '@nessie/schemas/finance-cash'
import { FinanceReportingTimezoneSchema } from '@nessie/schemas/finance-reporting'
import type { PayrollPeriod, Prisma, PrismaClient } from '@prisma/client'
import { PayrollPaymentCommandSchema, type PayrollCommand, type PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import type { LivePersonDisplayInput, LivePersonDisplayResolver } from '@nessie/team-admin'
import { conflict, digest, invalid, PayrollError, payslip, slipInclude } from './records.js'

type PaymentCommand = Extract<PayrollCommand, { action: 'markPaid' | 'undoPayment' }>
type Batch = Omit<PayrollDetail['payments']['batches'][number], 'recordedBy' | 'undoneBy'>
type StoredBatch = Batch & { recorder: string | null; undoer: string | null }

export function normalizePaymentCommand(command: PayrollCommand) {
  if (command.action !== 'markPaid') return command
  if (new Set(command.entryIds).size !== command.entryIds.length) return invalid()
  return { ...command, entryIds: [...command.entryIds].sort() }
}

async function readBatches(tx: Prisma.TransactionClient, period: PayrollPeriod) {
  const stored = period.status === 'finalized' ? await tx.payrollMutation.findMany({
    where: { bookId: period.bookId, resultId: period.id, action: { in: ['markPaid', 'undoPayment'] } },
    select: { key: true, action: true, command: true, actorId: true, createdAt: true },
  }) : []
  const events = stored.map(row => {
    const parsed = PayrollPaymentCommandSchema.safeParse(row.command)
    if (!parsed.success || parsed.data.action !== row.action || parsed.data.periodId !== period.id ||
      parsed.data.version !== period.version) throw new PayrollError('integrity')
    return { ...row, command: parsed.data }
  }).sort((a, b) => a.command.paymentVersion - b.command.paymentVersion)
  const batches = new Map<string, StoredBatch>()
  const settled = new Set<string>()
  for (const [index, { key: id, command, actorId, createdAt }] of events.entries()) {
    if (command.paymentVersion !== index) throw new PayrollError('integrity')
    if (command.action === 'markPaid') {
      for (const entryId of command.entryIds) {
        if (settled.has(entryId)) throw new PayrollError('integrity')
        settled.add(entryId)
      }
      batches.set(id, { id, entryIds: command.entryIds, paidOn: command.paidOn, paidFrom: command.paidFrom,
        reference: command.reference ?? null, recorder: actorId, recordedAt: createdAt.toISOString(),
        undone: false, undoReason: null, undoer: null, undoneAt: null })
    } else {
      const batch = batches.get(command.batchId)
      if (!batch || batch.undone) throw new PayrollError('integrity')
      batch.undone = true
      batch.undoReason = command.reason
      batch.undoer = actorId
      batch.undoneAt = createdAt.toISOString()
      for (const entryId of batch.entryIds) settled.delete(entryId)
    }
  }
  return { batches, settled, version: events.length }
}

async function paymentTimezone(tx: Prisma.TransactionClient, scope: { organizationId: string; teamId: string }) {
  const book = await tx.financeCashBook.findUnique({ where: { organizationId_teamId: {
    organizationId: scope.organizationId, teamId: scope.teamId,
  } }, select: { reportingTimezone: true } })
  return FinanceReportingTimezoneSchema.parse(book?.reportingTimezone ?? 'UTC')
}

export async function validatePayment(tx: Prisma.TransactionClient, period: PayrollPeriod, command: PaymentCommand) {
  if (period.status !== 'finalized') return conflict()
  const { batches, settled, version } = await readBatches(tx, period)
  if (command.paymentVersion !== version) return conflict()
  if (command.action === 'undoPayment') {
    const batch = batches.get(command.batchId)
    if (!batch || batch.undone) return conflict()
    return period.id
  }
  const scope = await tx.payrollBook.findUniqueOrThrow({ where: { id: period.bookId },
    select: { organizationId: true, teamId: true } })
  if (command.paidOn > cashBusinessDate(new Date(), await paymentTimezone(tx, scope))) return invalid()
  if (command.entryIds.some(id => settled.has(id))) return conflict()
  const entries = await tx.payrollEntry.findMany({
    where: { bookId: period.bookId, periodId: period.id, id: { in: command.entryIds } }, include: slipInclude,
  })
  if (entries.length !== command.entryIds.length || entries.some(entry => entry.net.isZero())) return invalid()
  if (entries.some(entry => entry.slipDigest !== digest(payslip(entry, period)))) throw new PayrollError('integrity')
  return period.id
}

export async function payrollPaymentState(tx: Prisma.TransactionClient, period: PayrollPeriod,
  visibleEntryIds: string[],
  unrestricted: boolean) {
  const { batches, version } = await readBatches(tx, period)
  const visible = new Set(visibleEntryIds)
  return { version: unrestricted && period.status === 'finalized' ? version : null,
    batches: Array.from(batches.values()).reverse().flatMap(batch => {
      if (unrestricted) return [batch]
      const entryIds = batch.entryIds.filter(id => visible.has(id))
      return entryIds.length && !batch.undone ? [{ ...batch, entryIds, paidFrom: null, reference: null,
        recordedAt: null, recorder: null, undoReason: null, undoneAt: null, undoer: null }] : []
    }) }
}

export async function displayPayrollPaymentState(db: PrismaClient,
  state: Awaited<ReturnType<typeof payrollPaymentState>>,
  scope: Omit<LivePersonDisplayInput, 'userIds'>, personDisplays?: LivePersonDisplayResolver): Promise<PayrollDetail['payments']> {
  const userIds = [...new Set(state.batches.flatMap(batch => [batch.recorder, batch.undoer]
    .filter((id): id is string => id !== null)))].slice(0, 1000)
  const people = userIds.length && personDisplays
    ? await personDisplays.resolve(db, { ...scope, userIds }).catch(() => []) : []
  const labels = new Map(people.map(person => [person.userId, person.displayName]))
  return { reportingTimezone: await paymentTimezone(db, scope), version: state.version, batches: state.batches.map(({ recorder, undoer, ...batch }) => ({
    ...batch, recordedBy: recorder ? labels.get(recorder) ?? null : null,
    undoneBy: undoer ? labels.get(undoer) ?? null : null,
  })) }
}
