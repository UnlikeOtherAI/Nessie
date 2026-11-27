import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import type { PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { FinanceCashError } from './values.js'

export const cashCommandHash = (command: FinanceCashCommand) =>
  createHash('sha256').update(JSON.stringify(command)).digest('hex')

export type OpenCashCommand = { bookId: string; replayed: string | undefined }

/**
 * Inside the writing transaction: serialise the team's cash writes, admit the
 * person under that lock and find what this retry key already produced.
 */
export async function openCashCommand(tx: Prisma.TransactionClient, access: PreparedFinanceNativeAccess,
  key: string, inputHash: string): Promise<OpenCashCommand> {
  const { organizationId, teamId, sponsorUserId: actorId } = access
  // Also serializes the first write to an empty team's book.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
  await access.lockForCommit(tx)
  await access.consume(tx)
  const book = await tx.financeCashBook.upsert({ where: { organizationId_teamId: { organizationId, teamId } },
    update: {}, create: { organizationId, teamId }, select: { id: true } })
  const existing = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId: book.id, key } } })
  if (existing && (existing.inputHash !== inputHash || existing.actorId !== actorId)) throw new FinanceCashError('conflict')
  return { bookId: book.id, replayed: existing?.resultId }
}

/** Keep the key's result with the effect, then admit the person once more before the commit. */
export async function closeCashCommand(tx: Prisma.TransactionClient, access: PreparedFinanceNativeAccess,
  { bookId, replayed }: OpenCashCommand, key: string, inputHash: string, resultId: string) {
  if (!replayed) await tx.financeCashMutation.create({
    data: { bookId, key, actorId: access.sponsorUserId, inputHash, resultId },
  })
  await access.consume(tx)
}
