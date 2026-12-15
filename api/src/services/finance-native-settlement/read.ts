import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import { admitNativeRead, withNativeSnapshot, eventWindow } from '../finance-native-read/snapshot.js'
import { loadSettlement } from '../finance-native-read/settlements.js'
import { checkReadCursor, decodeReadCursor, encodeReadCursor, parseRead, readIdentity, refuseRead,
  type FinanceNativeReadPoint } from '../finance-native-read/boundary.js'
import { FinanceNativeSettlementInventoryQuerySchema, FinanceNativeSettlementDetailQuerySchema,
  type FinanceNativeSettlementInventoryQuery, type FinanceNativeSettlementDetailQuery } from './contract.js'

const coverage = (point: FinanceNativeReadPoint) => ({ basis: 'native_recorded_only' as const, point,
  settlements: 'complete' as const, externalBooks: 'not_assessed' as const })
/** Settlement evidence only. Capacities/allocations/refunds use the existing financial reader and its grants. */
export const createFinanceNativeSettlementReadService = (db: PrismaClient) => Object.freeze({
  listSettlements(actor: AuthorizedActionContext, input: FinanceNativeSettlementInventoryQuery,
    runtime?: FinanceNativeRuntime) {
    const query = parseRead(FinanceNativeSettlementInventoryQuerySchema, input)
    return admitNativeRead(db, actor, ['finance_settlement'], current => {
      const cursor = decodeReadCursor(query.cursor)
      return withNativeSnapshot(db, current, query.snapshot, cursor, async (tx, point) => {
        if (query.filter && (query.filter.client.organizationId !== point.organizationId
          || query.filter.client.teamId !== point.teamId)) return refuseRead('invalid_request')
        const identity = readIdentity({ point, kind: 'settlement', filter: query.filter, limit: query.limit,
          order: 'settlement_id_ascending' })
        checkReadCursor(cursor, point, identity, 'document')
        const ids = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT s.id
          FROM finance_native_settlements s JOIN finance_native_events e
            ON e.ledger_id = s.ledger_id AND e.operation_id = s.operation_id
          WHERE ${eventWindow(point)}
            ${query.filter ? Prisma.sql`AND s.economic_debtor = ${JSON.stringify(query.filter.client)}::jsonb` : Prisma.empty}
            ${cursor ? Prisma.sql`AND s.id > ${cursor.after}::uuid` : Prisma.empty}
          ORDER BY s.id LIMIT ${query.limit + 1}`)
        const more = ids.length > query.limit
        const settlements = []
        for (const { id } of ids.slice(0, query.limit)) settlements.push(await loadSettlement(tx, point, id))
        const after = more ? settlements.at(-1)?.value.id ?? null : null
        return { settlements, snapshot: point, sourceIdentity: identity, filter: query.filter,
          pageCoverage: more ? 'page' as const : 'exhausted' as const,
          nextCursor: after ? encodeReadCursor(point, identity, after) : null, coverage: coverage(point),
          evidenceMeaning: 'recorded_observation' as const, bankExecution: 'not_performed' as const }
      })
    }, runtime)
  },
  getSettlement(actor: AuthorizedActionContext, input: FinanceNativeSettlementDetailQuery,
    runtime?: FinanceNativeRuntime) {
    const query = parseRead(FinanceNativeSettlementDetailQuerySchema, input)
    return admitNativeRead(db, actor, ['finance_settlement'], current =>
      withNativeSnapshot(db, current, query.snapshot, null, async (tx, point) => ({
        settlement: await loadSettlement(tx, point, query.settlementId), snapshot: point, coverage: coverage(point),
        evidenceMeaning: 'recorded_observation' as const, bankExecution: 'not_performed' as const,
      })), runtime)
  },
})
export type FinanceNativeSettlementReadService = ReturnType<typeof createFinanceNativeSettlementReadService>
export type FinanceNativeSettlementInventory = Awaited<ReturnType<FinanceNativeSettlementReadService['listSettlements']>>
export type FinanceNativeSettlementDetail = Awaited<ReturnType<FinanceNativeSettlementReadService['getSettlement']>>
