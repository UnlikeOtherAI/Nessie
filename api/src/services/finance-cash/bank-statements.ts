import { Prisma } from '@prisma/client'
import {
  FinanceCashStatementEventActionSchema, FINANCE_CASH_PAGE_SIZE,
  type FinanceCashCommand, type FinanceCashQuery, type FinanceCashRow, type FinanceCashStatement,
} from '@nessie/schemas/finance-cash'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { appendBankMatchHistory, readBankMatchHistory } from './bank-match-history.js'
import { assertCashPeriodOpen, latestClosedCashPeriod, readCashStatementPosition } from './bank-period.js'
import { cashAmount, cashCurrency, cashDate, dayString, FinanceCashError } from './values.js'

type Db = Prisma.TransactionClient
const account = { select: { name: true, currency: true, openedOn: true } } as const
const statementSelect = {
  id: true, endOn: true, closingAmount: true, filename: true, importedAt: true, closed: true,
  bookId: true, accountId: true, revision: true, account,
} satisfies Prisma.FinanceCashStatementSelect
type Statement = Prisma.FinanceCashStatementGetPayload<{ select: typeof statementSelect }>

async function statementRow(tx: Db, statement: Statement, detail: boolean): Promise<FinanceCashRow> {
  const { id, bookId, accountId, endOn, closingAmount, closed, filename, importedAt, revision } = statement
  const currency = cashCurrency(statement.account.currency)
  const amount = (value: Prisma.Decimal) => cashAmount(currency, value)
  const [position, closedUntil] = await Promise.all([
    readCashStatementPosition(tx, bookId, accountId, endOn, closingAmount),
    latestClosedCashPeriod(tx, bookId, accountId),
  ])
  const canClose = !closed && (!closedUntil || endOn > closedUntil)
    && position.unmatched === 0 && position.unmatchedEntries === 0 && position.difference.isZero()
  let history: FinanceCashStatement['history']
  if (detail) {
    const events = await tx.financeCashStatementEvent.findMany({ where: { statementId: id },
      select: { sequence: true, action: true, reason: true, recordedBalance: true, recordedAt: true,
        endOn: true, closingAmount: true, previousEndOn: true, previousClosingAmount: true },
      orderBy: { sequence: 'desc' }, take: 100,
    })
    history = events.map(event => ({
      sequence: event.sequence,
      action: FinanceCashStatementEventActionSchema.parse(event.action),
      at: event.recordedAt.toISOString(), reason: event.reason, recordedBalance: amount(event.recordedBalance),
      endDate: dayString(event.endOn), closingAmount: amount(event.closingAmount),
      previousEndDate: event.previousEndOn ? dayString(event.previousEndOn) : null,
      previousClosingAmount: event.previousClosingAmount ? amount(event.previousClosingAmount) : null,
    }))
  }
  const endDate = dayString(endOn)
  return { id, accountId, title: filename ?? endDate, account: statement.account.name, date: endDate, currency,
    amount: amount(closingAmount), statement: { id, endDate, closingAmount: amount(closingAmount),
      recordedBalance: amount(position.recorded), difference: amount(position.difference), revision,
      importedOn: importedAt.toISOString(), filename, closed,
      unmatched: position.unmatched, unmatchedEntries: position.unmatchedEntries,
      canClose, canReopen: closed && closedUntil?.valueOf() === endOn.valueOf(), history,
    } }
}

export async function readBankReconciliation(tx: Db, bookId: string, q: FinanceCashQuery) {
  const page = { skip: (q.page - 1) * FINANCE_CASH_PAGE_SIZE, take: FINANCE_CASH_PAGE_SIZE }
  const text = q.search ? { contains: q.search, mode: 'insensitive' as const } : undefined
  if (q.statementView === 'statements') {
    const where = { bookId, id: q.statementId, accountId: q.accountId,
      ...(text ? { OR: [{ filename: text }, { account: { name: text } }] } : {}) }
    const items = await tx.financeCashStatement.findMany({ where, ...page, select: statementSelect,
      orderBy: [{ endOn: 'desc' }, { id: 'asc' }] })
    return { total: await tx.financeCashStatement.count({ where }),
      rows: await Promise.all(items.map(statement => statementRow(tx, statement, Boolean(q.statementId)))) }
  }
  if (q.candidateFor) {
    const line = await tx.financeCashStatementLine.findFirst({ where: { id: q.candidateFor, bookId },
      select: { accountId: true, amount: true, bookedOn: true, entryId: true,
        statement: { select: { endOn: true, closed: true } } },
    })
    if (!line) throw new FinanceCashError('not_found')
    if (line.entryId || line.statement?.closed) return { total: 0, rows: [] }
    const closedUntil = await latestClosedCashPeriod(tx, bookId, line.accountId)
    if (closedUntil && line.bookedOn <= closedUntil) return { total: 0, rows: [] }
    const where = { bookId, accountId: line.accountId, amount: line.amount,
      matchedLine: { is: null }, reversedBy: { is: null },
      description: text, bookedOn: { gt: closedUntil ?? undefined, lte: line.statement?.endOn } }
    const entries = await tx.financeCashEntry.findMany({ where, ...page, include: { account },
      orderBy: [{ bookedOn: 'desc' }, { id: 'asc' }] })
    return { total: await tx.financeCashEntry.count({ where }), rows: entries.map(entry => ({
      id: entry.id, title: entry.description, account: entry.account.name, accountId: entry.accountId,
      date: dayString(entry.bookedOn), amount: cashAmount(cashCurrency(entry.account.currency), entry.amount),
      currency: cashCurrency(entry.account.currency),
    })) }
  }
  const where = {
    bookId, accountId: q.accountId, id: q.lineId, statementId: q.statementId,
    entryId: q.statementView === 'matched' ? { not: null } : q.statementView === 'unmatched' ? null : undefined,
    bookedOn: q.since || q.until
      ? { gte: q.since ? cashDate(q.since) : undefined, lte: q.until ? cashDate(q.until) : undefined } : undefined,
    ...(text ? { OR: [{ description: text }, { externalId: text }, { account: { name: text } }] } : {}),
  }
  const items = await tx.financeCashStatementLine.findMany({ where, ...page, orderBy: [{ bookedOn: 'desc' }, { id: 'asc' }],
    include: { account, entry: { select: { id: true, description: true, bookedOn: true } },
      statement: { select: { id: true, filename: true, endOn: true } } } })
  const rows: FinanceCashRow[] = []
  for (const line of items) {
    const currency = cashCurrency(line.account.currency)
    const closedUntil = q.lineId ? await latestClosedCashPeriod(tx, bookId, line.accountId) : null
    rows.push({ id: line.id, title: line.description, date: dayString(line.bookedOn), account: line.account.name,
      accountId: line.accountId, entryId: line.entryId, reference: line.externalId, matched: Boolean(line.entryId),
      currency, amount: cashAmount(currency, line.amount),
      locked: Boolean(closedUntil &&
        (line.bookedOn <= closedUntil || (line.entry && line.entry.bookedOn <= closedUntil))),
      source: line.statement && line.sourceRow !== null ? {
        statementId: line.statement.id, filename: line.statement.filename,
        endDate: dayString(line.statement.endOn), row: line.sourceRow,
      } : undefined,
      matchHistory: q.lineHistoryPage ? await readBankMatchHistory(tx, line.id, q.lineHistoryPage) : undefined,
      matchedEntry: line.entry
        ? { id: line.entry.id, description: line.entry.description, date: dayString(line.entry.bookedOn) }
        : undefined,
    })
  }
  return { total: await tx.financeCashStatementLine.count({ where }), rows }
}

export async function matchCashLine(tx: Db, bookId: string,
  { lineId, entryId, expectedEntryId }: Extract<FinanceCashCommand, { action: 'match' }>, actorId: string, key: string) {
  const line = await tx.financeCashStatementLine.findFirst({ where: { bookId, id: lineId },
    include: { statement: { select: { endOn: true, closed: true } }, entry: { select: { bookedOn: true } } } })
  if (!line) throw new FinanceCashError('not_found')
  if (line.entryId !== expectedEntryId) throw new FinanceCashError('conflict')
  if (line.statement?.closed) throw new FinanceCashError('closed_period')
  await assertCashPeriodOpen(tx, bookId, line.accountId, line.bookedOn)
  if (line.entry) await assertCashPeriodOpen(tx, bookId, line.accountId, line.entry.bookedOn)
  if (entryId) {
    const entry = await tx.financeCashEntry.findFirst({ where: { bookId, id: entryId, accountId: line.accountId },
      include: { matchedLine: { select: { id: true } }, reversedBy: { select: { id: true } } } })
    if (!entry) throw new FinanceCashError('not_found')
    if (entry.reversedBy) throw new FinanceCashError('reversed_entry')
    await assertCashPeriodOpen(tx, bookId, line.accountId, entry.bookedOn)
    if (!entry.amount.equals(line.amount) || (line.statement && entry.bookedOn > line.statement.endOn)
      || (entry.matchedLine && entry.matchedLine.id !== line.id)) throw new FinanceCashError('conflict')
  }
  await tx.financeCashStatementLine.update({ where: { id: lineId }, data: { entryId } })
  await appendBankMatchHistory(tx, { bookId, lineId, actorId, key,
    previousEntryIds: line.entryId ? [line.entryId] : [], entryIds: entryId ? [entryId] : [] })
  return lineId
}

export async function changeBankStatement(tx: Db, bookId: string, actorId: string,
  command: Extract<FinanceCashCommand, { action: 'statementClose' | 'statementReopen' | 'statementCorrect' }>) {
  const statement = await tx.financeCashStatement.findFirst({ where: { id: command.statementId, bookId },
    select: statementSelect })
  if (!statement) throw new FinanceCashError('not_found')
  const { id, accountId, endOn, closingAmount, revision } = statement
  const close = command.action === 'statementClose'
  const correct = command.action === 'statementCorrect'
  const reopen = command.action === 'statementReopen'
  if (revision !== command.expectedRevision || statement.closed !== reopen) throw new FinanceCashError('conflict')
  const closedUntil = await latestClosedCashPeriod(tx, bookId, accountId)
  if (closedUntil && (reopen ? endOn < closedUntil : endOn <= closedUntil)) throw new FinanceCashError('closed_period')
  const nextEndOn = correct ? cashDate(command.endDate) : endOn
  const nextClosing = correct ? new Prisma.Decimal(normalizeFinanceMoney({
    currency: cashCurrency(statement.account.currency), amount: command.closingAmount,
  }).amount) : closingAmount
  if (correct) {
    if (nextEndOn < statement.account.openedOn || (closedUntil && nextEndOn <= closedUntil)) throw new FinanceCashError('invalid')
    if (nextEndOn.valueOf() === endOn.valueOf() && nextClosing.equals(closingAmount)) throw new FinanceCashError('invalid')
    if (await tx.financeCashStatementLine.findFirst({ where: { statementId: id,
      OR: [{ bookedOn: { gt: nextEndOn } }, { entry: { bookedOn: { gt: nextEndOn } } }],
    }, select: { id: true } })) throw new FinanceCashError('conflict')
  }
  const position = await readCashStatementPosition(tx, bookId, accountId, nextEndOn, nextClosing)
  if (close && (position.unmatched || position.unmatchedEntries || !position.difference.isZero()))
    throw new FinanceCashError('conflict')
  await tx.financeCashStatement.update({ where: { id }, data: {
    revision: revision + 1, closed: close, endOn: nextEndOn, closingAmount: nextClosing,
  } })
  await tx.financeCashStatementEvent.create({ data: { statementId: id, sequence: revision + 1,
    action: correct ? 'corrected' : close ? 'closed' : 'reopened', reason: close ? null : command.reason,
    endOn: nextEndOn, closingAmount: nextClosing, previousEndOn: correct ? endOn : null,
    previousClosingAmount: correct ? closingAmount : null, recordedBalance: position.recorded, actorId,
  } })
  return id
}
