import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { parseFinanceCashStatementEvents } from '@nessie/db'
import {
  FinanceCashStatementEventActionSchema, FINANCE_CASH_PAGE_SIZE,
  type FinanceCashCommand, type FinanceCashQuery, type FinanceCashRow, type FinanceCashStatement,
} from '@nessie/schemas/finance-cash'
import { financeMoneyToMinorUnits, normalizeFinanceMoney } from '../finance-money/index.js'
import { appendBankMatchHistory, readBankMatchHistory } from './bank-match-history.js'
import { bankOriginalFilename } from './bank-original.js'
import { assertCashPeriodOpen, latestClosedCashPeriod, readCashStatementPosition } from './bank-period.js'
import { cashAmount, cashCurrency, cashDate, dayString, FinanceCashError } from './values.js'

type Db = Prisma.TransactionClient
const account = { select: { name: true, currency: true, openedOn: true } } as const
const statementSelect = {
  id: true, endOn: true, closingAmount: true, filename: true, importedAt: true, closed: true,
  bookId: true, accountId: true, revision: true, events: true, account,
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
    const events = parseFinanceCashStatementEvents(statement.events)
      .sort((a, b) => b.sequence - a.sequence)
      .slice(0, 100)
    history = events.map(event => ({
      sequence: event.sequence,
      action: FinanceCashStatementEventActionSchema.parse(event.action),
      at: new Date(event.recordedAt).toISOString(),
      reason: event.reason,
      recordedBalance: amount(new Prisma.Decimal(event.recordedBalance)),
      endDate: dayString(new Date(event.endOn)),
      closingAmount: amount(new Prisma.Decimal(event.closingAmount)),
      previousEndDate: event.previousEndOn ? dayString(new Date(event.previousEndOn)) : null,
      previousClosingAmount: event.previousClosingAmount !== null
        ? amount(new Prisma.Decimal(event.previousClosingAmount))
        : null,
    }))
  }
  const endDate = dayString(endOn)
  return { id, accountId, title: filename ?? endDate, account: statement.account.name, date: endDate, currency,
    amount: amount(closingAmount), statement: { id, endDate, closingAmount: amount(closingAmount),
      recordedBalance: amount(position.recorded), difference: amount(position.difference), revision,
      importedOn: importedAt.toISOString(), filename: filename ?? bankOriginalFilename, closed,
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
      select: { accountId: true, amount: true, bookedOn: true, entries: { select: { id: true }, take: 1 },
        statement: { select: { endOn: true, closed: true } } },
    })
    if (!line) throw new FinanceCashError('not_found')
    if (line.entries.length || line.statement?.closed) return { total: 0, rows: [] }
    const closedUntil = await latestClosedCashPeriod(tx, bookId, line.accountId)
    if (closedUntil && line.bookedOn <= closedUntil) return { total: 0, rows: [] }
    // A single match needs the exact amount; a combination offers every free movement of the same window.
    const where = { bookId, accountId: line.accountId, amount: q.candidateGroup ? undefined : line.amount,
      matchedLineId: null, reversedBy: { is: null },
      ...(text ? { OR: [{ description: text }, { supplier: { name: text } }] } : {}),
      bookedOn: { gt: closedUntil ?? undefined, lte: line.statement?.endOn } }
    const entries = await tx.financeCashEntry.findMany({ where, ...page,
      include: { account, supplier: { select: { name: true } } },
      orderBy: [{ bookedOn: 'desc' }, { id: 'asc' }] })
    return { total: await tx.financeCashEntry.count({ where }), rows: entries.map(entry => ({
      id: entry.id, title: entry.description, account: entry.account.name, accountId: entry.accountId,
      reference: entry.supplier?.name,
      date: dayString(entry.bookedOn), amount: cashAmount(cashCurrency(entry.account.currency), entry.amount),
      currency: cashCurrency(entry.account.currency),
    })) }
  }
  const where = {
    bookId, accountId: q.accountId, id: q.lineId, statementId: q.statementId,
    entries: q.statementView === 'matched' ? { some: {} } : q.statementView === 'unmatched' ? { none: {} } : undefined,
    bookedOn: q.since || q.until
      ? { gte: q.since ? cashDate(q.since) : undefined, lte: q.until ? cashDate(q.until) : undefined } : undefined,
    ...(text ? { OR: [{ description: text }, { externalId: text }, { account: { name: text } }] } : {}),
  }
  const items = await tx.financeCashStatementLine.findMany({ where, ...page, orderBy: [{ bookedOn: 'desc' }, { id: 'asc' }],
    include: { account, entries: { select: { id: true, description: true, bookedOn: true, amount: true },
      orderBy: [{ bookedOn: 'asc' }, { transferFeeForId: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }] },
    statement: { select: { id: true, filename: true, endOn: true } } } })
  const rows: FinanceCashRow[] = []
  for (const line of items) {
    const currency = cashCurrency(line.account.currency)
    const closedUntil = q.lineId ? await latestClosedCashPeriod(tx, bookId, line.accountId) : null
    rows.push({ id: line.id, title: line.description, date: dayString(line.bookedOn), account: line.account.name,
      accountId: line.accountId, reference: line.externalId, matched: line.entries.length > 0,
      currency, amount: cashAmount(currency, line.amount),
      locked: Boolean(closedUntil &&
        (line.bookedOn <= closedUntil || line.entries.some(entry => entry.bookedOn <= closedUntil))),
      source: line.statement && line.sourceRow !== null ? {
        statementId: line.statement.id, filename: line.statement.filename,
        endDate: dayString(line.statement.endOn), row: line.sourceRow,
      } : undefined,
      matchHistory: q.lineHistoryPage ? await readBankMatchHistory(tx, line.id, q.lineHistoryPage) : undefined,
      matchedEntries: line.entries.length ? line.entries.map(entry => ({ id: entry.id, description: entry.description,
        date: dayString(entry.bookedOn), amount: cashAmount(currency, entry.amount) })) : undefined,
    })
  }
  return { total: await tx.financeCashStatementLine.count({ where }), rows }
}

const sameEntries = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && [...left].sort().join() === [...right].sort().join()
const linked = (id: string | null) => id ? [id] : []

const matchEntry = { id: true, description: true, bookedOn: true, amount: true } as const

/** The current line and exact movements allowed by the same rules as the match writer. */
export async function checkBankLineMatch(tx: Db, bookId: string,
  command: Extract<FinanceCashCommand, { action: 'match' | 'matchGroup' }>) {
  const { lineId } = command
  const entryIds = command.action === 'match' ? linked(command.entryId) : command.entryIds
  const expected = command.action === 'match' ? linked(command.expectedEntryId) : command.expectedEntryIds
  const line = await tx.financeCashStatementLine.findFirst({ where: { bookId, id: lineId },
    include: { statement: { select: { endOn: true, closed: true } },
      account, entries: { select: matchEntry, orderBy: { id: 'asc' } },
      matchHistory: { take: 1, orderBy: { id: 'desc' }, select: { key: true } } } })
  if (!line) throw new FinanceCashError('not_found')
  const { accountId } = line
  const previous = line.entries.map(entry => entry.id)
  if (!sameEntries(previous, expected)) throw new FinanceCashError('conflict')
  if (line.statement?.closed) throw new FinanceCashError('closed_period')
  await assertCashPeriodOpen(tx, bookId, accountId, line.bookedOn)
  for (const entry of line.entries) await assertCashPeriodOpen(tx, bookId, accountId, entry.bookedOn)
  const entries = entryIds.length ? await tx.financeCashEntry.findMany({
    where: { bookId, accountId, id: { in: entryIds } },
    orderBy: { id: 'asc' },
    select: { ...matchEntry, matchedLineId: true, reversedBy: { select: { id: true } } } }) : []
  if (entries.length !== entryIds.length) throw new FinanceCashError('not_found')
  if (entries.length) {
    const currency = cashCurrency(line.account.currency)
    const units = (amount: Prisma.Decimal) =>
      financeMoneyToMinorUnits({ currency, amount: cashAmount(currency, amount) })
    let total = 0n
    for (const entry of entries) {
      if (entry.reversedBy) throw new FinanceCashError('reversed_entry')
      await assertCashPeriodOpen(tx, bookId, accountId, entry.bookedOn)
      if ((line.statement && entry.bookedOn > line.statement.endOn)
        || (entry.matchedLineId && entry.matchedLineId !== line.id)) throw new FinanceCashError('conflict')
      total += units(entry.amount)
    }
    if (total !== units(line.amount)) throw new FinanceCashError('conflict')
  }
  return { line, entries, previous, entryIds, changed: !sameEntries(previous, entryIds) }
}

/** A movement settles at most one line. The group and its history share the caller's transaction. */
export async function matchCashLine(tx: Db, bookId: string,
  command: Extract<FinanceCashCommand, { action: 'match' | 'matchGroup' }>, actorId: string, key: string) {
  const { line: { id: lineId, accountId }, previous, entryIds, changed } = await checkBankLineMatch(tx, bookId, command)
  if (!changed) return lineId
  await tx.financeCashEntry.updateMany({ where: { bookId, accountId, matchedLineId: lineId, id: { notIn: entryIds } },
    data: { matchedLineId: null } })
  const added = entryIds.filter(id => !previous.includes(id))
  const claimed = await tx.financeCashEntry.updateMany({
    where: { bookId, accountId, id: { in: added }, matchedLineId: null }, data: { matchedLineId: lineId } })
  if (claimed.count !== added.length) throw new FinanceCashError('conflict')
  await appendBankMatchHistory(tx, { bookId, lineId, actorId, key, previousEntryIds: previous, entryIds })
  return lineId
}

type StatementDecision = Extract<FinanceCashCommand,
  { action: 'statementClose' | 'statementReopen' | 'statementCorrect' }>

/** Every rule a statement decision must satisfy now, and what it would record. Reads only. */
export async function checkStatementChange(tx: Db, bookId: string, command: StatementDecision) {
  const statement = await tx.financeCashStatement.findFirst({ where: { id: command.statementId, bookId },
    select: statementSelect })
  if (!statement) throw new FinanceCashError('not_found')
  const { id, accountId, endOn, closingAmount, revision } = statement
  const close = command.action === 'statementClose'
  const reopen = command.action === 'statementReopen'
  if (revision !== command.expectedRevision || statement.closed !== reopen) throw new FinanceCashError('conflict')
  const closedUntil = await latestClosedCashPeriod(tx, bookId, accountId)
  if (closedUntil && (reopen ? endOn < closedUntil : endOn <= closedUntil)) throw new FinanceCashError('closed_period')
  const corrected = command.action === 'statementCorrect'
  const nextEndOn = corrected ? cashDate(command.endDate) : endOn
  const nextClosing = corrected ? new Prisma.Decimal(normalizeFinanceMoney({
    currency: cashCurrency(statement.account.currency), amount: command.closingAmount,
  }).amount) : closingAmount
  if (corrected) {
    if (nextEndOn < statement.account.openedOn || (closedUntil && nextEndOn <= closedUntil)) throw new FinanceCashError('invalid')
    if (nextEndOn.valueOf() === endOn.valueOf() && nextClosing.equals(closingAmount)) throw new FinanceCashError('invalid')
    if (await tx.financeCashStatementLine.findFirst({ where: { statementId: id,
      OR: [{ bookedOn: { gt: nextEndOn } }, { entries: { some: { bookedOn: { gt: nextEndOn } } } }],
    }, select: { id: true } })) throw new FinanceCashError('conflict')
  }
  const position = await readCashStatementPosition(tx, bookId, accountId, nextEndOn, nextClosing)
  if (close && (position.unmatched || position.unmatchedEntries || !position.difference.isZero()))
    throw new FinanceCashError('conflict')
  return { statement, nextEndOn, nextClosing, position }
}

export async function changeBankStatement(tx: Db, bookId: string, actorId: string, command: StatementDecision) {
  const { statement, nextEndOn, nextClosing, position } = await checkStatementChange(tx, bookId, command)
  const { id, endOn, closingAmount, revision } = statement
  const close = command.action === 'statementClose'
  const correct = command.action === 'statementCorrect'
  const nextEvents = [
    ...parseFinanceCashStatementEvents(statement.events),
    {
      id: randomUUID(),
      sequence: revision + 1,
      action: correct ? 'corrected' : close ? 'closed' : 'reopened',
      reason: close ? null : (command.reason ?? null),
      endOn: dayString(nextEndOn),
      closingAmount: nextClosing.toString(),
      previousEndOn: correct ? dayString(endOn) : null,
      previousClosingAmount: correct ? closingAmount.toString() : null,
      recordedBalance: position.recorded.toString(),
      actorId,
      recordedAt: new Date().toISOString(),
    },
  ]
  await tx.financeCashStatement.update({ where: { id }, data: {
    revision: revision + 1, closed: close, endOn: nextEndOn, closingAmount: nextClosing,
    events: nextEvents as unknown as Prisma.InputJsonValue,
  } })
  return id
}
