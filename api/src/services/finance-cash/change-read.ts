import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { readFrozenCashReport } from '../finance-cash-reports/service.js'
import { protectFinanceNativeAction } from '../finance-native-access.js'
import { FinanceCashError } from './values.js'
import { financeBookKeyWhere, resolveFinanceEntityKey, type FinanceEntityRef } from '../finance-entities/scope.js'

/**
 * The recovery read of an idempotent cash change: the caller's own receipt for a
 * key in the selected team, so a lost answer is settled without sending a second
 * change. Another person's key reads as uncommitted.
 */
export const readFinanceCashChange = (db: PrismaClient, actor: AuthorizedActionContext, key: string,
  beforeRelease?: (check: () => Promise<void>) => void, entityRef?: FinanceEntityRef) =>
  protectFinanceNativeAction(db, actor, [{ resourceType: 'finance_cash', action: 'view' }], async () => {
    const organizationId = actor.tenant.organizationId
    const teamId = actor.tenant.teamId!
    const actorId = actor.actor.actorId
    const resolved = await resolveFinanceEntityKey(db, { organizationId, teamId },
      entityRef?.entityId ?? entityRef?.entityKey)
    const book = await db.financeCashBook.findUnique({
      where: financeBookKeyWhere({ organizationId, teamId, entityKey: resolved.entityKey }), select: { id: true },
    })
    if (!book) return { key, committed: false as const }
    const saved = await db.financeCashMutation.findUnique({ where: { bookId_key: { bookId: book.id, key } },
      select: { actorId: true, resultId: true, createdAt: true } })
    if (saved?.actorId === actorId)
      return { key, committed: true as const, resultId: saved.resultId, committedAt: saved.createdAt.toISOString() }
    const frozen = await db.financeCashReportExport.findUnique({
      where: { bookId_actorId_commandKey: { bookId: book.id, actorId, commandKey: key } },
      select: { id: true, savedAt: true } })
    if (!frozen) return { key, committed: false as const }
    try {
      const book = { organizationId, teamId, entityKey: resolved.entityKey }
      await readFrozenCashReport(db, book, actor, frozen.id, beforeRelease)
    } catch (error) {
      if (error instanceof FinanceCashError && error.code === 'not_found')
        return { key, committed: false as const }
      throw error
    }
    return { key, committed: true as const, resultId: frozen.id, committedAt: frozen.savedAt.toISOString() }
  })
