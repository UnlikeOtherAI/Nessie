import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { protectFinanceNativeAction } from '../finance-native-access.js'

/**
 * The recovery read of an idempotent cash change: the caller's own receipt for a
 * key in the selected team, so a lost answer is settled without sending a second
 * change. Another person's key reads as uncommitted.
 */
export const readFinanceCashChange = (db: PrismaClient, actor: AuthorizedActionContext, key: string) =>
  protectFinanceNativeAction(db, actor, [{ resourceType: 'finance_cash', action: 'view' }], async () => {
    const organizationId = actor.tenant.organizationId
    const teamId = actor.tenant.teamId!
    const actorId = actor.actor.actorId
    const book = await db.financeCashBook.findUnique({
      where: { organizationId_teamId: { organizationId, teamId } }, select: { id: true },
    })
    if (!book) return { key, committed: false as const }
    const saved = await db.financeCashMutation.findUnique({ where: { bookId_key: { bookId: book.id, key } },
      select: { actorId: true, resultId: true, createdAt: true } })
    if (saved?.actorId === actorId)
      return { key, committed: true as const, resultId: saved.resultId, committedAt: saved.createdAt.toISOString() }
    const frozen = await db.financeCashReportExport.findUnique({
      where: { bookId_actorId_commandKey: { bookId: book.id, actorId, commandKey: key } },
      select: { id: true, savedAt: true } })
    return frozen
      ? { key, committed: true as const, resultId: frozen.id, committedAt: frozen.savedAt.toISOString() }
      : { key, committed: false as const }
  })
