import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { canonicalExecutorJson, type AuthorizedActionContext } from '@nessie/schemas'
import { cashBusinessDate, cashDate, dayString } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { GeneralLedgerRequestSchema, type GeneralLedgerCommand, type GeneralLedgerLine,
  type GeneralLedgerReceipt, type GeneralLedgerCloseCoverageSchema } from '@nessie/schemas/finance-general-ledger'
import type { z } from 'zod'
import { prepareFinanceNativeAccess, type FinanceNativeRequirement,
  type PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { financeMoneyToMinorUnits } from '../finance-money/index.js'
import { GeneralLedgerError } from './errors.js'
import { generalLedgerCloseSourceAccess, lockGeneralLedgerSources, preparePostingSources, postingSourcePermissions,
  readGeneralLedgerCloseCoverage } from './sources.js'
import type { GeneralLedgerScope } from './report.js'
import { financeBookKeyWhere, resolveFinanceEntityKey } from '../finance-entities/scope.js'

type Book = { id: string; currency: string; opensOn: Date; organizationId: string; teamId: string }
type Posting = Extract<GeneralLedgerCommand, { action: 'post' }>
type ApprovalCommit = {
  check(tx: Prisma.TransactionClient, replaying: boolean): Promise<void>
  complete(tx: Prisma.TransactionClient, receipt: GeneralLedgerReceipt): Promise<void>
}

export async function lockGeneralLedger(tx: Prisma.TransactionClient, { organizationId, teamId }: GeneralLedgerScope) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-gl:' + organizationId + ':' + teamId}, 0))`
}

async function lockBook(tx: Prisma.TransactionClient, bookId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-gl-book:' + bookId}, 0))`
}

export const generalLedgerRequirements = (command: GeneralLedgerCommand): FinanceNativeRequirement[] => [
  { resourceType: 'finance_cash', action: 'view' },
  { resourceType: 'finance_cash', action: command.action === 'close' ? 'link' : 'create' },
  ...(command.action === 'post' && command.source ? postingSourcePermissions(command.source) : []),
  ...(command.action === 'close' ? generalLedgerCloseSourceAccess : []),
]

export function balancedJournalUnits(currency: FinanceCurrency, lines: GeneralLedgerLine[]) {
  let debit = 0n
  let credit = 0n
  for (const line of lines) {
    const units = financeMoneyToMinorUnits({ currency, amount: line.amount })
    if (units <= 0n) throw new GeneralLedgerError('invalid')
    if (line.side === 'debit') debit += units
    else credit += units
  }
  if (debit !== credit || !debit) throw new GeneralLedgerError('unbalanced')
  return debit
}

async function checkedPosting(tx: Prisma.TransactionClient, book: Book, command: Posting,
  closedThrough: string | null) {
  const currency = FinanceCurrencySchema.parse(book.currency)
  const accountIds = [...new Set(command.lines.map(line => line.accountId))]
  const accounts = await tx.financeGeneralLedgerAccount.findMany({ where: { bookId: book.id, id: { in: accountIds } } })
  if (accounts.length !== accountIds.length || accountIds.length < 2) throw new GeneralLedgerError('invalid')
  if (command.kind === 'opening' && (command.date !== dayString(book.opensOn) || command.source
    || accounts.some(account => account.kind === 'income' || account.kind === 'expense'))) throw new GeneralLedgerError('invalid')
  const units = balancedJournalUnits(currency, command.lines)
  return command.source ? preparePostingSources(tx, book, command.source, command.date, units,
    { closedThrough, adjustment: command.kind === 'adjustment' }) : []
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
  db: PrismaClient, actor: AuthorizedActionContext, input: unknown,
  {
    now = new Date(),
    approval,
    entityId,
    entityKey,
  }: { now?: Date; approval?: ApprovalCommit; entityId?: string | null; entityKey?: string | null } = {},
) {
  const { key, command } = GeneralLedgerRequestSchema.parse(input)
  const requirements = generalLedgerRequirements(command)
  const accesses: PreparedFinanceNativeAccess[] = []
  for (const requirement of requirements) accesses.push(await prepareFinanceNativeAccess(db, actor, requirement))
  const { organizationId, teamId, sponsorUserId: actorId } = accesses[0]!
  const scope = { organizationId, teamId }
  const inputHash = createHash('sha256').update(canonicalExecutorJson(JSON.parse(JSON.stringify(command)))).digest('hex')
  try {
    return await db.$transaction(async tx => {
      await lockGeneralLedger(tx, scope)
      const resolvedEntity = await resolveFinanceEntityKey(tx, scope, entityId ?? entityKey)
      const bookScope = { ...scope, entityKey: resolvedEntity.entityKey, entityId: resolvedEntity.entityId }
      if (command.action === 'close' || command.action === 'post' && command.source) {
        await lockGeneralLedgerSources(tx, bookScope)
      }
      for (const access of accesses) await access.lockForCommit(tx)
      for (const access of accesses) await access.consume(tx)
      const finish = async (receipt: GeneralLedgerReceipt, replaying = false) => {
        if (!replaying) await approval?.complete(tx, receipt)
        for (const access of accesses) await access.consume(tx)
        return receipt
      }
      let book = await tx.financeGeneralLedgerBook.findUnique({ where: financeBookKeyWhere(bookScope) })
      if (book) await lockBook(tx, book.id)
      const existing = book && await tx.financeGeneralLedgerOperation.findUnique({
        where: { bookId_key: { bookId: book.id, key } },
      })
      if (existing && (existing.actorId !== actorId || existing.inputHash !== inputHash))
        throw new GeneralLedgerError('conflict')
      await approval?.check(tx, Boolean(existing))
      if (existing) {
        return finish({ key, id: existing.id, sequence: existing.sequence.toString() }, true)
      }
      if (!book) {
        if (command.action !== 'setup') throw new GeneralLedgerError('not_found')
        book = await tx.financeGeneralLedgerBook.create({ data: {
          ...scope,
          entityKey: resolvedEntity.entityKey,
          entityId: resolvedEntity.entityId,
          currency: command.currency,
          opensOn: cashDate(command.opensOn),
        } })
        await lockBook(tx, book.id)
      }
      const bookId = book.id
      const latest = await tx.financeGeneralLedgerOperation.findFirst({ where: { bookId }, orderBy: { sequence: 'desc' } })
      const sequence = (latest?.sequence ?? 0n) + 1n
      if (command.action === 'setup' && latest) throw new GeneralLedgerError('conflict')
      const details = 'date' in command ? { effectiveOn: cashDate(command.date), memo: command.memo } : {}
      let closedThrough: string | null = null
      if ('date' in command) {
        const lastClose = await tx.financeGeneralLedgerOperation.findFirst({ where: { bookId, action: 'close' },
          orderBy: { sequence: 'desc' }, select: { effectiveOn: true } })
        closedThrough = lastClose?.effectiveOn ? dayString(lastClose.effectiveOn) : null
        if (closedThrough && command.date <= closedThrough) throw new GeneralLedgerError('closed')
        if (command.date < dayString(book.opensOn)) throw new GeneralLedgerError('invalid')
      }
      if (command.action === 'close' && (command.expectedThroughSequence !== latest?.sequence.toString()
        || command.date > cashBusinessDate(now, 'UTC'))) throw new GeneralLedgerError('conflict')
      let closeCoverage: z.infer<typeof GeneralLedgerCloseCoverageSchema> | undefined
      if (command.action === 'close') {
        closeCoverage = await readGeneralLedgerCloseCoverage(tx, book, command.date)
        if (closeCoverage.hash !== command.expectedSourceCoverage) throw new GeneralLedgerError('conflict')
      }
      if (command.action === 'account') {
        if (await tx.financeGeneralLedgerAccount.findUnique({ where: { bookId_code: { bookId, code: command.code } } }))
          throw new GeneralLedgerError('conflict')
      }
      const sources = command.action === 'post' ? await checkedPosting(tx, book, command, closedThrough) : []
      const lines = command.action === 'post' ? command.lines : command.action === 'reverse' ? await reversedLines(tx, book, command) : []
      const operation = await tx.financeGeneralLedgerOperation.create({ data: {
        bookId, key, sequence, actorId, inputHash, action: command.action, ...details, closeCoverage,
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
      return finish({ key, id: operation.id, sequence: sequence.toString() })
    }, { timeout: 30000 })
  } finally {
    for (const access of accesses) await access.recheckDelivery(db)
  }
}
