import { Prisma } from '@prisma/client'
import { parseCsv } from '@nessie/spreadsheet/csv-parser'
import {
  FinanceCashStatementLineSchema, FINANCE_STATEMENT_MAX_BYTES, FINANCE_STATEMENT_MAX_ROWS,
  type FinanceCashStatementInput, type FinanceCashStatementReview, type FinanceCashCommand,
} from '@nessie/schemas/finance-cash'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { cashAmount, cashCurrency, cashDate, dayString, entryAmount, FinanceCashError } from './values.js'
import { latestClosedCashPeriod } from './bank-period.js'
import { bankOriginalFilename, bankStatementContentHash, type AttachBankOriginal } from './bank-original.js'

type Db = Prisma.TransactionClient
type Row = FinanceCashStatementReview['rows'][number]
type Issue = FinanceCashStatementReview['issues'][number]
const headerFields = ['reference', 'date', 'description', 'amount'] as const
type Column = typeof headerFields[number]

export async function loadStatementAccount(tx: Db, bookId: string, accountId: string) {
  const account = await tx.financeCashAccount.findFirst({ where: { bookId, id: accountId } })
  if (!account) throw new FinanceCashError('not_found')
  return account
}

function parseOriginal(bytes: Uint8Array): { issues: Issue[]; raw: string[][] } {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (text.includes('\0')) throw new SyntaxError()
    const [header = [], ...body] = parseCsv(text, { strict: true })
    const columns = header.map(value => value.trim().toLowerCase())
    if (columns.length !== headerFields.length || headerFields.some(field => !columns.includes(field)))
      return { issues: [{ code: 'header' }], raw: [] }
    if (body.length > FINANCE_STATEMENT_MAX_ROWS) return { issues: [{ code: 'rowLimit' }], raw: [] }
    return { issues: [], raw: [columns, ...body] }
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error
    return { issues: [{ code: 'syntax' }], raw: [] }
  }
}

export async function inspectBankSource(tx: Db, bookId: string, input: FinanceCashStatementInput) {
  const { accountId, endDate, filename, original } = input
  const account = await loadStatementAccount(tx, bookId, accountId)
  const currency = cashCurrency(account.currency)
  const bytes = Buffer.from(original, 'base64')
  if (!bytes.length || bytes.length > FINANCE_STATEMENT_MAX_BYTES || bytes.toString('base64') !== original
    || (filename !== null && (!/\.csv$/i.test(filename) || /[\\/\u0000-\u001f\u007f]/.test(filename))))
    throw new FinanceCashError('invalid')
  const { issues, raw } = parseOriginal(bytes)
  // A header without lines records a period with no bank activity.
  const empty = raw.length > 0 && !raw.slice(1).some(cells => cells.some(cell => cell.trim()))
  // Such a file is byte-identical from one quiet period to the next, so its identity includes the end date.
  const hash = bankStatementContentHash(bytes, empty ? endDate : undefined)
  const rows: Row[] = []
  const existing = await tx.financeCashStatement.findUnique({ where: {
    accountId_contentHash: { accountId, contentHash: hash },
  }, select: { id: true, endOn: true, closingAmount: true } })
  if (!existing && account.archivedAt) throw new FinanceCashError('account_archived')
  const endOn = existing?.endOn ?? cashDate(endDate)
  let closing: string | undefined
  try { closing = existing ? cashAmount(currency, existing.closingAmount)
    : normalizeFinanceMoney({ currency, amount: input.closingAmount }).amount }
  catch { issues.push({ code: 'closingAmount' }) }
  const closedUntil = await latestClosedCashPeriod(tx, bookId, accountId)
  if (!existing && ((closedUntil && endOn <= closedUntil) || endOn < account.openedOn)) issues.push({ code: 'endDate' })
  if (empty && !existing) {
    const onThisDate = { bookId, accountId, endOn }
    const sameEnd = await tx.financeCashStatement.findFirst({ where: onThisDate, select: { id: true } })
    const previous = await tx.financeCashStatement.findFirst({ where: { bookId, accountId, endOn: { lt: endOn } },
      orderBy: [{ endOn: 'desc' }, { importedAt: 'desc' }], select: { closingAmount: true } })
    if (sameEnd) issues.push({ code: 'samePeriod' })
    // With no lines, the bank balance cannot have moved since the statement before it, or since the account opened.
    else if (closing !== undefined && !(previous?.closingAmount ?? account.opening).equals(closing))
      issues.push({ code: 'emptyBalance' })
  }
  const [columns = [], ...body] = raw
  const cell = (cells: string[], name: Column) => cells[columns.indexOf(name)]?.trim()
  for (const [index, cells] of body.entries()) {
    if (cells.length === 1 && !cells[0]?.trim()) continue
    const row = index + 2 // Logical CSV row, including the header. Quoted line breaks stay in the same row.
    const parsed = FinanceCashStatementLineSchema.safeParse({
      externalId: cell(cells, 'reference'), description: cell(cells, 'description'),
      date: cell(cells, 'date'), amount: cell(cells, 'amount')?.replace(/^\+/, ''),
    })
    if (cells.length !== columns.length || !parsed.success) {
      const paths = parsed.success ? [] : parsed.error.issues.map(issue => issue.path[0])
      issues.push({ row, code: cells.length !== columns.length ? 'rowFields'
        : paths.includes('date') ? 'rowDate' : paths.includes('amount') ? 'rowAmount' : 'rowFields' })
      continue
    }
    const candidate = parsed.data
    const bookedOn = cashDate(candidate.date)
    if (bookedOn < account.openedOn || bookedOn > endOn) {
      issues.push({ row, code: 'rowDate' })
      continue
    }
    try { rows.push({ row, ...candidate, amount: entryAmount(currency, candidate.amount), duplicate: false }) }
    catch { issues.push({ row, code: 'rowAmount' }) }
  }
  const saved = await tx.financeCashStatementLine.findMany({ where: {
    bookId, accountId, externalId: { in: rows.map(row => row.externalId) },
  }, select: { id: true, externalId: true, description: true, bookedOn: true, amount: true, statementId: true } })
  const earlier = new Map(saved.map(line => [line.externalId, {
    date: dayString(line.bookedOn), description: line.description, amount: line.amount,
    statementId: line.statementId, id: line.id,
  }]))
  const adopt = new Map<string, string>()
  for (const row of rows) {
    const previous = earlier.get(row.externalId)
    if (previous && (row.date !== previous.date || row.description !== previous.description
      || !previous.amount.equals(row.amount))) {
      issues.push({ row: row.row, code: 'referenceConflict' })
    } else if (!existing && closedUntil && cashDate(row.date) <= closedUntil) {
      if (previous) row.duplicate = true
      else issues.push({ row: row.row, code: 'rowDate' })
    } else if (previous) {
      if (previous.id && !previous.statementId && !adopt.has(row.externalId))
        adopt.set(row.externalId, previous.id)
      else row.duplicate = true
    }
    if (!previous) earlier.set(row.externalId, { ...row, amount: new Prisma.Decimal(row.amount), statementId: null, id: '' })
  }
  return { review: { accountId, currency, existingId: existing?.id ?? null, rows, issues },
    adopt, bytes, hash, closing, endOn }
}

export async function importBankSource(tx: Db, bookId: string, actorId: string, input: FinanceCashStatementInput,
  attachOriginal: AttachBankOriginal) {
  const { review, adopt, bytes, hash, closing, endOn } = await inspectBankSource(tx, bookId, input)
  if (review.issues.length || closing === undefined) throw new FinanceCashError('invalid')
  if (review.existingId) return review.existingId
  const { accountId, filename } = input
  const incoming = review.rows.filter(row => !row.duplicate)
  // A file whose every line is already saved adds nothing; only a file without any lines records a quiet period.
  if (!incoming.length && review.rows.length) throw new FinanceCashError('conflict')
  const statement = await tx.financeCashStatement.create({ data: {
    bookId, accountId, filename, contentHash: hash, endOn,
    originalAttachmentId: attachOriginal(bytes, filename ?? bankOriginalFilename),
    closingAmount: closing, importedBy: actorId,
  }, select: { id: true } })
  const data = incoming.map(row => ({ row, existing: adopt.get(row.externalId), source: {
    statementId: statement.id, sourceRow: row.row,
  } }))
  await tx.financeCashStatementLine.createMany({ data: data.filter(item => !item.existing).map(({ row, source }) => ({
    ...source, bookId, accountId, amount: row.amount, bookedOn: cashDate(row.date),
    description: row.description, externalId: row.externalId,
  })) })
  for (const { existing, source } of data) if (existing) {
    await tx.financeCashStatementLine.update({ where: { id: existing }, data: source })
  }
  return statement.id
}

// Older clients can still import normalized rows. The original file cannot be recovered for those rows.
export async function importLegacyBankLines(tx: Db, bookId: string,
  { accountId, lines }: Extract<FinanceCashCommand, { action: 'import' }>) {
  const account = await loadStatementAccount(tx, bookId, accountId)
  const closedUntil = await latestClosedCashPeriod(tx, bookId, accountId)
  for (const line of lines) {
    const bookedOn = cashDate(line.date)
    const amount = entryAmount(account.currency, line.amount)
    if (bookedOn < account.openedOn) throw new FinanceCashError('invalid')
    const prior = await tx.financeCashStatementLine.findUnique({
      where: { accountId_externalId: { accountId, externalId: line.externalId } },
    })
    if (prior) {
      if (!prior.amount.equals(amount) || dayString(prior.bookedOn) !== line.date
        || prior.description !== line.description) throw new FinanceCashError('conflict')
    } else {
      if (account.archivedAt) throw new FinanceCashError('account_archived')
      if (closedUntil && bookedOn <= closedUntil) throw new FinanceCashError('closed_period')
      await tx.financeCashStatementLine.create({ data: { accountId, bookId, amount, bookedOn,
        description: line.description, externalId: line.externalId } })
    }
  }
  return accountId
}
