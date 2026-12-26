import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_PAYABLE_PAGE_SIZE, UnpaidBillPageSchema, type UnpaidBillQuery } from '@nessie/schemas/finance-payables'
import { prepareFinanceNativeAccess } from '../finance-native-access.js'
import { amountWithCurrency, cashDate, dayString } from '../finance-cash/values.js'
import { outstandingAt } from './outstanding.js'
import { financeBookKeyWhere, financeBookScope, type FinanceEntityRef } from '../finance-entities/scope.js'

type BillRow = { id: string; reference: string; supplierId: string; supplierName: string; dueOn: Date
  currency: string; amount: Prisma.Decimal; due: Prisma.Decimal }
type CurrencyTotal = { currency: string; amount: Prisma.Decimal; count: number }

export async function readUnpaidBills(db: PrismaClient, actor: AuthorizedActionContext, query: UnpaidBillQuery,
  entityRef?: FinanceEntityRef) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'view' })
  const { organizationId, teamId } = access
  try {
    return await db.$transaction(async tx => {
      await access.consume(tx)
      const book = await tx.financeCashBook.findUnique({
        where: financeBookKeyWhere(await financeBookScope(tx, access, entityRef?.entityId ?? entityRef?.entityKey)),
        select: { id: true } })
      const scope = { organizationId, teamId, ...query }
      if (!book) return UnpaidBillPageSchema.parse({ ...scope, page: 1, bills: [], balances: [], count: 0 })
      const { page, since, until } = query
      // The date range selects due dates. All recorded adjustments still contribute to today's balance.
      const candidates = Prisma.sql`SELECT bill.id, bill.reference, bill.supplier_id AS "supplierId",
        supplier.name AS "supplierName", bill.due_on AS "dueOn", bill.currency, bill.amount, ${outstandingAt()} AS due
        FROM finance_payable_bills bill
        JOIN finance_cash_suppliers supplier ON supplier.id = bill.supplier_id AND supplier.book_id = bill.book_id
        WHERE bill.book_id = ${book.id}::uuid
        ${since ? Prisma.sql`AND bill.due_on >= ${cashDate(since)}::date` : Prisma.empty}
        ${until ? Prisma.sql`AND bill.due_on <= ${cashDate(until)}::date` : Prisma.empty}`
      const totals = await tx.$queryRaw<CurrencyTotal[]>`SELECT currency, sum(due) AS amount, count(*)::int AS count
        FROM (${candidates}) balances WHERE due > 0 GROUP BY currency ORDER BY currency`
      const count = totals.reduce((sum, group) => sum + group.count, 0)
      const lastPage = Math.max(1, Math.ceil(count / FINANCE_PAYABLE_PAGE_SIZE))
      const currentPage = Math.min(page, lastPage)
      const rows = await tx.$queryRaw<BillRow[]>`SELECT * FROM (${candidates}) balances WHERE due > 0
        ORDER BY "dueOn", id LIMIT ${FINANCE_PAYABLE_PAGE_SIZE} OFFSET ${(currentPage - 1) * FINANCE_PAYABLE_PAGE_SIZE}`
      return UnpaidBillPageSchema.parse({ ...scope, page: currentPage, count,
        balances: totals.map(row => amountWithCurrency(row.currency, row.amount)),
        bills: rows.map(({ id, reference, supplierId, supplierName, dueOn, currency, amount, due }) => ({
          id, reference, supplierId, supplierName, dueOn: dayString(dueOn),
          total: amountWithCurrency(currency, amount), due: amountWithCurrency(currency, due),
        })) })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  } finally { await access.recheckDelivery(db) }
}
