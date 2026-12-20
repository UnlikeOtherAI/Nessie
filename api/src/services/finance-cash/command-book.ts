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
  entityRef?: FinanceEntityRef,
): Promise<OpenCashCommand> {
  const { organizationId, teamId, sponsorUserId: actorId } = accesses[0]!
  // Also serializes the first write to an empty team's book.
  await lockFinanceCashBook(tx, { organizationId, teamId })
  for (const access of accesses) await access.lockForCommit(tx)
  for (const access of accesses) await access.consume(tx)
  const resolved = await resolveFinanceEntityKey(
    tx,
    { organizationId, teamId },
    entityRef?.entityId ?? entityRef?.entityKey,
  )
  const book = await tx.financeCashBook.upsert({
    where: financeBookKeyWhere({ organizationId, teamId, entityKey: resolved.entityKey }),
    update: {},
    create: { organizationId, teamId, entityKey: resolved.entityKey, entityId: resolved.entityId },
    select: { id: true },
  })
  const existing = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId: book.id, key } } })
  if (existing && (existing.inputHash !== inputHash || existing.actorId !== actorId)) throw new FinanceCashError('conflict')
  return { bookId: book.id, replayed: existing?.resultId }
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
