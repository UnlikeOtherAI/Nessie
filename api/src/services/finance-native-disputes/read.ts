import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FINANCE_NATIVE_DISPUTE_LIMITS, FINANCE_NATIVE_DISPUTE_PROTOCOL, FinanceNativeDisputePrefixSchema,
  type FinanceNativeDisputePrefix } from '@nessie/schemas/finance-native-disputes'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { FinanceNativeReadSnapshotSchema, parseRead, refuseRead,
  type FinanceNativeReadPoint } from '../finance-native-read/boundary.js'
import { admitNativeRead, withNativeSnapshot, type ReadDb } from '../finance-native-read/snapshot.js'
import { evaluateFinanceNativeDisputeHistory } from './history.js'
import { FinanceNativeDisputeError } from './errors.js'
import { assertFinanceNativeDisputeClosure, loadFinanceNativeDisputeAllocations,
  loadFinanceNativeDisputeHistory, loadFinanceNativeDisputeInvoices, requireFinanceNativeDisputeProtocol } from './storage.js'

export const FinanceNativeDisputeHistoryQuerySchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  invoiceIds: z.array(FinanceNativeIdSchema).max(FINANCE_NATIVE_DISPUTE_LIMITS.invoices)
    .refine(ids => new Set(ids).size === ids.length, 'Unique invoice ids required'),
}).strict()
export type FinanceNativeDisputeHistoryQuery = z.input<typeof FinanceNativeDisputeHistoryQuerySchema>
/** Internal composition seam. Caller must already own canonical admission and this exact read-only snapshot. */
export async function readFinanceNativeDisputePrefix(tx: ReadDb, point: FinanceNativeReadPoint,
  requestedIds: readonly string[]): Promise<FinanceNativeDisputePrefix> {
  const invoiceIds = [...requestedIds].sort()
  if (invoiceIds.length > FINANCE_NATIVE_DISPUTE_LIMITS.invoices || new Set(invoiceIds).size !== invoiceIds.length)
    return refuseRead('invalid_request')
  await requireFinanceNativeDisputeProtocol(tx)
  await assertFinanceNativeDisputeClosure(tx, point)
  const originals = await loadFinanceNativeDisputeInvoices(tx, point, invoiceIds)
  const history = await loadFinanceNativeDisputeHistory(tx, point, invoiceIds)
  const allocations = await loadFinanceNativeDisputeAllocations(tx, point, invoiceIds)
  if (history.reduce((count, item) => count + (item.resolution ? 2 : 1), 0)
    > FINANCE_NATIVE_DISPUTE_LIMITS.eventsPerPrefix) return refuseRead('limit_exceeded')
  const invoices = originals.map(invoice => evaluateFinanceNativeDisputeHistory(invoice,
    history.filter(item => item.dispute.invoiceId === invoice.invoiceId), allocations.get(invoice.invoiceId) ?? []))
  const basis = { protocol: FINANCE_NATIVE_DISPUTE_PROTOCOL, point, invoiceIds, history, invoices }
  return FinanceNativeDisputePrefixSchema.parse({ invoiceIds, history, invoices, coverage: {
    protocol: FINANCE_NATIVE_DISPUTE_PROTOCOL, ...point, state: 'complete', scope: 'recorded_native_only',
    origin: 'native_ledger_genesis', externalDisputes: 'not_assessed', unrecordedDisputes: 'not_assessed',
    commitment: financeNativeHash(basis),
  } })
}
/** Human-facing transport adapter uses this service, never the internal transaction reader alone. */
export function readFinanceNativeDisputeHistory(db: PrismaClient, actor: AuthorizedActionContext,
  input: FinanceNativeDisputeHistoryQuery, runtime?: FinanceNativeRuntime) {
  const query = parseRead(FinanceNativeDisputeHistoryQuerySchema, input)
  return admitNativeRead(db, actor, ['finance_invoice'], current => withNativeSnapshot(db, current,
    query.snapshot, null, async (tx, point) => {
      try { return await readFinanceNativeDisputePrefix(tx, point, query.invoiceIds) }
      catch (error) {
        if (!(error instanceof FinanceNativeDisputeError)) throw error
        return refuseRead(error.code === 'protocol_unavailable' ? 'source_unavailable'
          : error.code === 'not_found' ? 'not_found' : error.code === 'limit_exceeded' ? 'limit_exceeded' : 'invalid_history')
      }
    }), runtime)
}
