import type { Prisma } from '@prisma/client'
import { hashJsonValue } from '@nessie/runtime'
import { cashBusinessDate, dayString } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { GeneralLedgerProposalReviewSchema, type GeneralLedgerCommand } from '@nessie/schemas/finance-general-ledger'
import { GeneralLedgerError } from './errors.js'
import { readGeneralLedgerJournal } from './read.js'
import type { GeneralLedgerScope } from './report.js'
import { preparePostingSources, readGeneralLedgerCloseCoverage } from './sources.js'
import { balancedJournalUnits } from './write.js'
import { financeBookKeyWhere, resolveFinanceBookScope } from '../finance-entities/scope.js'

/** Resolve the chart and pin authorized source evidence without disclosing another resource's details. */
export async function readGeneralLedgerProposalReview(
  db: Prisma.TransactionClient, scope: GeneralLedgerScope, command: GeneralLedgerCommand,
) {
  const book = await db.financeGeneralLedgerBook.findUnique({
    where: financeBookKeyWhere(await resolveFinanceBookScope(db, scope)) })
  if (!book) {
    if (command.action !== 'setup') throw new GeneralLedgerError('not_found')
    return GeneralLedgerProposalReviewSchema.parse({ command, book: null, lines: [],
      sourceSnapshotHash: null, closeCoverage: null })
  }
  if (command.action === 'setup') throw new GeneralLedgerError('conflict')
  const [latest, lastClose] = await Promise.all([
    db.financeGeneralLedgerOperation.findFirst({ where: { bookId: book.id }, orderBy: { sequence: 'desc' } }),
    db.financeGeneralLedgerOperation.findFirst({ where: { bookId: book.id, action: 'close' },
      orderBy: { sequence: 'desc' }, select: { effectiveOn: true } }),
  ])
  if (!latest) throw new GeneralLedgerError('not_found')
  const opensOn = dayString(book.opensOn)
  const closedThrough = lastClose?.effectiveOn ? dayString(lastClose.effectiveOn) : null
  if ('date' in command) {
    if (command.date < opensOn) throw new GeneralLedgerError('invalid')
    if (closedThrough && command.date <= closedThrough) throw new GeneralLedgerError('closed')
  }
  if (command.action === 'close' && (command.expectedThroughSequence !== latest.sequence.toString()
    || command.date > cashBusinessDate(new Date(), 'UTC')))
    throw new GeneralLedgerError('conflict')
  const currency = FinanceCurrencySchema.parse(book.currency)
  const closeCoverage = command.action === 'close' ? await readGeneralLedgerCloseCoverage(db, book, command.date) : null
  if (command.action === 'close' && closeCoverage?.hash !== command.expectedSourceCoverage)
    throw new GeneralLedgerError('conflict')
  let sourceSnapshotHash: string | null = null
  if (command.action === 'post') {
    const units = balancedJournalUnits(currency, command.lines)
    if (command.kind === 'opening' && (command.date !== opensOn || command.source)) throw new GeneralLedgerError('invalid')
    if (command.source)
      sourceSnapshotHash = hashJsonValue(await preparePostingSources(db, book, command.source, command.date, units,
        { closedThrough, adjustment: command.kind === 'adjustment' }))
  }
  const lines = await proposalLines(db, scope, book.id, command)
  return GeneralLedgerProposalReviewSchema.parse({ command, lines, sourceSnapshotHash, closeCoverage, book: {
    id: book.id, currency, opensOn, closedThrough, throughSequence: latest.sequence.toString(),
  } })
}

async function proposalLines(db: Prisma.TransactionClient, scope: GeneralLedgerScope, bookId: string,
  command: GeneralLedgerCommand) {
  if (command.action === 'reverse') {
    const { journal } = await readGeneralLedgerJournal(db, scope, command.journalId)
    if (journal.reversesId || journal.reversedById) throw new GeneralLedgerError('conflict')
    if (!journal.date || command.date < journal.date) throw new GeneralLedgerError('invalid')
    return journal.lines.map(({ account, accountId, side, amount }) => ({
      account, accountId, side: side === 'debit' ? 'credit' : 'debit', amount,
    }))
  }
  if (command.action !== 'post') return []
  const ids = [...new Set(command.lines.map(line => line.accountId))]
  const accounts = await db.financeGeneralLedgerAccount.findMany({ where: { bookId, id: { in: ids } },
    select: { id: true, code: true, name: true, kind: true } })
  if (ids.length < 2 || accounts.length !== ids.length) throw new GeneralLedgerError('invalid')
  if (command.kind === 'opening' && accounts.some(account => account.kind === 'income' || account.kind === 'expense'))
    throw new GeneralLedgerError('invalid')
  const indexed = new Map(accounts.map(account => [account.id, account]))
  return command.lines.map(line => ({ ...line, account: indexed.get(line.accountId) }))
}
