import type { Prisma, PrismaClient } from '@prisma/client'
import { hashJsonValue } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { cashDate, dayString } from '@nessie/schemas/finance-cash'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { GeneralLedgerCloseCoverageSchema, GeneralLedgerSourceKindSchema, type GeneralLedgerPostingSource,
  type GeneralLedgerSourceKind, type GeneralLedgerSourcePageQuery, type GeneralLedgerSourceRef }
  from '@nessie/schemas/finance-general-ledger'
import { isFinanceNativePermissionRefusal, protectFinanceNativeAction,
  type FinanceNativeRequirement } from '../finance-native-access.js'
import { lockFinanceNativeLedger, lockFinanceNativeTeamSetup } from '../finance-native-core/transaction.js'
import { financeMoneyToMinorUnits } from '../finance-money/index.js'
import { exchangeRateRecord, financeRateBook } from '../finance-reporting/exchange.js'
import { lockFinancePayableBook } from '../finance-payables/service.js'
import { GeneralLedgerError } from './errors.js'
import type { GeneralLedgerScope } from './report.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceBookUniqueWhere,
} from '../finance-entities/scope.js'

export const generalLedgerSourceAccess = (kind: GeneralLedgerSourceKind): FinanceNativeRequirement[] => {
  switch (kind) {
    case 'native_document': return [{ resourceType: 'finance_invoice', action: 'view' }, { resourceType: 'finance_credit', action: 'view' }]
    case 'native_settlement': case 'native_refund': return [{ resourceType: 'finance_settlement', action: 'view' }]
    default: return []
  }
}

export const generalLedgerCounterpartAccess = (kind: GeneralLedgerSourceKind) =>
  generalLedgerSourceAccess(kind === 'cash_entry' ? 'native_settlement' : kind)

export const postingSourcePermissions = (source: GeneralLedgerPostingSource) => {
  const kinds = [source.primary, ...(source.aliases ?? [])].map(ref => ref.kind)
  if (source.distinctReason && source.primary.kind === 'cash_entry') kinds.push('native_settlement')
  return [...new Set(kinds)].flatMap(generalLedgerSourceAccess)
}

export const generalLedgerCloseSourceAccess = GeneralLedgerSourceKindSchema.options
  .flatMap(generalLedgerSourceAccess)
  .filter((row, index, list) => list.findIndex(other => other.resourceType === row.resourceType) === index)

export async function canReadGeneralLedgerCloseSources(db: PrismaClient, actor: AuthorizedActionContext) {
  try { return await protectFinanceNativeAction(db, actor, generalLedgerCloseSourceAccess, async () => true) }
  catch (error) {
    if (isFinanceNativePermissionRefusal(error)) return false
    throw error
  }
}

type ScopeIds = { cashBookId?: string; nativeLedgerId?: string }
type RawSource = { id: string; label: string; date: Date; currency: string; amount: Prisma.Decimal;
  cashEntryId?: string | null; transferKey?: string | null; reversesId?: string | null }
const noSources: RawSource[] = []
const sourcePage = 40
const counterpartLimit = 50
type SourcePeriod = Pick<GeneralLedgerSourcePageQuery, 'from' | 'until' | 'throughSequence'>

export async function lockGeneralLedgerSources(tx: Prisma.TransactionClient, scope: GeneralLedgerScope) {
  await lockFinancePayableBook(tx, scope)
  await lockFinanceNativeTeamSetup(tx, scope.organizationId, scope.teamId)
  const { nativeLedgerId } = await scopedSourceIds(tx, scope)
  if (nativeLedgerId) await lockFinanceNativeLedger(tx, nativeLedgerId)
}

async function resolveGlBookWhere(
  tx: Prisma.TransactionClient,
  scope: GeneralLedgerScope,
): Promise<FinanceBookUniqueWhere> {
  const resolved = await resolveFinanceEntityKey(tx, scope, scope.entityId ?? scope.entityKey)
  return financeBookKeyWhere({
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    entityKey: resolved.entityKey,
  })
}

async function scopedSourceIds(
  tx: Prisma.TransactionClient,
  scope: GeneralLedgerScope,
  bookWhere?: FinanceBookUniqueWhere,
): Promise<ScopeIds> {
  const where = bookWhere ?? await resolveGlBookWhere(tx, scope)
  const [cash, native] = await Promise.all([
    tx.financeCashBook.findUnique({ where, select: { id: true } }),
    tx.financeNativeLedger.findUnique({ where, select: { id: true } }),
  ])
  return { cashBookId: cash?.id, nativeLedgerId: native?.id }
}

async function readSources(tx: Prisma.TransactionClient, scope: ScopeIds, kind: GeneralLedgerSourceKind,
  filter: { id: string } | { after?: string; from?: string; until?: string }): Promise<RawSource[]> {
  const ids = 'id' in filter ? { id: filter.id } : filter.after ? { id: { gt: filter.after } } : {}
  const page = { orderBy: { id: 'asc' } as const, take: 'id' in filter ? 1 : sourcePage + 1 }
  const dates = 'id' in filter ? undefined : {
    gte: filter.from ? cashDate(filter.from) : undefined,
    lte: filter.until ? cashDate(filter.until) : undefined,
  }
  switch (kind) {
    case 'cash_entry': {
      if (!scope.cashBookId) return noSources
      const rows = await tx.financeCashEntry.findMany({ where: { bookId: scope.cashBookId, ...ids, bookedOn: dates },
        ...page,
        select: { id: true, description: true, bookedOn: true, amount: true, transferKey: true, reversesId: true,
          account: { select: { currency: true } } } })
      return rows.map(({ id, description, bookedOn, account, amount, transferKey, reversesId }) =>
        ({ id, label: description, date: bookedOn, amount, currency: account.currency, transferKey, reversesId }))
    }
    case 'native_document': {
      if (!scope.nativeLedgerId) return noSources
      const rows = await tx.financeNativeDocument.findMany({ ...page,
        where: { ledgerId: scope.nativeLedgerId, ...ids, issueDate: dates },
        select: { id: true, number: true, issueDate: true, currency: true, grossAmount: true } })
      return rows.map(({ id, number, issueDate, currency, grossAmount }) =>
        ({ id, label: number, date: issueDate, currency, amount: grossAmount }))
    }
    case 'native_settlement': {
      if (!scope.nativeLedgerId) return noSources
      const rows = await tx.financeNativeSettlement.findMany({ ...page,
        where: { ledgerId: scope.nativeLedgerId, ...ids, receivedDate: dates },
        select: { id: true, receivedDate: true, currency: true, amount: true } })
      return rows.map(({ id, receivedDate, currency, amount }) =>
        ({ id, label: id, date: receivedDate, currency, amount }))
    }
    case 'native_refund': {
      if (!scope.nativeLedgerId) return noSources
      const rows = await tx.financeNativeRefund.findMany({ ...page,
        where: { ledgerId: scope.nativeLedgerId, ...ids, refundedDate: dates },
        select: { id: true, refundedDate: true, currency: true, amount: true } })
      return rows.map(({ id, refundedDate, currency, amount }) =>
        ({ id, label: id, date: refundedDate, currency, amount }))
    }
    case 'payable_bill': {
      if (!scope.cashBookId) return noSources
      const rows = await tx.financePayableBill.findMany({ ...page,
        where: { bookId: scope.cashBookId, ...ids, issuedOn: dates },
        select: { id: true, reference: true, issuedOn: true, currency: true, amount: true } })
      return rows.map(({ id, reference, issuedOn, currency, amount }) =>
        ({ id, label: reference, date: issuedOn, currency, amount }))
    }
    case 'payable_adjustment': {
      if (!scope.cashBookId) return noSources
      const rows = await tx.financePayableAdjustment.findMany({ ...page,
        where: { bookId: scope.cashBookId, ...ids, recordedOn: dates },
        select: { id: true, reference: true, recordedOn: true, amount: true,
          entryId: true, existingEntryId: true, bill: { select: { currency: true } } } })
      return rows.map(({ id, reference, recordedOn, amount, entryId, existingEntryId, bill }) =>
        ({ id, label: reference, date: recordedOn, currency: bill.currency, amount,
          cashEntryId: entryId ?? existingEntryId }))
    }
  }
}

async function canonicalSource(
  tx: Prisma.TransactionClient, scope: ScopeIds, ref: GeneralLedgerSourceRef, source: RawSource,
) {
  if (source.cashEntryId) return { kind: 'cash_entry' as const, id: source.cashEntryId }
  if (!source.transferKey) return ref
  const outgoing = await tx.financeCashEntry.findFirst({ where: { bookId: scope.cashBookId,
    transferKey: source.transferKey, amount: { lt: 0 } }, select: { id: true } })
  if (!outgoing) throw new GeneralLedgerError('unmapped')
  return { kind: 'cash_entry' as const, id: outgoing.id }
}

async function rateFor(tx: Prisma.TransactionClient, cashBookId: string | undefined, source: RawSource,
  target: string, rateId?: string) {
  if (source.currency === target || !cashBookId) return null
  const row = await tx.financeExchangeRate.findFirst({ where: { id: rateId, bookId: cashBookId,
    fromCurrency: source.currency, toCurrency: target, effectiveOn: source.date, supersededBy: { none: {} } } })
  return row && exchangeRateRecord(row)
}

const referenceKey = (ref: GeneralLedgerSourceRef) => ref.kind + ':' + ref.id
const paymentKind = (kind: GeneralLedgerSourceKind) =>
  kind === 'cash_entry' || kind === 'native_settlement' || kind === 'native_refund'

async function potentialCounterparts(
  tx: Prisma.TransactionClient, scope: ScopeIds, ref: GeneralLedgerSourceRef, row: RawSource,
) {
  if (!scope.cashBookId || !scope.nativeLedgerId || !paymentKind(ref.kind) || row.transferKey) return []
  const { date, currency, amount } = row
  const limit = { orderBy: { id: 'asc' } as const, take: counterpartLimit + 1 }
  if (ref.kind !== 'cash_entry') {
    const rows = await tx.financeCashEntry.findMany({ where: { bookId: scope.cashBookId,
      bookedOn: date, amount: ref.kind === 'native_refund' ? amount.negated() : amount, account: { currency },
      transferKey: null }, ...limit, select: { id: true, description: true } })
    return rows.map(({ id, description }) => ({ ref: { kind: 'cash_entry' as const, id }, label: description }))
  }
  if (amount.isNegative()) {
    const rows = await tx.financeNativeRefund.findMany({ where: { ledgerId: scope.nativeLedgerId,
      refundedDate: date, currency, amount: amount.abs() }, ...limit, select: { id: true } })
    return rows.map(({ id }) => ({ ref: { kind: 'native_refund' as const, id }, label: id }))
  }
  const rows = await tx.financeNativeSettlement.findMany({ where: { ledgerId: scope.nativeLedgerId,
    receivedDate: date, currency, amount }, ...limit, select: { id: true } })
  return rows.map(({ id }) => ({ ref: { kind: 'native_settlement' as const, id }, label: id }))
}

export async function readGeneralLedgerCounterparts(tx: Prisma.TransactionClient, identity: GeneralLedgerScope,
  ref: GeneralLedgerSourceRef) {
  const bookWhere = await resolveGlBookWhere(tx, identity)
  const book = await tx.financeGeneralLedgerBook.findUnique({ where: bookWhere })
  if (!book) throw new GeneralLedgerError('not_found')
  const scope = await scopedSourceIds(tx, identity, bookWhere)
  const [source] = await readSources(tx, scope, ref.kind, { id: ref.id })
  if (!source) throw new GeneralLedgerError('not_found')
  const candidates = await potentialCounterparts(tx, scope, ref, source)
  const page = candidates.slice(0, counterpartLimit)
  const posted = page.length ? await tx.financeGeneralLedgerSource.findMany({ where: { bookId: book.id,
    OR: page.map(({ ref }) => ({ kind: ref.kind, sourceId: ref.id })),
  }, select: { kind: true, sourceId: true, operationId: true } }) : []
  const postedByRef = new Map(posted.map(row => [row.kind + ':' + row.sourceId, row.operationId]))
  return { organizationId: identity.organizationId, teamId: identity.teamId, more: candidates.length > counterpartLimit,
    rows: page.map(row => ({ ...row, journalId: postedByRef.get(referenceKey(row.ref)) ?? null })) }
}

export async function preparePostingSources(
  tx: Prisma.TransactionClient, book: GeneralLedgerScope & { id: string; currency: string },
  source: GeneralLedgerPostingSource, date: string, units: bigint,
  { closedThrough, adjustment }: { closedThrough: string | null; adjustment: boolean },
) {
  const scope = await scopedSourceIds(tx, book, loadedBookWhere(book))
  const refs = [source.primary, ...(source.aliases ?? [])]
  if (refs.length > 2 || new Set(refs.map(referenceKey)).size !== refs.length) throw new GeneralLedgerError('invalid')
  const read = async (ref: GeneralLedgerSourceRef) => {
    const [row] = await readSources(tx, scope, ref.kind, { id: ref.id })
    if (!row) throw new GeneralLedgerError('not_found')
    const canonical = await canonicalSource(tx, scope, ref, row)
    return { ref, row, canonical }
  }
  const [primary, aliases] = await Promise.all([
    read(source.primary), Promise.all((source.aliases ?? []).map(read)),
  ])
  const [alias] = aliases
  const sources = [primary, ...aliases]
  const candidates = await potentialCounterparts(tx, scope, primary.ref, primary.row)
  if (alias && source.distinctReason) throw new GeneralLedgerError('invalid')
  if (candidates.length && !alias && !source.distinctReason) throw new GeneralLedgerError('unmapped')
  if (alias) {
    const cash = [primary, alias].find(item => item.ref.kind === 'cash_entry')
    const native = [primary, alias].find(item => item.ref.kind === 'native_settlement' || item.ref.kind === 'native_refund')
    if (!cash || !native || cash.row.transferKey || cash.row.currency !== native.row.currency
      || dayString(cash.row.date) !== dayString(native.row.date) || !cash.row.amount.abs().equals(native.row.amount)
      || cash.row.amount.isNegative() !== (native.ref.kind === 'native_refund')) throw new GeneralLedgerError('invalid')
  }
  // Resolve payable payments and both legs of a transfer to their saved outgoing cash identity.
  const [canonicalRow] = referenceKey(primary.canonical) === referenceKey(primary.ref) ? [primary.row]
    : await readSources(tx, scope, primary.canonical.kind, { id: primary.canonical.id })
  if (!canonicalRow) throw new GeneralLedgerError('invalid')
  const sourceDate = dayString(canonicalRow.date)
  if (source.priorPeriod) {
    if (!adjustment || !closedThrough || sourceDate !== source.priorPeriod.sourceDate
      || sourceDate > closedThrough || date <= closedThrough)
      throw new GeneralLedgerError('invalid')
  } else if (sourceDate !== date) throw new GeneralLedgerError('invalid')
  const currency = FinanceCurrencySchema.parse(book.currency)
  const sourceMoney = {
    currency: FinanceCurrencySchema.parse(canonicalRow.currency), amount: canonicalRow.amount.abs().toFixed(),
  }
  const rate = source.rateId && await rateFor(tx, scope.cashBookId, canonicalRow, currency, source.rateId)
  if ((sourceMoney.currency !== currency) !== Boolean(rate) || source.rateId && !rate) throw new GeneralLedgerError('unmapped')
  const result = financeRateBook(rate ? [rate] : []).convert(sourceMoney, currency, sourceDate)
  if (!('money' in result) || financeMoneyToMinorUnits(result.money) !== units) throw new GeneralLedgerError('invalid')
  const identities = [...new Map(sources.flatMap(({ ref, canonical, row }) => [ref, canonical].map(identity =>
    [referenceKey(identity), { kind: identity.kind, sourceId: identity.id, evidence: {
      reviewedRef: ref, primary: source.primary, date, sourceDate, originalCurrency: row.currency,
      originalAmount: row.amount.toFixed(), postingAmount: result.money.amount,
      rate: rate || null, distinctReason: source.distinctReason ?? null,
      priorPeriodReason: source.priorPeriod?.reason ?? null,
      possibleDuplicates: candidates.slice(0, counterpartLimit).map(candidate => candidate.ref),
    } }] as const))).values()]
  const existing = await tx.financeGeneralLedgerSource.findFirst({ where: { bookId: book.id,
    OR: identities.map(({ kind, sourceId }) => ({ kind, sourceId })) } })
  if (existing) throw new GeneralLedgerError('conflict')
  return identities
}

/** Enumerate the selected team's saved economic identities through the selected cutoff. */
export async function readGeneralLedgerCloseCoverage(tx: Prisma.TransactionClient, book: GeneralLedgerScope & {
  id: string; opensOn: Date;
}, until: string) {
  const from = dayString(book.opensOn)
  if (until < from) throw new GeneralLedgerError('invalid')
  const scope = await scopedSourceIds(tx, book, loadedBookWhere(book))
  const pending = new Map<string, { ref: GeneralLedgerSourceRef; date: string; currency: string; amount: string }>()
  for (const kind of GeneralLedgerSourceKindSchema.options) {
    let after: string | undefined
    do {
      const rows = await readSources(tx, scope, kind, { after, from, until })
      const page = rows.slice(0, sourcePage)
      // A payable payment and its cash entry, or either leg of an internal transfer, have one identity.
      const rowsWithRefs = await Promise.all(page.filter(row => !row.amount.isZero()).map(async row => ({
        row, ref: await canonicalSource(tx, scope, { kind, id: row.id }, row),
      })))
      if (rowsWithRefs.length) {
        const posted = await tx.financeGeneralLedgerSource.findMany({ where: { bookId: book.id,
          OR: rowsWithRefs.map(({ ref }) => ({ kind: ref.kind, sourceId: ref.id })),
          operation: { effectiveOn: { lte: cashDate(until) } },
        }, select: { kind: true, sourceId: true } })
        const postedRefs = new Set(posted.map(row => referenceKey({ kind: GeneralLedgerSourceKindSchema.parse(row.kind),
          id: row.sourceId })))
        for (const { row, ref } of rowsWithRefs) {
          const key = referenceKey(ref)
          if (!postedRefs.has(key) && !pending.has(key)) pending.set(key, { ref, date: dayString(row.date),
            currency: row.currency, amount: row.amount.toFixed() })
        }
      }
      after = rows.length > sourcePage ? page.at(-1)?.id : undefined
    } while (after)
  }
  const identities = Array.from(pending.keys()).sort().map(key => pending.get(key))
  return GeneralLedgerCloseCoverageSchema.parse({ from, until, pending: pending.size,
    hash: hashJsonValue({ from, until, identities }) })
}

const loadedBookWhere = (book: GeneralLedgerScope): FinanceBookUniqueWhere | undefined =>
  book.entityKey !== undefined
    ? financeBookKeyWhere({
        organizationId: book.organizationId,
        teamId: book.teamId,
        entityKey: book.entityKey,
      })
    : undefined

export async function readGeneralLedgerSources(tx: Prisma.TransactionClient, identity: GeneralLedgerScope,
  kind: GeneralLedgerSourceKind, after?: string, period: SourcePeriod = {}) {
  const bookWhere = await resolveGlBookWhere(tx, identity)
  const book = await tx.financeGeneralLedgerBook.findUnique({ where: bookWhere })
  if (!book) throw new GeneralLedgerError('not_found')
  const sequence = period.throughSequence ? BigInt(period.throughSequence) : undefined
  if (sequence && !await tx.financeGeneralLedgerOperation.findUnique({ where: { bookId_sequence: {
    bookId: book.id, sequence,
  } }, select: { id: true } })) throw new GeneralLedgerError('invalid')
  const scope = await scopedSourceIds(tx, identity, bookWhere)
  const entries = await readSources(tx, scope, kind, { after, from: period.from, until: period.until })
  const rows = await Promise.all(entries.slice(0, sourcePage).map(async row => {
    const ref = { kind, id: row.id }
    const canonical = await canonicalSource(tx, scope, ref, row)
    const [canonicalRow] = referenceKey(canonical) === referenceKey(ref) ? [row]
      : await readSources(tx, scope, canonical.kind, { id: canonical.id })
    if (!canonicalRow) throw new GeneralLedgerError('unmapped')
    const [posted, rate] = await Promise.all([
      tx.financeGeneralLedgerSource.findUnique({ where: { bookId_kind_sourceId: {
        bookId: book.id, kind: canonical.kind, sourceId: canonical.id,
      } }, select: { operationId: true, operation: { select: { sequence: true, effectiveOn: true } } } }),
      rateFor(tx, scope.cashBookId, canonicalRow, book.currency),
    ])
    const money = {
      currency: FinanceCurrencySchema.parse(canonicalRow.currency), amount: canonicalRow.amount.abs().toFixed(),
    }
    const conversion = financeRateBook(rate ? [rate] : []).convert(money, FinanceCurrencySchema.parse(book.currency),
      dayString(canonicalRow.date))
    return { ref, canonical, label: row.label, date: dayString(canonicalRow.date), currency: money.currency,
      amount: canonicalRow.amount.toFixed(), rate: rate && { id: rate.id, value: rate.rate, source: rate.source },
      postingAmount: 'money' in conversion ? conversion.money.amount : null, journalId: posted?.operationId ?? null,
      postedBySequence: Boolean(posted && (sequence === undefined || posted.operation.sequence <= sequence)
        && (!period.until || posted.operation.effectiveOn && dayString(posted.operation.effectiveOn) <= period.until)) }
  }))
  return {
    organizationId: identity.organizationId,
    teamId: identity.teamId,
    rows,
    next: entries.length > sourcePage ? rows.at(-1)!.ref.id : null,
  }
}
