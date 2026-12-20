import { UoaRosterIdentityError, UoaRosterUnavailableError } from '@nessie/team-admin'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { organizationPersonNames } from '../organization-person-names.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_CASH_CLASSIFICATION_HISTORY_SIZE, FinanceCashClassificationSchema,
  FinanceCashClassificationSnapshotSchema, FinanceCashLabelSchema, FinanceCashLabelsSchema,
  type FinanceCashClassification, type FinanceCashLabels,
} from '@nessie/schemas/finance-cash-classification'
import { isFinanceNativePermissionRefusal, prepareFinanceNativeAccess } from '../finance-native-access.js'
import { cashAmount, cashCurrency, FinanceCashError } from './values.js'
import { financeBookKeyWhere, resolveFinanceEntityKey } from '../finance-entities/scope.js'

type Db = Prisma.TransactionClient
const readLabels = async (db: Db, bookId: string) => (await db.financeCashLabel.findMany({ where: { bookId },
  orderBy: [{ archived: 'asc' }, { nameKey: 'asc' }, { id: 'asc' }],
  select: { id: true, group: true, kind: true, name: true, archived: true, revision: true },
})).map(({ kind, ...label }) => FinanceCashLabelSchema.parse(kind ? { ...label, kind } : label))

const savedRevision = (row: { snapshot: Prisma.JsonValue; revision: number; savedAt: Date; actorId: string | null },
  attribution: boolean | undefined) => ({
  ...FinanceCashClassificationSnapshotSchema.parse(row.snapshot), revision: row.revision,
  savedAt: row.savedAt.toISOString(),
  ...(attribution && { actorId: row.actorId }),
})

export async function readCashClassification(db: PrismaClient, actor: AuthorizedActionContext,
  selection?: { entryId: string; before?: number; attribution?: boolean }, displays?: LivePersonDisplayResolver) {
  const resourceType = 'finance_cash'
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' })
  const { organizationId, teamId } = access
  const canWrite = async () => {
    try {
      const writer = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'create' },
        undefined, { pairedPreparation: true })
      await writer.recheckDelivery(db)
      return true
    } catch (error) {
      if (isFinanceNativePermissionRefusal(error)) return false
      throw error
    }
  }
  try {
    const write = await canWrite()
    const result = await db.$transaction<FinanceCashClassification | FinanceCashLabels>(async tx => {
      const resolved = await resolveFinanceEntityKey(tx, { organizationId, teamId })
      const book = await tx.financeCashBook.findUnique({
        where: financeBookKeyWhere({ organizationId, teamId, entityKey: resolved.entityKey }),
        select: { id: true },
      })
      const scope = { organizationId, teamId, write }
      if (!selection) return FinanceCashLabelsSchema.parse({
        ...scope, labels: book ? await readLabels(tx, book.id) : [],
      })
      const { entryId, before, attribution } = selection
      if (!book) throw new FinanceCashError('not_found')
      const bookId = book.id
      const entry = await tx.financeCashEntry.findUnique({ where: { bookId_id: { bookId, id: entryId } },
        select: { amount: true, transferKey: true, account: { select: { currency: true } },
          classification: { select: { revision: true } } } })
      if (!entry) throw new FinanceCashError('not_found')
      const currency = cashCurrency(entry.account.currency)
      const revision = entry.classification?.revision
      const history = revision ? await tx.financeCashClassificationRevision.findMany({ where: { bookId, entryId,
        revision: { lte: revision, lt: before } }, take: FINANCE_CASH_CLASSIFICATION_HISTORY_SIZE + 1,
        orderBy: { revision: 'desc' } }) : []
      const current = !revision ? null : !before ? history[0]
        : await tx.financeCashClassificationRevision.findUniqueOrThrow({
          where: { bookId_entryId_revision: { bookId, entryId, revision } },
        })
      const visible = history.slice(0, FINANCE_CASH_CLASSIFICATION_HISTORY_SIZE)
      return FinanceCashClassificationSchema.parse({ ...scope, entryId, labels: await readLabels(tx, bookId),
        money: { currency, amount: cashAmount(currency, entry.amount) }, transfer: Boolean(entry.transferKey),
        current: current ? savedRevision(current, attribution) : null,
        history: visible.map(row => savedRevision(row, attribution)),
        nextBefore: history.length > visible.length ? visible.at(-1)?.revision : null })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
    if (!displays || !selection?.attribution || !('history' in result)) return result
    const ids = [...new Set(result.history.flatMap(row => row.actorId ? [row.actorId] : []))]
    try {
      const names = await organizationPersonNames(db, { organizationId, teamId,
        uoaIdentity: actor.actionContext.uoaIdentity }, displays)(ids)
      return { ...result, history: result.history.map(row => ({ ...row,
        actorName: row.actorId ? names.get(row.actorId) : undefined })) }
    } catch (error) {
      if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterUnavailableError) return result
      throw error
    }
  } finally { await access.recheckDelivery(db) }
}
