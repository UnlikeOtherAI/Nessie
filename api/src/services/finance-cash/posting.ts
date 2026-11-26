import type { Prisma } from '@prisma/client'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { loadActiveCashAccount } from './accounts.js'
import { assertCashPeriodOpen } from './bank-period.js'
import { cashDate, entryAmount, FinanceCashError } from './values.js'

type Posting = Extract<FinanceCashCommand, { action: 'entry' | 'schedule' | 'transfer' }>
export async function postToCashAccount(tx: Prisma.TransactionClient, bookId: string, command: Posting, key: string) {
  const account = await loadActiveCashAccount(tx, bookId, command.accountId)
  const { accountId } = command
  const datedAmount = (day: string, amount: string) => {
    if (cashDate(day) < account.openedOn) throw new FinanceCashError('invalid')
    return entryAmount(account.currency, amount)
  }
  const amount = datedAmount(command.date, command.amount)
  const bookedOn = cashDate(command.date)
  const { description } = command
  if (command.action === 'transfer') {
    const destination = await loadActiveCashAccount(tx, bookId, command.destinationId)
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
      remaining: command.count, interval: command.interval, unit: command.unit,
      timeZone: command.timeZone, shortMonth: command.shortMonth } })).id
  }
  await assertCashPeriodOpen(tx, bookId, accountId, bookedOn)
  const { supplierId } = command
  if (supplierId && !await tx.financeCashSupplier.findFirst({
    where: { id: supplierId, bookId }, select: { id: true },
  }))
    throw new FinanceCashError('not_found')
  return (await tx.financeCashEntry.create({ data: { bookId, accountId, amount, description, bookedOn,
    supplierId } })).id
}
