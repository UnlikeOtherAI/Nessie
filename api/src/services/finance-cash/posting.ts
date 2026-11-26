import type { Prisma } from '@prisma/client'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { loadActiveCashAccount } from './accounts.js'
import { cashAmount, cashCurrency, cashDate, dayString, entryAmount, FinanceCashError, nextCashDate } from './values.js'

type Posting = Extract<FinanceCashCommand, { action: 'entry' | 'schedule' | 'transfer' | 'import' }>
export async function postToCashAccount(tx: Prisma.TransactionClient, bookId: string, command: Posting, key: string) {
  const account = await loadActiveCashAccount(tx, bookId, command.accountId)
  const { accountId } = command
  const datedAmount = (day: string, amount: string) => {
    if (cashDate(day) < account.openedOn) throw new FinanceCashError('invalid')
    return entryAmount(account.currency, amount)
  }
  if (command.action === 'import') {
    for (const line of command.lines) {
      const amount = datedAmount(line.date, line.amount)
      const prior = await tx.financeCashStatementLine.findUnique({
        where: { accountId_externalId: { accountId, externalId: line.externalId } } })
      if (prior) {
        if (!prior.amount.equals(amount) || dayString(prior.bookedOn) !== line.date
          || prior.description !== line.description) throw new FinanceCashError('conflict')
      } else {
        await tx.financeCashStatementLine.create({ data: { accountId, bookId, amount, bookedOn: cashDate(line.date),
          description: line.description, externalId: line.externalId } })
      }
    }
    return accountId
  }
  const amount = datedAmount(command.date, command.amount)
  const bookedOn = cashDate(command.date)
  const { description } = command
  if (command.action === 'transfer') {
    const destination = await loadActiveCashAccount(tx, bookId, command.destinationId)
    if (accountId === destination.id || account.currency !== destination.currency || amount.startsWith('-')
      || bookedOn < destination.openedOn) throw new FinanceCashError('invalid')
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
  await loadActiveCashAccount(tx, bookId, schedule.accountId)
  const entry = await tx.financeCashEntry.create({ data: { scheduleId: schedule.id, bookedOn: schedule.nextOn,
    bookId, accountId: schedule.accountId, amount: schedule.amount, description: schedule.description } })
  const remaining = schedule.remaining === null ? null : schedule.remaining - 1
  const next = nextCashDate(schedule.nextOn, schedule.startsOn, schedule.unit, schedule.interval)
  const finished = remaining === 0 || (schedule.endsOn && next > schedule.endsOn) || next.getUTCFullYear() > 9999
  await tx.financeCashSchedule.update({
    where: { id: schedule.id }, data: { remaining, nextOn: finished ? null : next },
  })
  return entry.id
}

export async function matchCashLine(tx: Prisma.TransactionClient, bookId: string,
  { lineId, entryId, expectedEntryId }: Extract<FinanceCashCommand, { action: 'match' }>) {
  const line = await tx.financeCashStatementLine.findFirst({ where: { bookId, id: lineId } })
  if (!line) throw new FinanceCashError('not_found')
  if (line.entryId !== expectedEntryId) throw new FinanceCashError('conflict')
  if (entryId) {
    const entry = await tx.financeCashEntry.findFirst({ where: { bookId, id: entryId, accountId: line.accountId },
      include: { matchedLine: { select: { id: true } }, reversedBy: { select: { id: true } } } })
    if (!entry) throw new FinanceCashError('not_found')
    if (entry.reversedBy) throw new FinanceCashError('reversed_entry')
    if (!entry.amount.equals(line.amount) || (entry.matchedLine && entry.matchedLine.id !== line.id))
      throw new FinanceCashError('conflict')
  }
  await tx.financeCashStatementLine.update({ where: { id: lineId }, data: { entryId } })
  return lineId
}
