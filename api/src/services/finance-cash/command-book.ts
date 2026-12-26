import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { prepareFinanceNativeAccess, type FinanceNativeRequirement,
  type PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { cashMutationTarget, recordCashMutation } from './mutation-record.js'
import { FinanceCashError } from './values.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
} from '../finance-entities/scope.js'

export const cashCommandHash = (command: FinanceCashCommand) =>
  createHash('sha256').update(JSON.stringify(command)).digest('hex')

/** The book a command writes: one its caller already found, else the named business's, else the default's. */
export type CashCommandBook = FinanceEntityRef & { bookId?: string }
export type OpenCashCommand = { bookId: string; replayed: string | undefined }
export type CashAction = Extract<FinanceNativeRequirement, { resourceType: 'finance_cash' }>['action']
export const prepareCashActions = (db: PrismaClient, actor: AuthorizedActionContext,
  actions: readonly CashAction[], { draftVoid = false } = {}) =>
  Promise.all(actions.map(action => prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action },
    undefined, { pairedPreparation: true, pairedDraftVoid: draftVoid })))

export async function lockFinanceCashBook(tx: Prisma.TransactionClient, { organizationId, teamId }: {
  organizationId: string; teamId: string;
}) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
}

/**
 * Inside the writing transaction: serialise the team's cash writes, admit the
 * person under that lock and find what this retry key already produced.
 */
export async function openCashCommand(
  tx: Prisma.TransactionClient,
  accesses: readonly PreparedFinanceNativeAccess[],
  key: string,
  inputHash: string,
  target?: CashCommandBook,
): Promise<OpenCashCommand> {
  const { organizationId, teamId, sponsorUserId: actorId } = accesses[0]!
  // Also serializes the first write to an empty team's book.
  await lockFinanceCashBook(tx, { organizationId, teamId })
  for (const access of accesses) await access.lockForCommit(tx)
  for (const access of accesses) await access.consume(tx)
  const bookId = target?.bookId ?? await activeCashBook(tx, { organizationId, teamId }, target)
  const existing = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId, key } } })
  if (existing && (existing.inputHash !== inputHash || existing.actorId !== actorId)) throw new FinanceCashError('conflict')
  return { bookId, replayed: existing?.resultId }
}

/** Under the team's cash lock: the active business's book, created by its first write. */
async function activeCashBook(tx: Prisma.TransactionClient, team: { organizationId: string; teamId: string },
  entityRef?: FinanceEntityRef) {
  const { entityKey, entityId } = await resolveFinanceEntityKey(tx, team, entityRef?.entityId ?? entityRef?.entityKey)
  const book = await tx.financeCashBook.upsert({
    where: financeBookKeyWhere({ ...team, entityKey }),
    update: {},
    create: { ...team, entityKey, entityId },
    select: { id: true },
  })
  return book.id
}

/** Keep the key's result with the effect, then admit the person once more before the commit. */
export async function closeCashCommand(tx: Prisma.TransactionClient, accesses: readonly PreparedFinanceNativeAccess[],
  { bookId, replayed }: OpenCashCommand, key: string, inputHash: string, resultId: string,
  action: FinanceCashCommand['action'], complete?: (tx: Prisma.TransactionClient, bookId: string, resultId: string) => Promise<void>) {
  if (!replayed) {
    await recordCashMutation(tx, { bookId, key, actorId: accesses[0]!.sponsorUserId, inputHash, resultId },
      action, cashMutationTarget(action, resultId))
    await complete?.(tx, bookId, resultId)
  }
  for (const access of accesses) await access.consume(tx)
}
