import type { Prisma } from '@prisma/client'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { cashTransferTerms, postCashTransfer } from './transfers.js'
import { saveClassification } from './classification-write.js'
import { loadActiveCashAccount } from './accounts.js'
import { assertCashPeriodOpen } from './bank-period.js'
import { cashDate, entryAmount, FinanceCashError } from './values.js'

type Posting = Extract<FinanceCashCommand, { action: 'entry' | 'schedule' | 'transfer' }>
export async function postToCashAccount(tx: Prisma.TransactionClient, bookId: string, command: Posting, key: string,
  actorId?: string) {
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
    const terms = await cashTransferTerms(tx, bookId, account, bookedOn, amount, command)
    if (!terms) throw new FinanceCashError('invalid')
    return postCashTransfer(tx, { bookId, bookedOn, description, accountId, amount }, terms, key)
  }
  if (command.action === 'schedule') {
    if ((command.endsOn && command.endsOn < command.date) || (command.endsOn && command.count))
      throw new FinanceCashError('invalid')
    const terms = await cashTransferTerms(tx, bookId, account, bookedOn, amount, command)
    return (await tx.financeCashSchedule.create({ data: { bookId, accountId, amount, description,
      ...terms, startsOn: bookedOn, nextOn: bookedOn, endsOn: command.endsOn ? cashDate(command.endsOn) : null,
      remaining: command.count, interval: command.interval, unit: command.unit,
      timeZone: command.timeZone, shortMonth: command.shortMonth } })).id
  }
  await assertCashPeriodOpen(tx, bookId, accountId, bookedOn)
  const { supplierId } = command
  if (supplierId && !await tx.financeCashSupplier.findFirst({
    where: { id: supplierId, bookId }, select: { id: true },
  }))
    throw new FinanceCashError('not_found')
  const entry = await tx.financeCashEntry.create({ data: { bookId, accountId, amount, description, bookedOn,
    supplierId }, select: { id: true } })
  if (command.categoryId) {
    if (!actorId) throw new FinanceCashError('invalid')
    await saveClassification(tx, bookId, entry.id, {
      expectedRevision: 0, splits: [{ categoryId: command.categoryId, amount }], tagIds: [],
    }, actorId)
  }
  return entry.id
}
