import type { PrismaClient } from '@prisma/client'
import { inheritRunContextFields } from '@nessie/team-admin'
import { resolveLiveEntitlements } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { loadRunCheckpointForRun } from './checkpoint.js'
import { resolveDisclosureViewer } from './disclosure-viewer.js'
import { authorizeContextSources } from './context-source-authority.js'
import { readContextView, ContextDurabilityError } from './context-state-store.js'
import { runContextScope } from './context-assignment.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** A live reply resumes the exact claimed predecessor before funding or setup can spend. */
export const admitReplyCheckpoint = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext): Promise<void> => {
  if (!payload.interactive || payload.actorContext.actor.actorType !== 'user'
    || context.run.continuationOfRunId || context.run.restartOfRunId
    || context.run.delegationInvocationId) return
  const userId = payload.actorContext.actionContext.effectiveUserId ?? payload.actorContext.actor.actorId
  const entitlements = await resolveLiveEntitlements(deps.prisma, {
    organizationId: context.channel.organizationId, userId,
    uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
  })
  const viewer = await resolveDisclosureViewer(deps.prisma, payload, context.channel.organizationId,
    context.channel.owningTeamId ?? context.channel.teamId, entitlements)
  if (viewer.kind === 'denied') return
  const fields = await deps.prisma.$transaction(async tx => {
    const checkpoint = await loadRunCheckpointForRun(tx as PrismaClient, {
      agentId: context.agent.id, principalUserId: context.run.principalUserId ?? null,
      resumer: viewer, rootMessageId: context.replyRootMessageId ?? null,
      runId: context.run.id, threadId: context.run.threadId, ordinaryReplyOnly: true,
    })
    if (!checkpoint) return null
    const source = await tx.run.findUniqueOrThrow({ where: { id: checkpoint.sourceRunId } })
    if (source.goalOwnerKind || source.goalOwnerId) {
      throw new ContextDurabilityError('A Goal checkpoint requires its explicit owner resume')
    }
    const view = await readContextView(tx as PrismaClient, source.id)
    if (view) {
      const scope = runContextScope(payload, context)
      if (view.manifest.scope.team !== scope.team || view.manifest.scope.principal !== scope.principal) {
        throw new ContextDurabilityError('Paused work belongs to another actor or selected team')
      }
      await authorizeContextSources(deps, payload, context, view.sourceReceipts)
    }
    const inherited = { ...inheritRunContextFields(source, source.id), continuationOfRunId: source.id }
    const updated = await tx.run.updateMany({ where: { id: context.run.id,
      continuationOfRunId: null, status: { in: ['pending', 'running'] } }, data: inherited })
    if (updated.count !== 1) throw new ContextDurabilityError('Reply predecessor binding lost its admission race')
    return inherited
  })
  if (fields) Object.assign(context.run, fields)
}
