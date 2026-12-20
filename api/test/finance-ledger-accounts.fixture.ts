import { createHash, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { canonicalExecutorJson } from '@nessie/schemas'
import type { GeneralLedgerCommand } from '@nessie/schemas/finance-general-ledger'

type Account = Pick<Extract<GeneralLedgerCommand, { action: 'account' }>, 'code' | 'kind' | 'name'>

/** Seed a chart in its own freshly opened book, keeping the operation and account in one transaction. */
export async function seedLedgerAccounts<T extends Record<string, Account>>(db: PrismaClient,
  scope: { organizationId: string; teamId: string }, actorId: string, chart: T) {
  const book = await db.financeGeneralLedgerBook.findUniqueOrThrow({
    where: { organizationId_teamId_entityKey: { ...scope, entityKey: 'default' } },
  })
  const rows = Object.entries(chart).map(([label, data]) => ({ label, data, id: randomUUID() }))
  await db.$transaction(async tx => {
    const last = await tx.financeGeneralLedgerOperation.findFirstOrThrow({
      where: { bookId: book.id }, orderBy: { sequence: 'desc' }, select: { sequence: true },
    })
    // The ledger validates each successive sequence on insert.
    for (const [index, { id, data }] of rows.entries()) {
      const inputHash = createHash('sha256').update(canonicalExecutorJson({ action: 'account', ...data })).digest('hex')
      await tx.financeGeneralLedgerOperation.create({ data: { id, bookId: book.id, action: 'account',
        key: randomUUID(), sequence: last.sequence + BigInt(index + 1), inputHash, actorId } })
    }
    await tx.financeGeneralLedgerAccount.createMany({ data: rows.map(({ id, data }) => ({ id, bookId: book.id, ...data })) })
  })
  return Object.fromEntries(rows.map(({ label, id }) => [label, id])) as Record<keyof T, string>
}
