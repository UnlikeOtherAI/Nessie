import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient, type FinanceDraftOperation } from '@prisma/client'
import { canonicalExecutorJson, FinanceDraftReceiptSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { draftFailure } from './errors.js'

export const financeDraftHash = (value: unknown) => createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')
export const financeDraftOperationScope = (actor: AuthorizedActionContext, key: string) => ({
  organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, actorId: actor.actor.actorId, key,
})
export const lockFinanceDraftTeam = (tx: Prisma.TransactionClient, organizationId: string, teamId: string) =>
  tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(
    ${'finance-drafts:' + organizationId + ':' + teamId}::text, 0))`)
export const financeDraftReceipt = async (tx: Pick<PrismaClient, 'financeDraftEvent'>,
  operation: FinanceDraftOperation) => {
  if (operation.outcome !== 'committed') draftFailure(409, 'FINANCE_DRAFT_OPERATION_UNRESOLVED')
  const event = await tx.financeDraftEvent.findUnique({ where: { operationId: operation.id } })
  if (!event) draftFailure(409, 'FINANCE_DRAFT_OPERATION_UNRESOLVED')
  return FinanceDraftReceiptSchema.parse({ operationId: operation.id, key: operation.key,
    contractVersion: operation.contractVersion, inputHash: operation.inputHash, draftId: operation.draftId,
    revision: operation.revision, action: operation.action, outcome: operation.outcome,
    committedAt: operation.committedAt.toISOString(), eventSequence: event!.sequence.toString(),
    actor: { type: 'user', id: operation.actorId, subject: operation.actorSubject } })
}
export const findFinanceDraftOperation = (tx: Pick<PrismaClient, 'financeDraftOperation'>,
  actor: AuthorizedActionContext, key: string) => tx.financeDraftOperation.findUnique({ where: {
    organizationId_teamId_actorId_key: financeDraftOperationScope(actor, key),
  } })
export const readFinanceDraftOperation = (prisma: PrismaClient, actor: AuthorizedActionContext,
  key: string) => prisma.$transaction(async tx => {
  await lockFinanceDraftTeam(tx, actor.tenant.organizationId, actor.tenant.teamId!)
  return findFinanceDraftOperation(tx, actor, key)
})
export const replayFinanceDraftOperation = async (tx: Pick<PrismaClient, 'financeDraftEvent'>,
  existing: FinanceDraftOperation, hash: string) => {
  if (existing.inputHash !== hash) draftFailure(409, 'FINANCE_DRAFT_KEY_CONFLICT')
  return { receipt: await financeDraftReceipt(tx, existing), replayed: true }
}
