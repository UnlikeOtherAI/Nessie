import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { accountantPeriod, MonthEndChecklistSchema } from '@nessie/schemas/finance-cash-reports'
import { cashDate } from '@nessie/schemas/finance-cash'
import { canUseFinanceCashAction } from '../finance-cash/service.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
} from '../finance-entities/scope.js'

export async function readMonthEndChecklist(db: PrismaClient, actor: AuthorizedActionContext, month: string,
  entityRef?: FinanceEntityRef) {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const { since, until } = accountantPeriod(month)
  const dates = { gte: cashDate(since), lte: cashDate(until) }
  const canDownload = !actor.actionContext.agentCredentialId && await canUseFinanceCashAction(db, actor, 'create')
  return db.$transaction(async tx => {
    const resolved = await resolveFinanceEntityKey(tx, scope, entityRef?.entityId ?? entityRef?.entityKey)
    const book = await tx.financeCashBook.findUnique({
      where: financeBookKeyWhere({ ...scope, entityKey: resolved.entityKey }), select: { id: true },
    })
    const receipts = book && await tx.financeCashReceipt.count({ where: { bookId: book.id, issuedOn: dates,
      voidedAt: null, entries: { none: {} }, payableBill: null } })
    const unmatched = book && await tx.financeCashStatementLine.count({ where: { bookId: book.id, bookedOn: dates,
      entries: { none: {} } } })
    return MonthEndChecklistSchema.parse({ ...scope, month, receipts, unmatched, canDownload })
  }, { isolationLevel: 'RepeatableRead' })
}
