import type { FinanceCashAccount, Prisma } from '@prisma/client'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCashError } from './values.js'

export async function loadCashAccount(tx: Prisma.TransactionClient, bookId: string,
  accountId: string): Promise<FinanceCashAccount> {
  const account = await tx.financeCashAccount.findFirst({ where: { bookId, id: accountId } })
  if (!account) throw new FinanceCashError('not_found')
  return account
}

export async function loadActiveCashAccount(tx: Prisma.TransactionClient, bookId: string,
  accountId: string): Promise<FinanceCashAccount> {
  const account = await loadCashAccount(tx, bookId, accountId)
  if (account.archivedAt) throw new FinanceCashError('account_archived')
  return account
}

type Change = Extract<FinanceCashCommand, { action: 'renameAccount' | 'archiveAccount' | 'reactivateAccount' }>

/** Cash book writes hold the same transaction lock as postings and schedule changes. */
export async function changeCashAccount(tx: Prisma.TransactionClient, bookId: string, command: Change) {
  const account = await loadCashAccount(tx, bookId, command.accountId)
  if (command.action === 'renameAccount') {
    if (account.name !== command.expectedName) throw new FinanceCashError('conflict')
    await tx.financeCashAccount.update({ where: { id: account.id }, data: { name: command.name } })
  } else {
    const archive = command.action === 'archiveAccount'
    if (archive === Boolean(account.archivedAt)) throw new FinanceCashError('conflict')
    if (archive && await tx.financeCashSchedule.findFirst({
      where: { bookId, OR: [{ accountId: account.id }, { destinationId: account.id }], nextOn: { not: null } },
      select: { id: true },
    })) throw new FinanceCashError('account_has_schedules')
    await tx.financeCashAccount.update({ where: { id: account.id }, data: { archivedAt: archive ? new Date() : null } })
  }
  return account.id
}
