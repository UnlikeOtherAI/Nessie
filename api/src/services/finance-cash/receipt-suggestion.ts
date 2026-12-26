import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_RECEIPT_SUGGESTION_CLAIM_MS, FinanceCashReceiptCategorySchema,
  type FinanceReceiptSuggestionBlock } from '@nessie/schemas/finance-cash-receipt-category'
import { isFinanceReceiptXml } from '@nessie/schemas/finance-cash'
import { isCreditsExhaustedError } from '@nessie/runtime'
import type { PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { prepareCashActions } from './command-book.js'
import { activeExpenseCategories } from './receipt-category.js'
import { canUseFinanceCashAction } from './service.js'
import { FINANCE_RECEIPT_READER, type ReceiptReading } from './receipt-reader.js'
import { readCashReceiptOriginal } from './receipts.js'
import { resolveReceiptModel, receiptReadPlan, readReceiptSource, type ReceiptSuggestionDeps } from './receipt-reading.js'
export type { ReceiptSuggestionDeps } from './receipt-reading.js'
import { FinanceCashError } from './values.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
  type FinanceTenantScope,
} from '../finance-entities/scope.js'

type Db = Prisma.TransactionClient
type Scope = FinanceTenantScope

const SYSTEM_COMPONENT = 'finance-receipt-category'

const receiptSelect = {
  id: true, label: true, mime: true, originalSha256: true, revision: true, voidedAt: true, categoryId: true,
  supplier: { select: { name: true } }, payableBill: { select: { id: true } },
  entries: { take: 1, select: { id: true, reversedBy: { select: { id: true } },
    classification: { select: { categoryIds: true } } } },
} satisfies Prisma.FinanceCashReceiptSelect

const suggestionSelect = {
  inputHash: true, state: true, reason: true, readFacts: true, requestedAt: true,
  category: { select: { id: true, name: true } },
} satisfies Prisma.FinanceCashReceiptSuggestionSelect

async function loadSubject(db: Db, deps: ReceiptSuggestionDeps, scope: Scope, receiptId: string) {
  const resolved = await resolveFinanceEntityKey(db, scope, scope.entityId ?? scope.entityKey)
  const book = await db.financeCashBook.findUnique({
    where: financeBookKeyWhere({
      organizationId: scope.organizationId, teamId: scope.teamId, entityKey: resolved.entityKey,
    }),
    select: { id: true },
  })
  if (!book) throw new FinanceCashError('not_found')
  const bookId = book.id
  const receipt = await db.financeCashReceipt.findUnique({
    where: { bookId_id: { bookId, id: receiptId } }, select: receiptSelect,
  })
  if (!receipt) throw new FinanceCashError('not_found')
  const categories = await db.financeCashLabel.findMany({ where: activeExpenseCategories(bookId),
    orderBy: [{ nameKey: 'asc' }, { id: 'asc' }], select: { id: true, name: true } })
  const xml = isFinanceReceiptXml(receipt.mime)
  const model = xml ? null : await resolveReceiptModel(db, deps.config, scope)
  let blocked: FinanceReceiptSuggestionBlock | null = null
  if (!categories.length) blocked = 'no_categories'
  else if (xml) blocked = 'manual_xml'
  else if (!model) blocked = 'no_model'
  const expense = receipt.entries[0]
  const appliedIds = expense ? expense.classification?.categoryIds ?? []
    : receipt.categoryId ? [receipt.categoryId] : []
  const split = appliedIds.length > 1
  const applied = appliedIds.length === 1 ? await db.financeCashLabel.findUnique({
    where: { bookId_id: { bookId, id: appliedIds[0]! } }, select: { id: true, name: true, archived: true },
  }) : null
  const inputHash = model ? createHash('sha256').update(JSON.stringify([FINANCE_RECEIPT_READER,
    receipt.originalSha256, receipt.label, receipt.supplier?.name ?? null, categories,
    model.provider, model.model, model.effort, model.residency])).digest('hex') : null
  const where = { bookId, receiptId }
  const saved = (inputHash ? await db.financeCashReceiptSuggestion.findUnique({
    where: { bookId_receiptId_inputHash: { ...where, inputHash } }, select: suggestionSelect,
  }) : null) ?? await db.financeCashReceiptSuggestion.findFirst({
    where, orderBy: { requestedAt: 'desc' }, select: suggestionSelect,
  })
  const abandoned = saved?.state === 'running'
    && Date.now() - saved.requestedAt.getTime() > FINANCE_RECEIPT_SUGGESTION_CLAIM_MS
  return { bookId, receipt, categories, model, blocked, applied, split, inputHash, saved,
    entryId: expense?.id ?? null, current: Boolean(saved && saved.inputHash === inputHash && !abandoned),
    editable: !receipt.voidedAt && !receipt.payableBill && !expense?.reversedBy && !split }
}

type Subject = Awaited<ReturnType<typeof loadSubject>>
export async function readCashReceiptCategory(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  receiptId: string, mayChange = true, entityRef?: FinanceEntityRef) {
  const team = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const scope = { ...team, entityId: entityRef?.entityId ?? entityRef?.entityKey }
  const [edit, post] = mayChange ? await Promise.all([
    canUseFinanceCashAction(deps.prisma, actor, 'edit'), canUseFinanceCashAction(deps.prisma, actor, 'create'),
  ]) : [false, false]
  const subject = await deps.prisma.$transaction(tx => loadSubject(tx, deps, scope, receiptId),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const { saved, receipt, editable } = subject
  const write = edit && (!subject.entryId || post)
  const maySuggest = edit && editable && !subject.applied
  const blocked = maySuggest && !subject.blocked
    && !await receiptReadPlan(deps, actor, subject.model, subject.receipt.mime)
    ? 'model_cannot_read_images' : subject.blocked
  return FinanceCashReceiptCategorySchema.parse({
    ...team, receiptId: receipt.id, revision: receipt.revision, write,
    applied: subject.applied, entryId: subject.entryId, split: subject.split,
    editable: write && editable, categories: write && editable ? subject.categories : [],
    blocked: editable ? blocked : null,
    suggestion: saved && { state: saved.state, category: saved.category, reason: saved.reason,
      read: saved.readFacts, requestedAt: saved.requestedAt.toISOString(), current: subject.current },
  })
}

/** One locked step of a suggestion, under the person's current right to change the cash book. */
async function inBook<T>(deps: ReceiptSuggestionDeps, accesses: readonly PreparedFinanceNativeAccess[],
  work: (tx: Db, userId: string) => Promise<T>) {
  const { organizationId, teamId, sponsorUserId } = accesses[0]!
  try {
    return await deps.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      for (const access of accesses) await access.lockForCommit(tx)
      for (const access of accesses) await access.consume(tx)
      const result = await work(tx, sponsorUserId)
      for (const access of accesses) await access.consume(tx)
      return result
    }, { timeout: 30000 })
  } finally { for (const access of accesses) await access.recheckDelivery(deps.prisma) }
}

/** Take the one in-flight slot for this exact input, or nothing when no call is needed. */
const claimSuggestion = (deps: ReceiptSuggestionDeps, accesses: readonly PreparedFinanceNativeAccess[],
  scope: Scope, receiptId: string, expected: Subject, retry: boolean) => inBook(deps, accesses, async (tx, userId) => {
  const subject = await loadSubject(tx, deps, scope, receiptId)
  const { bookId, model, inputHash, saved } = subject
  if (!subject.editable || subject.applied || subject.blocked || !model || !inputHash
    || inputHash !== expected.inputHash || subject.receipt.revision !== expected.receipt.revision
    || subject.current && !(retry && saved?.state === 'failed')) return null
  const key = { bookId, receiptId: subject.receipt.id, inputHash }
  const requestedAt = new Date()
  const claimed = { state: 'running', categoryId: null, reason: null, readFacts: Prisma.DbNull,
    provider: model.provider, model: model.model, requestedBy: userId, requestedAt }
  await tx.financeCashReceiptSuggestion.upsert({ where: { bookId_receiptId_inputHash: key },
    create: { ...key, ...claimed }, update: claimed })
  return { fence: { ...key, state: 'running', requestedAt }, receipt: subject.receipt,
    categories: subject.categories, model }
})
type Claim = NonNullable<Awaited<ReturnType<typeof claimSuggestion>>>
const stillCurrent = (claim: Claim, subject: Subject) => subject.editable && !subject.applied && !subject.blocked
  && subject.inputHash === claim.fence.inputHash && subject.receipt.revision === claim.receipt.revision

/**
 * Ask the team's model to read an uncategorised receipt, once per exact input.
 * The outcome is saved for a person to accept or correct; nothing is applied.
 */
export async function suggestCashReceiptCategory(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  receiptId: string, retry: boolean, allowImageProcessing = false, entityRef?: FinanceEntityRef) {
  const accesses = await prepareCashActions(deps.prisma, actor, ['view', 'edit'])
  const { organizationId, teamId } = accesses[0]!
  const scope = { organizationId, teamId, entityId: entityRef?.entityId ?? entityRef?.entityKey }
  const expected = await loadSubject(deps.prisma, deps, scope, receiptId)
  if (!expected.editable || expected.applied || expected.blocked || expected.current && !(retry && expected.saved?.state === 'failed')) return
  const plan = await receiptReadPlan(deps, actor, expected.model, expected.receipt.mime, allowImageProcessing)
  if (!plan) return
  const claim = await claimSuggestion(deps, accesses, scope, receiptId, expected, retry)
  if (!claim) return
  let reading: ReceiptReading | null = null
  try {
    const recheck = async () => {
      const subject = await loadSubject(deps.prisma, deps, scope, receiptId)
      if (!stillCurrent(claim, subject) || !await deps.prisma.financeCashReceiptSuggestion.findFirst({
        where: claim.fence, select: { requestedAt: true },
      })) throw new FinanceCashError('conflict')
      for (const access of accesses) await access.recheckDelivery(deps.prisma)
    }
    await recheck()
    const { original } = await readCashReceiptOriginal(deps.prisma, scope, receiptId, deps.fileService)
    reading = await readReceiptSource(deps, actor, scope, claim.model, plan, original, receiptId, SYSTEM_COMPONENT,
      { description: claim.receipt.label, supplier: claim.receipt.supplier?.name ?? null,
        categories: claim.categories }, recheck)
  } catch (error) {
    if (isCreditsExhaustedError(error)) {
      // Nothing was read, so the receipt is free to be asked about again once the team has credits.
      await inBook(deps, accesses, tx => tx.financeCashReceiptSuggestion.deleteMany({ where: claim.fence }))
      throw new FinanceCashError('receipt_credits')
    }
    deps.logger.warn({ receiptId, errorName: error instanceof Error ? error.name : 'Error' }, 'finance receipt reading failed')
  }
  // The model may have taken minutes: the person's right to save is checked again, and a
  // claim somebody else has since taken over is left to them.
  await inBook(deps, accesses, async tx => {
    if (!stillCurrent(claim, await loadSubject(tx, deps, scope, receiptId))) {
      await tx.financeCashReceiptSuggestion.deleteMany({ where: claim.fence })
      return
    }
    await tx.financeCashReceiptSuggestion.updateMany({ where: claim.fence,
      data: reading ? { state: reading.state, categoryId: reading.categoryId, reason: reading.reason,
        readFacts: reading.read ?? Prisma.DbNull } : { state: 'failed' } })
  })
}
