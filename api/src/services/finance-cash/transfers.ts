import type { Prisma } from '@prisma/client'
import { loadActiveCashAccount } from './accounts.js'
import { assertCashPeriodOpen } from './bank-period.js'
import { entryAmount, FinanceCashError } from './values.js'

type Db = Prisma.TransactionClient
type Target = { destinationId?: string; receivedAmount?: string; feeAmount?: string | null }

export async function cashTransferTerms(tx: Db, bookId: string, source: { id: string; currency: string },
  bookedOn: Date, amount: string, target: Target) {
  if (!target.destinationId) {
    if (target.receivedAmount !== undefined || target.feeAmount !== undefined) throw new FinanceCashError('invalid')
    return null
  }
  const destination = await loadActiveCashAccount(tx, bookId, target.destinationId)
  if (source.id === destination.id || amount.startsWith('-') || bookedOn < destination.openedOn)
    throw new FinanceCashError('invalid')
  const sameCurrency = source.currency === destination.currency
  const receivedAmount = target.receivedAmount === undefined
    ? null : entryAmount(destination.currency, target.receivedAmount)
  const feeAmount = target.feeAmount == null ? null : entryAmount(source.currency, target.feeAmount)
  if ((sameCurrency ? receivedAmount !== null && receivedAmount !== amount : !receivedAmount)
    || receivedAmount?.startsWith('-') || feeAmount?.startsWith('-')) throw new FinanceCashError('invalid')
  return { destinationId: destination.id, receivedAmount, feeAmount }
}

export async function postCashTransfer(tx: Db, data: {
  bookId: string; accountId: string; bookedOn: Date; description: string; scheduleId?: string; amount: string
}, terms: NonNullable<Awaited<ReturnType<typeof cashTransferTerms>>>, transferKey: string) {
  const { amount, accountId, scheduleId, ...common } = data
  const { destinationId, receivedAmount, feeAmount } = terms
  await assertCashPeriodOpen(tx, data.bookId, accountId, data.bookedOn)
  await assertCashPeriodOpen(tx, data.bookId, destinationId, data.bookedOn)
  const source = await tx.financeCashEntry.create({
    data: { ...common, accountId, scheduleId, amount: '-' + amount, transferKey }, select: { id: true },
  })
  await tx.financeCashEntry.create({
    data: { ...common, accountId: destinationId, amount: receivedAmount ?? amount, transferKey },
  })
  if (feeAmount) await tx.financeCashEntry.create({
    data: { ...common, accountId, amount: '-' + feeAmount, transferFeeForId: source.id },
  })
  return source.id
}
