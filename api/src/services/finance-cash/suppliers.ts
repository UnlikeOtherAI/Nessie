import type { Prisma } from '@prisma/client'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCashError } from './values.js'

export class FinanceSupplierConflict extends FinanceCashError {
  constructor(code: 'duplicate_supplier' | 'supplier_reference_conflict', readonly supplierId?: string) {
    super(code)
  }
}

/** Inside the normal cash book write lock. Compare existing display facts without rewriting any of them. */
export async function saveCashSupplier(tx: Prisma.TransactionClient, bookId: string,
  { name, reference }: Extract<FinanceCashCommand, { action: 'supplier' }>) {
  const matches = await tx.$queryRaw<{ id: string; sameName: boolean }[]>`
    WITH input AS (
      SELECT lower(btrim(regexp_replace(normalize(${name}::text, NFKC), '[[:space:]]+', ' ', 'g'))) AS name,
        lower(btrim(regexp_replace(normalize(${reference}::text, NFKC), '[[:space:]]+', ' ', 'g'))) AS ref
    ), existing AS (
      SELECT id, lower(btrim(regexp_replace(normalize(name, NFKC), '[[:space:]]+', ' ', 'g'))) AS name,
        lower(btrim(regexp_replace(normalize(reference, NFKC), '[[:space:]]+', ' ', 'g'))) AS ref
      FROM finance_cash_suppliers WHERE book_id = ${bookId}::uuid
    )
    SELECT existing.id, existing.name = input.name AS "sameName" FROM existing CROSS JOIN input
    WHERE CASE WHEN input.ref = '' THEN existing.name = input.name ELSE existing.ref = input.ref END
    ORDER BY existing.id LIMIT 2`
  if (matches.length) {
    const first = matches[0]!
    if (matches.length > 1) throw new FinanceSupplierConflict('duplicate_supplier')
    throw new FinanceSupplierConflict(first.sameName ? 'duplicate_supplier' : 'supplier_reference_conflict', first.id)
  }
  return (await tx.financeCashSupplier.create({ data: { bookId, name, reference }, select: { id: true } })).id
}
