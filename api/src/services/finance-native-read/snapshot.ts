import { Prisma, type PrismaClient } from '@prisma/client'
import type { FinanceNativeSourceSelection } from '@nessie/schemas/finance-native-source'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceMoneyError } from '../finance-money/index.js'
import { protectFinanceNativeHumanRead, requireFinanceNativeReadSelection, withFinanceNativeRead,
  type FinanceNativeRequirement, type FinanceNativeRuntime,
  FinanceNativeAccessError } from '../finance-native-access.js'
import { FinanceNativeReadError, refuseRead, type FinanceNativeReadPoint,
  type FinanceNativeReadSnapshot, type ReadCursor } from './boundary.js'

export type ReadDb = Prisma.TransactionClient
export type ReadResource = FinanceNativeRequirement['resourceType']
export const financialReadResources = Object.freeze<ReadResource[]>([
  'finance_invoice', 'finance_credit', 'finance_settlement'])
export const activityReadResources = Object.freeze<ReadResource[]>(['finance_issuer', ...financialReadResources])
/** Reuse canonical admission/delivery for every included resource; never reuse a persisted actor receipt. */
export function admitNativeRead<T>(db: PrismaClient, actor: AuthorizedActionContext, resources: readonly ReadResource[],
  work: (current: AuthorizedActionContext) => Promise<T>, runtime?: FinanceNativeRuntime,
  selection?: FinanceNativeSourceSelection): Promise<T> {
  const runWork = (current: AuthorizedActionContext) => work(current).catch(error => {
    if (error instanceof FinanceMoneyError) return refuseRead('invalid_history')
    if (error instanceof FinanceNativeReadError || error instanceof FinanceNativeAccessError) throw error
    // Database diagnostics and invalid retained JSON must not leak private source values.
    return refuseRead('storage_unavailable')
  })
  const isHumanDirect = actor.actor.actorType === 'user' && !actor.actionContext.agentId
    && !actor.actionContext.toolId && !runtime?.sourceDelivery
  if (isHumanDirect && resources.length > 0) {
    requireFinanceNativeReadSelection(actor, runtime, selection)
    return protectFinanceNativeHumanRead(db, actor, resources, runWork)
  }
  const visit = (index: number, current: AuthorizedActionContext): Promise<T> => {
    const resource = resources[index]
    if (resource) return withFinanceNativeRead(db, current, resource,
      next => visit(index + 1, next), runtime, selection)
    return runWork(current)
  }
  return visit(0, actor)
}
export const eventWindow = (point: FinanceNativeReadPoint, alias: 'e' | 're' = 'e'): Prisma.Sql => {
  const e = Prisma.raw(alias)
  return Prisma.sql`${e}.ledger_id = ${point.ledgerId}::uuid AND ${e}.sequence <= ${BigInt(point.throughSequence)}
    AND ${e}.known_at <= (${point.knownThrough}::timestamptz AT TIME ZONE 'UTC')
    AND ${e}.effective_at <= (${point.effectiveThrough}::timestamptz AT TIME ZONE 'UTC')`
}
export async function withNativeSnapshot<T>(db: PrismaClient, actor: AuthorizedActionContext,
  request: FinanceNativeReadSnapshot, cursor: ReadCursor | null,
  work: (tx: ReadDb, point: FinanceNativeReadPoint) => Promise<T>): Promise<T> {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    const rows = await tx.$queryRaw<Array<{ id: string; sequence: bigint; now: Date }>>(Prisma.sql`
      SELECT id, last_sequence AS sequence, date_trunc('milliseconds',clock_timestamp()) AS now
      FROM finance_native_ledgers WHERE id = ${request.ledgerId}::uuid
      AND organization_id = ${actor.tenant.organizationId}::uuid AND team_id = ${actor.tenant.teamId}::uuid`)
    const ledger = rows[0]
    if (!ledger) return refuseRead('not_found')
    const now = ledger.now.toISOString()
    const point: FinanceNativeReadPoint = { ledgerId: ledger.id, organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId!, throughSequence: request.throughSequence ?? cursor?.point.throughSequence
        ?? ledger.sequence.toString(), knownThrough: request.knownThrough ?? cursor?.point.knownThrough ?? now,
      effectiveThrough: request.effectiveThrough ?? cursor?.point.effectiveThrough ?? now }
    if (BigInt(point.throughSequence) > ledger.sequence || point.knownThrough > now || point.effectiveThrough > now)
      return refuseRead('invalid_boundary')
    if (cursor && (cursor.point.ledgerId !== point.ledgerId || cursor.point.organizationId !== point.organizationId
      || cursor.point.teamId !== point.teamId)) return refuseRead('invalid_cursor')
    return work(tx, point)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5000, timeout: 20000 })
}
