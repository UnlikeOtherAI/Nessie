import type { Prisma, PrismaClient } from '@prisma/client'
import { blockDeepWaterDelivery, prepareSavedActorAuthority, settleDeepWaterPersonAction, type DeepWaterBriefRun,
  type HumanAuthorityAdmission, type PreparedSavedActorAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema, DeepWaterBriefActionJobPayloadSchema, type UoaSessionIdentity,
  type DeepWaterBriefActionJobPayload } from '@nessie/schemas'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'

type Binding = Pick<DeepWaterBriefRun, 'organizationId' | 'teamId' | 'requestedByUserId'
  | 'connectorId' | 'channelId' | 'threadId'>
const bindingOf = (run: Binding) => JSON.stringify([run.organizationId, run.teamId,
  run.requestedByUserId, run.connectorId, run.channelId, run.threadId])
type ActionSource = { binding: string; id: string; userId: string; owner: boolean;
  prepared: PreparedSavedActorAuthority }
export type DeepWaterSourceDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  sourceAuthority?: { runId: string; binding: string; prepared: PreparedSavedActorAuthority; action?: ActionSource }
}

/** Addressing facts never supply custody. Only the immutable captured actor carries its original reference. */
export const deepWaterSourceIdentity = (run: DeepWaterBriefRun): UoaSessionIdentity | undefined => {
  const parsed = AuthorizedActionContextSchema.safeParse(run.authorityActorContext)
  return parsed.success ? parsed.data.actionContext.uoaIdentity : undefined
}

const isOwner = async (db: PrismaClient | Prisma.TransactionClient, run: Binding,
  userId: string, prepared: PreparedSavedActorAuthority): Promise<boolean> => {
  const decision = prepared.decision
  if (decision.status !== 'allowed') return false
  const facts = decision.entitlements
  if (facts.kind === 'uoa') return ['owner', 'admin'].includes(facts.organizationRole)
    || ['owner', 'admin'].includes(facts.teamRoles[prepared.actorContext?.actionContext.uoaIdentity?.teamId ?? run.teamId] ?? '')
  return await db.organizationMember.count({ where: { organizationId: run.organizationId,
    userId, deactivatedAt: null, role: { in: ['owner', 'admin'] } } }) > 0
}

/** Prepare each original independently before locks, using the application's existing factory. */
export const prepareDeepWaterSource = async <T extends DeepWaterSourceDeps>(
  deps: T, run: DeepWaterBriefRun, action?: DeepWaterBriefActionJobPayload,
): Promise<T | null> => {
  const owner = action?.actor.role === 'owner'
  if (owner && action.action.kind !== 'cancel') return holdAction(deps, run, action)
  if (action && !owner && action.actor.userId !== run.requestedByUserId) return null
  let actionSource: ActionSource | undefined
  if (action) {
    if (!action.sourceActor) return holdAction(deps, run, action)
    const prepared = await prepareSavedActorAuthority(deps.prisma, {
      organizationId: run.organizationId, teamId: run.teamId, userId: action.actor.userId,
      origin: action.sourceActor,
    }, deps.humanAuthorityAdmission)
    if (prepared.decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
    if (prepared.decision.status !== 'allowed') return holdAction(deps, run, action)
    if (owner && !await isOwner(deps.prisma, run, action.actor.userId, prepared)) return holdAction(deps, run, action)
    actionSource = { binding: JSON.stringify(DeepWaterBriefActionJobPayloadSchema.parse(action)),
      id: action.actionId, userId: action.actor.userId, owner: Boolean(owner), prepared }
  }
  let prepared = actionSource?.prepared
  if (!owner) {
    if (!run.requestedByUserId || !run.authorityActorContext) return hold(deps, run)
    prepared = await prepareSavedActorAuthority(deps.prisma, {
      organizationId: run.organizationId, teamId: run.teamId, userId: run.requestedByUserId,
      origin: run.authorityActorContext,
    }, deps.humanAuthorityAdmission)
    if (prepared.decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
    if (prepared.decision.status !== 'allowed') return hold(deps, run)
  }
  if (!prepared) return null
  return { ...deps, sourceAuthority: { runId: run.id, binding: bindingOf(run), prepared, action: actionSource } }
}

/** Ending only this action's busy state grants no effect or authority to a later login. */
const holdAction = async <T extends DeepWaterSourceDeps>(deps: T, run: DeepWaterBriefRun,
  action: DeepWaterBriefActionJobPayload): Promise<null> => {
  await deps.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM product_integration_runs WHERE id = ${run.id}::uuid FOR UPDATE`
    const current = await tx.queueJob.findUnique({ where: {
      idempotencyKey: `deep-water-brief-action:${run.id}:${action.actionId}` }, select: { payload: true } })
    const parsed = DeepWaterBriefActionJobPayloadSchema.safeParse(current?.payload)
    if (!parsed.success || parsed.data.runId !== run.id || parsed.data.organizationId !== run.organizationId
      || JSON.stringify(parsed.data) !== JSON.stringify(DeepWaterBriefActionJobPayloadSchema.parse(action))) return
    await settleDeepWaterPersonAction(tx, {
      organizationId: run.organizationId, runId: run.id, actionId: action.actionId, errorCode: 'identity_required',
    })
  })
  return null
}

const hold = async <T extends DeepWaterSourceDeps>(deps: T, run: DeepWaterBriefRun): Promise<null> => {
  await deps.prisma.$transaction(tx => blockDeepWaterDelivery(tx, {
    organizationId: run.organizationId, runId: run.id, reason: 'requester_identity_changed',
  }))
  return null
}

const requireAllowed = async (prepared: PreparedSavedActorAuthority, tx: Prisma.TransactionClient, origin: unknown) => {
  const decision = await prepared.consume(tx, origin)
  if (decision.status !== 'allowed') {
    throw new HumanAuthorityDeferredError(decision.status === 'denied' ? 'denied' : 'unavailable')
  }
}

/** Same-row/source comparison and opaque consumption perform no HTTP. */
export const consumeDeepWaterSource = async (
  tx: Prisma.TransactionClient, source: NonNullable<DeepWaterSourceDeps['sourceAuthority']>, dispatch = false,
): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM product_integration_runs WHERE id = ${source.runId}::uuid FOR UPDATE`
  const run = await tx.productIntegrationRun.findUnique({ where: { id: source.runId }, select: {
    organizationId: true, teamId: true, requestedByUserId: true, connectorId: true, channelId: true,
    threadId: true, authorityActorContext: true, scopeJson: true, result: true,
  } })
  if (!run || bindingOf(run) !== source.binding) throw new HumanAuthorityDeferredError('denied')
  if (source.action) {
    const job = await tx.queueJob.findUnique({ where: {
      idempotencyKey: `deep-water-brief-action:${source.runId}:${source.action.id}` }, select: { payload: true } })
    const payload = job?.payload as { sourceActor?: unknown; runId?: unknown; organizationId?: unknown } | undefined
    if (payload?.runId !== source.runId || payload.organizationId !== run.organizationId) {
      throw new HumanAuthorityDeferredError('denied')
    }
    const parsed = DeepWaterBriefActionJobPayloadSchema.safeParse(job?.payload)
    if (!parsed.success || JSON.stringify(parsed.data) !== source.action.binding) {
      throw new HumanAuthorityDeferredError('denied')
    }
    await requireAllowed(source.action.prepared, tx, payload.sourceActor)
    if (source.action.owner && !await isOwner(tx, run, source.action.userId, source.action.prepared)) {
      throw new HumanAuthorityDeferredError('denied')
    }
    if (dispatch) {
      const state = run.scopeJson as { pendingAction?: { actionId?: string } } | null
      const legacy = run.result as { ledgerCancel?: { actionId?: string } } | null
      if ((state ? state.pendingAction?.actionId : legacy?.ledgerCancel?.actionId) !== source.action.id) {
        throw new HumanAuthorityDeferredError('denied')
      }
    }
  }
  if (!source.action?.owner) await requireAllowed(source.prepared, tx, run.authorityActorContext)
}
