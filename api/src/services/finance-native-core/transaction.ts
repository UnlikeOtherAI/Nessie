import { financeNativeOperationRequirement } from '@nessie/schemas/finance-native-source'
import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { z } from 'zod'
import { FinanceNativeReceiptSchema, type AuthorizedActionContext, type FinanceNativeAction,
  type FinanceNativeAttribution, type FinanceNativeMutationResult, type FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeInvoicePrepareSchema, FinanceNativeCreditPrepareSchema,
  FinanceNativeInvoiceFinalizeSchema, FinanceNativeCreditFinalizeSchema } from '@nessie/schemas/finance-native-legal'
import { FinanceNativeAccessError, prepareFinanceNativeAccess,
  type FinanceNativeRuntime } from '../finance-native-access.js'
import { financeNativeInputCommitment, freezeFinanceNativeIntent } from './commitment.js'
import { FinanceNativeCoreError, refuseFinanceNativeCore as refuse } from './errors.js'
import { FinanceCashError } from '../finance-cash/values.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { FinanceEntityError, resolveFinanceEntityKey, type FinanceEntityRef } from '../finance-entities/scope.js'

type Command = { contractVersion: 1; ledgerId: string; key: string }
export type FinanceNativeTransaction = {
  readonly tx: Prisma.TransactionClient
  readonly organizationId: string
  readonly teamId: string
  readonly ledgerId: string
  readonly operationId: string
  readonly actor: AuthorizedActionContext
  readonly action: FinanceNativeAction
  readonly inputHash: string
  readonly command: unknown
}
/** Trusted service code, never a request payload or runtime-provided callback. Validate locks/source/rules here. */
export type FinanceNativeWriter<C extends Command> = {
  readonly schema: z.ZodType<C>
  readonly action: FinanceNativeAction
  prepare(context: FinanceNativeTransaction, command: C): Promise<{
    resultId: string
    apply(): Promise<void>
  }>
}
export const financeNativeRequirement = financeNativeOperationRequirement
export const financeNativeAttribution = (actor: AuthorizedActionContext): FinanceNativeAttribution => {
  const humanSubject = actor.actionContext.uoaIdentity?.subject
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId)
  if (!humanSubject) return refuse('scope_not_found')
  return { humanSubject, agentId: actor.actionContext.agentId
    ?? (actor.actor.actorType === 'agent' ? actor.actor.actorId : null) }
}
export const lockFinanceNativeLedger = async (tx: Prisma.TransactionClient, ledgerId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(
    hashtextextended('finance-native:' || ${ledgerId}::uuid::text, 0))`
}
export const lockFinanceNativeTeamSetup = async (tx: Prisma.TransactionClient,
  organizationId: string, teamId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(
    'finance-native-scope:' || ${organizationId}::uuid::text || ':' || ${teamId}::uuid::text, 0))`
}
export const financeNativeReceipt = (row: Prisma.FinanceNativeOperationGetPayload<{ include: { event: true } }>) => {
  if (!row.event) return refuse('transaction_failed')
  return FinanceNativeReceiptSchema.parse({ id: row.id, ledgerId: row.ledgerId, key: row.key,
    contractVersion: row.contractVersion, action: row.action, inputHash: row.inputHash, resultId: row.resultId,
    actor: { humanSubject: row.humanSubject, agentId: row.agentId }, outcome: 'committed',
    sequence: row.event.sequence.toString(), knownAt: row.event.knownAt.toISOString(),
    effectiveAt: row.event.effectiveAt.toISOString() })
}

/** One original attempt; never refresh its authority inside locks, on replay or at response delivery. */
export const executeFinanceNativeMutation = async <C extends Command>(db: PrismaClient,
  source: AuthorizedActionContext, input: unknown, writer: FinanceNativeWriter<C>,
  runtime?: FinanceNativeRuntime,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>,
  entityRef?: FinanceEntityRef): Promise<FinanceNativeMutationResult> => {
  const action = writer.action
  const command = writer.schema.parse(input)
  // Validate the action's full strict payload without replacing the writer's already parsed intent.
  if (action === 'invoice.prepare') FinanceNativeInvoicePrepareSchema.parse(command)
  if (action === 'credit.prepare') FinanceNativeCreditPrepareSchema.parse(command)
  if (action === 'invoice.issue') FinanceNativeInvoiceFinalizeSchema.parse(command)
  if (action === 'credit.issue') FinanceNativeCreditFinalizeSchema.parse(command)
  freezeFinanceNativeIntent(command)
  const inputHash = financeNativeInputCommitment(action, command)
  const access = await prepareFinanceNativeAccess(db, source, financeNativeRequirement(action), runtime,
    { pairedAssociationRemap: action === 'association.remap' })
  // Refuse unsupported agent output before any work. No independent view grant is added to an effect.
  await access.recheckDelivery(db)
  let result: FinanceNativeMutationResult
  try {
    result = await db.$transaction(async tx => {
      if (action === 'invoice.prepare' || action === 'invoice.issue') await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(
        ${'finance-drafts:' + access.organizationId + ':' + access.teamId}::text, 0))`
      if (action === 'issuer.configure') await lockFinanceNativeTeamSetup(tx, access.organizationId, access.teamId)
      await lockFinanceNativeLedger(tx, command.ledgerId)
      await access.lockForCommit(tx)
      const actor = await access.consume(tx)
      const resolvedEntity = await resolveFinanceEntityKey(
        tx,
        { organizationId: access.organizationId, teamId: access.teamId },
        entityRef?.entityId ?? entityRef?.entityKey,
      )
      const scope = { id: command.ledgerId, organizationId: access.organizationId, teamId: access.teamId }
      let ledger = await tx.financeNativeLedger.findFirst({
        where: scope,
        select: { id: true, entityKey: true },
      })
      if (ledger && (entityRef?.entityId || entityRef?.entityKey) && ledger.entityKey !== resolvedEntity.entityKey) {
        return refuse('scope_not_found')
      }
      if (!ledger && action === 'issuer.configure') {
        const existing = await tx.financeNativeLedger.findFirst({
          where: {
            organizationId: access.organizationId,
            teamId: access.teamId,
            entityKey: resolvedEntity.entityKey,
          },
          select: { id: true },
        })
        if (existing) return refuse('setup_namespace_conflict')
        await access.consume(tx)
        await tx.financeNativeLedger.createMany({
          data: {
            ...scope,
            entityKey: resolvedEntity.entityKey,
            entityId: resolvedEntity.entityId,
          },
          skipDuplicates: true,
        })
        ledger = await tx.financeNativeLedger.findFirst({
          where: scope,
          select: { id: true, entityKey: true },
        })
      }
      if (!ledger) return refuse('scope_not_found')
      const original = await tx.financeNativeOperation.findFirst({
        where: { ledgerId: command.ledgerId, key: command.key }, include: { event: true },
      })
      const attribution = financeNativeAttribution(actor)
      if (original) {
        if (original.action !== action || original.contractVersion !== command.contractVersion
          || original.inputHash !== inputHash || original.humanSubject !== attribution.humanSubject
          || original.agentId !== attribution.agentId) return refuse('operation_collision')
        await approval?.check(tx, true)
        await access.consume(tx)
        return { receipt: financeNativeReceipt(original), replayed: true }
      }
      const operationId = randomUUID()
      const context: FinanceNativeTransaction = { tx, organizationId: access.organizationId,
        teamId: access.teamId, ledgerId: command.ledgerId, operationId, actor,
        action, inputHash, command }
      await approval?.check(tx, false)
      const effect = await writer.prepare(context, command)
      await access.consume(tx)
      await tx.financeNativeOperation.create({ data: { id: operationId, ledgerId: command.ledgerId,
        key: command.key, contractVersion: 1, inputHash, ...attribution,
        action, resultId: effect.resultId } })
      await effect.apply()
      await tx.financeNativeEvent.create({ data: { ledgerId: command.ledgerId, sequence: 0n,
        operationId, kind: action, entityId: effect.resultId, effectiveAt: new Date(0) } })
      const committed = await tx.financeNativeOperation.findFirstOrThrow({
        where: { ledgerId: command.ledgerId, id: operationId }, include: { event: true },
      })
      const receipt = financeNativeReceipt(committed)
      await approval?.complete(tx, receipt)
      await access.consume(tx)
      return { receipt, replayed: false }
    }, { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: approval ? 30000 : 15000 })
  } catch (error) {
    await access.recheckDelivery(db)
    // An unknown or archived business is refused before anything is written.
    if (error instanceof FinanceNativeCoreError || error instanceof FinanceNativeAccessError
      || error instanceof FinanceEntityError
      || approval && error instanceof FinanceCashError) throw error
    // A transaction/transport error is not evidence of non-acceptance; reconcile the original key.
    throw new FinanceNativeCoreError('transaction_failed', error)
  }
  await access.recheckDelivery(db)
  return result
}
