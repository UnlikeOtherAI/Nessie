import { prepareSavedActorAuthority, unionDeepWaterRunSources, type DeepWaterBriefRun } from '@nessie/runtime'
import { HumanAuthorityDeferredError } from './human-authority.js'
import type { DeepWaterRunBinderContext } from './deepwater-run-binder-context.js'

/** Current tool admission cannot replace the research's captured original custody. */
export const authorizeDeepWaterBoundMutation = async (
  ctx: DeepWaterRunBinderContext, run: DeepWaterBriefRun, addSources: boolean,
): Promise<boolean> => {
  if (!run.requestedByUserId || !run.authorityActorContext) return false
  const prepared = await prepareSavedActorAuthority(ctx.prisma, {
    organizationId: run.organizationId, teamId: run.teamId, userId: run.requestedByUserId,
    origin: run.authorityActorContext,
  }, undefined, ctx.sourceActor)
  if (prepared.decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
  if (prepared.decision.status !== 'allowed') return false
  return ctx.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM product_integration_runs WHERE id = ${run.id}::uuid FOR UPDATE`
    const current = await tx.productIntegrationRun.findUnique({ where: { id: run.id } })
    if (!current || current.organizationId !== run.organizationId || current.teamId !== run.teamId
      || current.requestedByUserId !== run.requestedByUserId || current.connectorId !== run.connectorId
      || current.channelId !== run.channelId || current.threadId !== run.threadId) return false
    const decision = await prepared.consume(tx, current.authorityActorContext)
    if (decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
    if (decision.status !== 'allowed') return false
    if (addSources) await unionDeepWaterRunSources(tx, {
      organizationId: run.organizationId, runId: run.id,
      sourceScopes: ctx.consumedSources.list(),
      disclosureSources: ctx.consumedSources.privateConversationSources(),
    })
    return true
  })
}
