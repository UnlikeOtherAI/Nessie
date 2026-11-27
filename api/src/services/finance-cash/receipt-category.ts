import type { Prisma } from '@prisma/client'
import { saveClassification } from './classification-write.js'
import { cashAmount, cashCurrency, FinanceCashError } from './values.js'

type Tx = Prisma.TransactionClient

/** The categories a receipt can take: the book's own expense categories that are still in use. */
export const activeExpenseCategories = (bookId: string) => ({
  bookId, group: 'category', kind: 'expense', archived: false,
}) satisfies Prisma.FinanceCashLabelWhereInput

/**
 * Give an expense one category for its whole amount, or none, keeping its tags.
 * A split across several categories belongs to the transaction's own editor.
 */
export async function setExpenseCategory(tx: Tx, bookId: string, entryId: string, categoryId: string | null,
  actorId: string) {
  const entry = await tx.financeCashEntry.findUnique({ where: { bookId_id: { bookId, id: entryId } },
    select: { amount: true, account: { select: { currency: true } },
      classification: { select: { revision: true, categoryIds: true, tagIds: true } } } })
  if (!entry) throw new FinanceCashError('not_found')
  const current = entry.classification
  if (current && current.categoryIds.length > 1) throw new FinanceCashError('conflict')
  const amount = cashAmount(cashCurrency(entry.account.currency), entry.amount)
  await saveClassification(tx, bookId, entryId, { expectedRevision: current?.revision ?? 0,
    splits: categoryId ? [{ categoryId, amount }] : [], tagIds: current?.tagIds ?? [] }, actorId)
}

/**
 * Carry a receipt's chosen category onto an expense it now evidences. A category
 * the expense already has stays, and one archived since it was chosen is left off.
 */
export async function carryReceiptCategory(tx: Tx, bookId: string, entryId: string, categoryId: string | null,
  actorId: string) {
  if (!categoryId || !await tx.financeCashLabel.findFirst({
    where: { ...activeExpenseCategories(bookId), id: categoryId }, select: { id: true },
  })) return
  const classified = await tx.financeCashClassification.findUnique({
    where: { bookId_entryId: { bookId, entryId } }, select: { categoryIds: true },
  })
  if (classified?.categoryIds.length) return
  await setExpenseCategory(tx, bookId, entryId, categoryId, actorId)
}

/** A person's category decision, recorded with whether it was the one suggested for this receipt. */
export async function decideReceiptCategory(tx: Tx, bookId: string, receiptId: string, categoryId: string | null) {
  const category = categoryId ? await tx.financeCashLabel.findFirst({
    where: { ...activeExpenseCategories(bookId), id: categoryId }, select: { id: true, name: true },
  }) : null
  if (categoryId && !category) throw new FinanceCashError('conflict')
  const proposed = category && await tx.financeCashReceiptSuggestion.findFirst({
    where: { bookId, receiptId, state: 'suggested' }, orderBy: { requestedAt: 'desc' },
    select: { categoryId: true },
  })
  return { category, suggested: Boolean(category && proposed?.categoryId === category.id) }
}
