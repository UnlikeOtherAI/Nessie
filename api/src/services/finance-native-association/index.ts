import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { FinanceNativeAssociationRemapSchema, type AuthorizedActionContext,
  type FinanceNativeMutationResult, type FinanceNativeReceipt } from '@nessie/schemas'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { prepareFinanceNativeAccess, type FinanceNativeRequirement, type FinanceNativeRuntime } from '../finance-native-access.js'
import { executeFinanceNativeMutation } from '../finance-native-core/transaction.js'
import { freezeFinanceNativeIntent } from '../finance-native-core/commitment.js'
import { FinanceNativeCoreError } from '../finance-native-core/errors.js'
import { FinanceNativeAssociationReviewQuerySchema, FinanceNativeAssociationReviewSchema,
  financeNativeAssociationReviewHash, financeNativeAssociationTargetObservation,
  type FinanceNativeAssociationReview, type FinanceNativeAssociationReviewQuery } from './contracts.js'
import { resolveFinanceNativeAssociationTarget, fenceFinanceNativeAssociationTarget,
  type FinanceNativeAssociationCrmDeps, type FinanceNativeAssociationAdmission } from './admission.js'
import { readFinanceNativeAssociationState } from './documents.js'
import { refuseFinanceNativeAssociation as refuse } from './errors.js'

export * from './contracts.js'
export { FinanceNativeAssociationError } from './errors.js'
export type { FinanceNativeAssociationReason } from './errors.js'
export type { FinanceNativeAssociationCrmDeps } from './admission.js'
/** Trusted server configuration only. Do not accept this object in HTTP, MCP or saved intent. */
export type FinanceNativeAssociationRuntime = {
  crm?: FinanceNativeAssociationCrmDeps
  native?: FinanceNativeRuntime
}
const requirement = { resourceType: 'finance_invoice', action: 'assign' } as const

/** Review is read-only preparation under assign, never a grant, debtor transfer or durable CRM copy. */
async function reviewAssociation(db: PrismaClient, source: AuthorizedActionContext, input: unknown,
  runtime: FinanceNativeAssociationRuntime | undefined, accessRequirement: FinanceNativeRequirement,
  kind?: 'invoice' | 'credit'): Promise<FinanceNativeAssociationReview> {
  const query = freezeFinanceNativeIntent(FinanceNativeAssociationReviewQuerySchema.parse(input))
  const access = await prepareFinanceNativeAccess(db, source, accessRequirement, runtime?.native)
  await access.recheckDelivery(db)
  try {
    const actor = await access.consume(db)
    const state = await readFinanceNativeAssociationState(db, access, query)
    if (kind && state.document.kind !== kind) return refuse('target_not_found')
    const admission = await resolveFinanceNativeAssociationTarget(db, actor, query.target, runtime?.crm)
    const target = financeNativeAssociationTargetObservation(admission.resolution)
    // A held provider response cannot bless an association changed during that read.
    const current = await readFinanceNativeAssociationState(db, access, query)
    const reviewHash = financeNativeAssociationReviewHash(query, current.document, current.previous, target)
    if (reviewHash !== financeNativeAssociationReviewHash(query, state.document, state.previous, target))
      return refuse('stale_association')
    await access.recheckDelivery(db)
    return FinanceNativeAssociationReviewSchema.parse({ query, ...current, target, reviewHash,
      meaning: 'reviewed_linkage_only' })
  } catch (error) { await access.recheckDelivery(db); throw error }
}

/** Existing human preparation continues to require document assignment. */
export const prepareFinanceNativeAssociationReview = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeAssociationRuntime) =>
  reviewAssociation(db, actor, input, runtime, requirement)

export const reviewFinanceNativeAssociationProposal = (db: PrismaClient, actor: AuthorizedActionContext,
  kind: 'invoice' | 'credit', input: unknown, runtime: FinanceNativeAssociationRuntime) =>
  reviewAssociation(db, actor, input, runtime,
    { resourceType: kind === 'invoice' ? 'finance_invoice' : 'finance_credit', action: 'view' }, kind)

/** One selected invoice/credit linkage. The kernel owns action/key/actor replay, atomic receipt and event. */
export async function remapFinanceNativeAssociation(db: PrismaClient, source: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeAssociationRuntime,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>, expectedKind?: 'invoice' | 'credit'): Promise<FinanceNativeMutationResult> {
  const command = freezeFinanceNativeIntent(FinanceNativeAssociationRemapSchema.parse(input))
  const query: FinanceNativeAssociationReviewQuery = { contractVersion: command.contractVersion,
    ledgerId: command.ledgerId, documentId: command.documentId, expectedRevision: command.expectedRevision,
    target: command.target, reason: command.reason }
  const access = await prepareFinanceNativeAccess(db, source, requirement, runtime?.native,
    { pairedAssociationRemap: true })
  await access.recheckDelivery(db)
  const actor = await access.consume(db)
  if (expectedKind && !await db.financeNativeDocument.findFirst({
    where: { id: command.documentId, ledgerId: command.ledgerId, kind: expectedKind,
      legalFinalization: { isNot: null },
      operation: { ledger: { organizationId: access.organizationId, teamId: access.teamId } } }, select: { id: true },
  })) return refuse('target_not_found')
  let admission: FinanceNativeAssociationAdmission | undefined
  let sourceFailure: unknown
  try {
    // A matching committed attempt does not depend on current CRM, revision or source availability.
    const original = await db.financeNativeOperation.findFirst({ where: {
      ledgerId: command.ledgerId, key: command.key,
      ledger: { organizationId: access.organizationId, teamId: access.teamId },
    }, select: { id: true } })
    if (!original) {
      const state = await readFinanceNativeAssociationState(db, access, query)
      admission = await resolveFinanceNativeAssociationTarget(db, actor, command.target, runtime?.crm)
      const target = financeNativeAssociationTargetObservation(admission.resolution)
      if (command.reviewHash !== financeNativeAssociationReviewHash(query, state.document, state.previous, target))
        refuse('review_mismatch')
    }
  } catch (error) { sourceFailure = error }
  try {
    // Always reconcile inside the real kernel, including a source failure racing an accepted same-key attempt.
    const result = await executeFinanceNativeMutation(db, actor, command, {
      schema: FinanceNativeAssociationRemapSchema, action: 'association.remap',
      prepare: async (context, intent) => {
        if (sourceFailure) {
          if (sourceFailure instanceof FinanceNativeCoreError) throw sourceFailure
          throw new FinanceNativeCoreError('transaction_failed', sourceFailure)
        }
        if (!admission) return refuse('source_admission_unavailable')
        await access.consume(context.tx)
        await fenceFinanceNativeAssociationTarget(context, admission)
        const state = await readFinanceNativeAssociationState(context.tx, context, query)
        const target = financeNativeAssociationTargetObservation(admission.resolution)
        if (intent.reviewHash !== financeNativeAssociationReviewHash(query, state.document, state.previous, target))
          return refuse('review_mismatch')
        await access.consume(context.tx)
        const id = randomUUID()
        return { resultId: id, apply: async () => {
          await access.consume(context.tx)
          await context.tx.financeNativeAssociation.create({ data: { id, ledgerId: context.ledgerId,
            documentId: intent.documentId, revision: state.previous.revision + 1,
            bindingId: intent.target.authorityBindingId, client: intent.target as Prisma.InputJsonValue,
            reason: intent.reason, operationId: context.operationId } })
          await access.consume(context.tx)
        } }
      },
    }, runtime?.native, approval)
    await access.recheckDelivery(db)
    return result
  } catch (error) {
    await access.recheckDelivery(db)
    throw error
  }
}
