import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { canonicalExecutorJson, type AuthorizedActionContext } from '@nessie/schemas'
import { cashBusinessDate, cashDate, dayString } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { GeneralLedgerRequestSchema, type GeneralLedgerCommand, type GeneralLedgerLine } from '@nessie/schemas/finance-general-ledger'
import { prepareFinanceNativeAccess, type FinanceNativeRequirement,
  type PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { financeMoneyToMinorUnits } from '../finance-money/index.js'
import { GeneralLedgerError } from './errors.js'
import { preparePostingSources, postingSourcePermissions } from './sources.js'

type Book = { id: string; currency: string; opensOn: Date; organizationId: string; teamId: string }
type Posting = Extract<GeneralLedgerCommand, { action: 'post' }>

export const generalLedgerRequirements = (command: GeneralLedgerCommand): FinanceNativeRequirement[] => [
  { resourceType: 'finance_cash', action: 'view' },
  { resourceType: 'finance_cash', action: command.action === 'close' ? 'link' : 'create' },
  ...(command.action === 'post' && command.source ? postingSourcePermissions(command.source) : []),
]

async function checkedPosting(tx: Prisma.TransactionClient, book: Book, command: Posting) {
  const currency = FinanceCurrencySchema.parse(book.currency)
  const accountIds = [...new Set(command.lines.map(line => line.accountId))]
  const accounts = await tx.financeGeneralLedgerAccount.findMany({ where: { bookId: book.id, id: { in: accountIds } } })
  if (accounts.length !== accountIds.length || accountIds.length < 2) throw new GeneralLedgerError('invalid')
  if (command.kind === 'opening' && (command.date !== dayString(book.opensOn) || command.source
    || accounts.some(account => account.kind === 'income' || account.kind === 'expense'))) throw new GeneralLedgerError('invalid')
  let debit = 0n
  let credit = 0n
  for (const line of command.lines) {
    const units = financeMoneyToMinorUnits({ currency, amount: line.amount })
    if (line.side === 'debit') debit += units
    else credit += units
  }
  if (debit !== credit || !debit) throw new GeneralLedgerError('unbalanced')
  return command.source ? preparePostingSources(tx, book, command.source, command.date, debit) : []
}

async function reversedLines(tx: Prisma.TransactionClient, book: Book,
  command: Extract<GeneralLedgerCommand, { action: 'reverse' }>): Promise<GeneralLedgerLine[]> {
  const original = await tx.financeGeneralLedgerOperation.findFirst({ where: {
    id: command.journalId, bookId: book.id, action: 'post',
  }, include: { reversal: { select: { id: true } }, lines: { orderBy: { position: 'asc' } } } })
  if (!original?.effectiveOn) throw new GeneralLedgerError('not_found')
  if (original.reversal) throw new GeneralLedgerError('conflict')
  if (command.date < dayString(original.effectiveOn)) throw new GeneralLedgerError('invalid')
  return original.lines.map(line => ({ accountId: line.accountId, side: line.side === 'debit' ? 'credit' : 'debit',
    amount: line.amount.toFixed() }))
}

export async function saveGeneralLedger(
  db: PrismaClient, actor: AuthorizedActionContext, input: unknown, now = new Date(),
) {
  const { key, command } = GeneralLedgerRequestSchema.parse(input)
  const requirements = generalLedgerRequirements(command)
  const accesses: PreparedFinanceNativeAccess[] = []
  for (const requirement of requirements) accesses.push(await prepareFinanceNativeAccess(db, actor, requirement))
  const { organizationId, teamId, sponsorUserId: actorId } = accesses[0]!
  const scope = { organizationId, teamId }
  const inputHash = createHash('sha256').update(canonicalExecutorJson(command)).digest('hex')
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-gl:' + organizationId + ':' + teamId}, 0))`
      for (const access of accesses) await access.lockForCommit(tx)
      for (const access of accesses) await access.consume(tx)
      let book = await tx.financeGeneralLedgerBook.findUnique({ where: { organizationId_teamId: scope } })
      if (!book) {
        if (command.action !== 'setup') throw new GeneralLedgerError('not_found')
        book = await tx.financeGeneralLedgerBook.create({ data: {
          ...scope, currency: command.currency, opensOn: cashDate(command.opensOn),
        } })
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-gl-book:' + book.id}, 0))`
      const bookId = book.id
      const existing = await tx.financeGeneralLedgerOperation.findUnique({ where: { bookId_key: { bookId, key } } })
      if (existing) {
        if (existing.actorId !== actorId || existing.inputHash !== inputHash) throw new GeneralLedgerError('conflict')
        return { key, id: existing.id, sequence: existing.sequence.toString() }
      }
      const latest = await tx.financeGeneralLedgerOperation.findFirst({ where: { bookId }, orderBy: { sequence: 'desc' } })
      const sequence = (latest?.sequence ?? 0n) + 1n
      if (command.action === 'setup' && latest) throw new GeneralLedgerError('conflict')
      const details = 'date' in command ? { effectiveOn: cashDate(command.date), memo: command.memo } : {}
      if ('date' in command) {
        const lastClose = await tx.financeGeneralLedgerOperation.findFirst({ where: { bookId, action: 'close' },
          orderBy: { sequence: 'desc' }, select: { effectiveOn: true } })
        if (lastClose?.effectiveOn && command.date <= dayString(lastClose.effectiveOn)) throw new GeneralLedgerError('closed')
        if (command.date < dayString(book.opensOn)) throw new GeneralLedgerError('invalid')
      }
      if (command.action === 'close' && (command.expectedThroughSequence !== latest?.sequence.toString()
        || command.date > cashBusinessDate(now, 'UTC'))) throw new GeneralLedgerError('conflict')
      if (command.action === 'account') {
        if (await tx.financeGeneralLedgerAccount.findUnique({ where: { bookId_code: { bookId, code: command.code } } }))
          throw new GeneralLedgerError('conflict')
      }
      const sources = command.action === 'post' ? await checkedPosting(tx, book, command) : []
      const lines = command.action === 'post' ? command.lines : command.action === 'reverse' ? await reversedLines(tx, book, command) : []
      const operation = await tx.financeGeneralLedgerOperation.create({ data: {
        bookId, key, sequence, actorId, inputHash, action: command.action, ...details,
        ...(command.action === 'post' ? { journalKind: command.kind } : {}),
        ...(command.action === 'reverse' ? { journalKind: 'reversal', reversesId: command.journalId } : {}),
      } })
      if (command.action === 'account') await tx.financeGeneralLedgerAccount.create({ data: {
        bookId, id: operation.id, code: command.code, name: command.name, kind: command.kind,
      } })
      if (lines.length) await tx.financeGeneralLedgerLine.createMany({ data: lines.map((line, index) => ({
        ...line, bookId, operationId: operation.id, position: index + 1,
      })) })
      if (sources.length) await tx.financeGeneralLedgerSource.createMany({ data: sources.map(source => ({
        ...source, bookId, operationId: operation.id,
      })) })
      for (const access of accesses) await access.consume(tx)
      return { key, id: operation.id, sequence: sequence.toString() }
    }, { timeout: 30000 })
  } finally {
    for (const access of accesses) await access.recheckDelivery(db)
  }
}
