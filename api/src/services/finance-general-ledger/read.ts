import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { cashBusinessDate, cashDate, dayString } from '@nessie/schemas/finance-cash'
import { GeneralLedgerCloseReviewSchema, GeneralLedgerHistorySchema, GeneralLedgerJournalSchema,
  GeneralLedgerWorkspaceSchema, type GeneralLedgerHistoryQuery } from '@nessie/schemas/finance-general-ledger'
import { canUseFinanceCashAction } from '../finance-cash/service.js'
import { GeneralLedgerError } from './errors.js'
import type { GeneralLedgerScope } from './report.js'
import { canReadGeneralLedgerCloseSources, readGeneralLedgerCloseCoverage } from './sources.js'
import { financeBookKeyWhere, resolveFinanceEntityKey } from '../finance-entities/scope.js'

const historyPage = 50
const scopedBook = async (tx: Prisma.TransactionClient, scope: GeneralLedgerScope) => {
  const resolved = await resolveFinanceEntityKey(tx, scope, scope.entityId ?? scope.entityKey)
  return tx.financeGeneralLedgerBook.findUnique({
    where: financeBookKeyWhere({
      organizationId: scope.organizationId, teamId: scope.teamId, entityKey: resolved.entityKey,
    }),
  })
}
const accountSelect = { id: true, code: true, name: true, kind: true } as const
const latestOperation = (tx: Prisma.TransactionClient, bookId: string) => tx.financeGeneralLedgerOperation.findFirst({
  where: { bookId }, orderBy: { sequence: 'desc' }, select: { sequence: true },
})

export async function readGeneralLedgerWorkspace(
  db: PrismaClient, actor: AuthorizedActionContext, scope: GeneralLedgerScope,
) {
  const [canWrite, canClose] = actor.actionContext.agentCredentialId ? [false, false] : await Promise.all([
    canUseFinanceCashAction(db, actor, 'create'),
    canUseFinanceCashAction(db, actor, 'link').then(canLink => canLink && canReadGeneralLedgerCloseSources(db, actor)),
  ])
  return db.$transaction(async tx => {
    const book = await scopedBook(tx, scope)
    const page = {
      organizationId: scope.organizationId, teamId: scope.teamId,
      canWrite, canClose, today: cashBusinessDate(new Date(), 'UTC'),
    }
    if (!book) return GeneralLedgerWorkspaceSchema.parse({ ...page, book: null, accounts: [] })
    const [latest, close, accounts] = await Promise.all([
      latestOperation(tx, book.id),
      tx.financeGeneralLedgerOperation.findFirst({ where: { bookId: book.id, action: 'close' },
        orderBy: { sequence: 'desc' }, select: { effectiveOn: true } }),
      tx.financeGeneralLedgerAccount.findMany({ where: { bookId: book.id }, select: accountSelect, orderBy: { code: 'asc' } }),
    ])
    if (!latest) throw new GeneralLedgerError('not_found')
    return GeneralLedgerWorkspaceSchema.parse({ ...page, accounts, book: {
      id: book.id, currency: book.currency, opensOn: dayString(book.opensOn),
      throughSequence: latest.sequence.toString(),
      closedThrough: close?.effectiveOn ? dayString(close.effectiveOn) : null,
    } })
  }, { isolationLevel: 'RepeatableRead' })
}

function auditEntry(row: { id: string; sequence: bigint; actorId: string; recordedAt: Date; action: string;
  journalKind: string | null; effectiveOn: Date | null; memo: string | null; reversesId: string | null;
  closeCoverage: Prisma.JsonValue }, includeCloseCoverage = false) {
  const { id, sequence, actorId, recordedAt, action, journalKind, effectiveOn, memo, reversesId, closeCoverage } = row
  return { id, sequence: sequence.toString(), actorId, recordedAt: recordedAt.toISOString(), action, journalKind,
    date: effectiveOn && dayString(effectiveOn), memo, reversesId,
    closeCoverage: includeCloseCoverage ? closeCoverage : null }
}

export async function readGeneralLedgerCloseReview(tx: Prisma.TransactionClient, scope: GeneralLedgerScope,
  until: string) {
  const book = await scopedBook(tx, scope)
  if (!book) throw new GeneralLedgerError('not_found')
  return GeneralLedgerCloseReviewSchema.parse({
    organizationId: scope.organizationId, teamId: scope.teamId,
    ...await readGeneralLedgerCloseCoverage(tx, book, until),
  })
}

export async function readGeneralLedgerHistory(tx: Prisma.TransactionClient, scope: GeneralLedgerScope,
  { accountId, from, until, before, throughSequence }: GeneralLedgerHistoryQuery, includeCloseCoverage = false) {
  const book = await scopedBook(tx, scope)
  if (!book) throw new GeneralLedgerError('not_found')
  const latest = await latestOperation(tx, book.id)
  const sequence = throughSequence ? BigInt(throughSequence) : latest?.sequence
  if (!latest || !sequence || sequence > latest.sequence) throw new GeneralLedgerError('invalid')
  if (accountId && !await tx.financeGeneralLedgerAccount.findFirst({ where: {
    id: accountId, bookId: book.id, operation: { sequence: { lte: sequence } },
  }, select: { id: true } })) throw new GeneralLedgerError('not_found')
  const where: Prisma.FinanceGeneralLedgerOperationWhereInput = {
    bookId: book.id, sequence: { lte: sequence, lt: before ? BigInt(before) : undefined },
    ...(accountId && { lines: { some: { accountId } } }),
    ...(from || until ? { effectiveOn: { gte: from ? cashDate(from) : undefined,
      lte: until ? cashDate(until) : undefined } } : {}),
  }
  const rows = await tx.financeGeneralLedgerOperation.findMany({ where, orderBy: { sequence: 'desc' },
    include: { account: { select: accountSelect } }, take: historyPage + 1 })
  const result = rows.slice(0, historyPage)
  return GeneralLedgerHistorySchema.parse({
    organizationId: scope.organizationId, teamId: scope.teamId, throughSequence: sequence.toString(),
    rows: result.map(row => ({ ...auditEntry(row, includeCloseCoverage), account: row.account })),
    next: rows.length > historyPage ? result.at(-1)!.sequence.toString() : null,
  })
}

export async function readGeneralLedgerJournal(tx: Prisma.TransactionClient, scope: GeneralLedgerScope, id: string,
  throughSequence?: string) {
  const book = await scopedBook(tx, scope)
  if (!book) throw new GeneralLedgerError('not_found')
  const sequence = throughSequence ? BigInt(throughSequence) : undefined
  if (sequence !== undefined) {
    const latest = await latestOperation(tx, book.id)
    if (!latest || sequence > latest.sequence) throw new GeneralLedgerError('invalid')
  }
  const row = await tx.financeGeneralLedgerOperation.findFirst({ where: { id, bookId: book.id, action: { in: ['post', 'reverse'] } },
    include: { reversal: { select: { id: true, sequence: true } },
      sources: { select: { kind: true, sourceId: true, evidence: true }, orderBy: [{ kind: 'asc' }, { sourceId: 'asc' }] },
      lines: { orderBy: { position: 'asc' }, include: { account: { select: accountSelect } } } },
  })
  if (!row || sequence !== undefined && row.sequence > sequence) throw new GeneralLedgerError('not_found')
  const reversalIncluded = row.reversal && (sequence === undefined || row.reversal.sequence <= sequence)
  const firstSource = row.sources[0]?.evidence
  const priorPeriodSource = firstSource && typeof firstSource === 'object' && !Array.isArray(firstSource)
    && firstSource.priorPeriodReason
    ? { sourceDate: firstSource.sourceDate, reason: firstSource.priorPeriodReason } : null
  return GeneralLedgerJournalSchema.parse({
    organizationId: scope.organizationId, teamId: scope.teamId, currency: book.currency, journal: {
    ...auditEntry(row), reversedById: reversalIncluded ? row.reversal!.id : null,
    lines: row.lines.map(({ accountId, account, side, amount, position }) =>
      ({ accountId, account, side, amount: amount.toFixed(), position })),
    sources: row.sources.map(({ kind, sourceId }) => ({ kind, id: sourceId })),
    priorPeriodSource,
  } })
}
