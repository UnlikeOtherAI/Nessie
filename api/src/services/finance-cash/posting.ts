import type { Prisma } from '@prisma/client'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { assertCashPeriodOpen } from './bank-period.js'
import { cashAmount, cashCurrency, cashDate, dayString, entryAmount, FinanceCashError, nextCashDate } from './values.js'

type Posting = Extract<FinanceCashCommand, { action: 'entry' | 'schedule' | 'transfer' }>
export async function postToCashAccount(tx: Prisma.TransactionClient, bookId: string, command: Posting, key: string) {
  const account = await tx.financeCashAccount.findFirst({ where: { bookId, id: command.accountId } })
  if (!account) throw new FinanceCashError('not_found')
  const { accountId } = command
  const datedAmount = (day: string, amount: string) => {
    if (cashDate(day) < account.openedOn) throw new FinanceCashError('invalid')
    return entryAmount(account.currency, amount)
  }
  const amount = datedAmount(command.date, command.amount)
  const bookedOn = cashDate(command.date)
  const { description } = command
  if (command.action === 'transfer') {
    const destination = await tx.financeCashAccount.findFirst({ where: { bookId, id: command.destinationId } })
    if (!destination) throw new FinanceCashError('not_found')
    if (accountId === destination.id || account.currency !== destination.currency || amount.startsWith('-')
      || bookedOn < destination.openedOn) throw new FinanceCashError('invalid')
    await assertCashPeriodOpen(tx, bookId, accountId, bookedOn)
    await assertCashPeriodOpen(tx, bookId, destination.id, bookedOn)
    const data = { bookId, bookedOn, description, transferKey: key }
    const from = await tx.financeCashEntry.create({ data: { ...data, accountId, amount: '-' + amount } })
    await tx.financeCashEntry.create({ data: { ...data, accountId: destination.id, amount } })
    return from.id
  }
  if (command.action === 'schedule') {
    if ((command.endsOn && command.endsOn < command.date) || (command.endsOn && command.count))
      throw new FinanceCashError('invalid')
    return (await tx.financeCashSchedule.create({ data: { bookId, accountId, amount, description,
      startsOn: bookedOn, nextOn: bookedOn, endsOn: command.endsOn ? cashDate(command.endsOn) : null,
      remaining: command.count, interval: command.interval, unit: command.unit } })).id
  }
  await assertCashPeriodOpen(tx, bookId, accountId, bookedOn)
  let { supplierId } = command
  if (command.receiptId) {
    const receipt = await tx.financeCashReceipt.findFirst({ where: { bookId, id: command.receiptId },
      select: { amount: true, currency: true, supplierId: true, entries: { take: 1, select: { id: true } } } })
    if (!receipt) throw new FinanceCashError('not_found')
    if (receipt.entries.length || receipt.currency !== account.currency
      || '-' + cashAmount(cashCurrency(receipt.currency), receipt.amount) !== amount
      || (supplierId && receipt.supplierId && receipt.supplierId !== supplierId)) throw new FinanceCashError('conflict')
    supplierId ??= receipt.supplierId
  }
  if (supplierId && !await tx.financeCashSupplier.findFirst({
    where: { id: supplierId, bookId }, select: { id: true },
  }))
    throw new FinanceCashError('not_found')
  return (await tx.financeCashEntry.create({ data: { bookId, accountId, amount, description, bookedOn,
    receiptId: command.receiptId, supplierId } })).id
}

export async function changeCashSchedule(tx: Prisma.TransactionClient, bookId: string,
  command: Extract<FinanceCashCommand, { action: 'postScheduled' | 'stopSchedule' }>, today: string) {
  const schedule = await tx.financeCashSchedule.findFirst({ where: { id: command.scheduleId, bookId } })
  if (!schedule) throw new FinanceCashError('not_found')
  if (!schedule.nextOn || dayString(schedule.nextOn) !== command.expectedDate) throw new FinanceCashError('conflict')
  if (command.action === 'stopSchedule') {
    await tx.financeCashSchedule.update({ where: { id: schedule.id }, data: { nextOn: null } })
    return schedule.id
  }
  if (command.expectedDate > today) throw new FinanceCashError('invalid')
  await assertCashPeriodOpen(tx, bookId, schedule.accountId, schedule.nextOn)
  const entry = await tx.financeCashEntry.create({ data: { scheduleId: schedule.id, bookedOn: schedule.nextOn,
    bookId, accountId: schedule.accountId, amount: schedule.amount, description: schedule.description } })
  const remaining = schedule.remaining === null ? null : schedule.remaining - 1
  const next = nextCashDate(schedule.nextOn, schedule.startsOn, schedule.unit, schedule.interval)
  await tx.financeCashSchedule.update({ where: { id: schedule.id }, data: { remaining,
    nextOn: remaining === 0 || (schedule.endsOn && next > schedule.endsOn) || next.getUTCFullYear() > 9999
      ? null : next,
  } })
  return entry.id
}
