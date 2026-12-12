import { consumeFinanceNativeSourceDelivery, financeNativeSourceBinding, revalidateConsumedFinanceNativeSource,
  type FinanceNativeSourceDelivery } from '@nessie/runtime/finance-native-source'
import { AgentIdSchema, ChannelIdSchema, ThreadIdSchema,
  type AuthorizedActionContext, type RunExecuteJobPayload } from '@nessie/schemas'
import type { AdmittedSourceVersion } from './disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const assertPlacement = (actor: AuthorizedActionContext, context: RunContext): void => {
  if (actor.tenant.organizationId !== context.channel.organizationId
    || actor.tenant.teamId !== (context.channel.owningTeamId ?? context.channel.teamId)
    || actor.actionContext.channelId !== context.channel.id || actor.actionContext.threadId !== context.run.threadId
    || (actor.actionContext.agentId ?? (actor.actor.actorType === 'agent' ? actor.actor.actorId : null)) !== context.agent.id)
    throw new Error('Native Finance source placement does not match this run')
}
/** Called by a supported native adapter before protected bytes or diagnostics enter its tool result. */
export const admitNativeFinanceSource = async (deps: Pick<ExecutionDependencies, 'prisma'>,
  actor: AuthorizedActionContext, context: RunContext, delivery: FinanceNativeSourceDelivery,
): Promise<AdmittedSourceVersion> => {
  assertPlacement(actor, context)
  return consumeFinanceNativeSourceDelivery(deps.prisma, delivery, context.consumedSources,
    financeNativeSourceBinding(actor, context.run.id))
}
/** Original source access, source version and destination are rechecked at every retained-context boundary. */
export const authorizeNativeFinanceSource = async (deps: Pick<ExecutionDependencies, 'prisma'>,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>, context: RunContext, source: AdmittedSourceVersion,
): Promise<void> => {
  if (source.kind !== 'finance_native' || !source.financeNative)
    throw new Error('A retained native Finance source cannot be traced')
  // The tool is the source's originally admitted tool, not a new provider-call tool or a grant.
  // Its live explicit policy is consumed by the original canonical Finance access closure.
  const actor = { ...payload.actorContext, actionContext: { ...payload.actorContext.actionContext,
    agentId: AgentIdSchema.parse(context.agent.id), channelId: ChannelIdSchema.parse(context.channel.id),
    threadId: ThreadIdSchema.parse(context.run.threadId),
    toolId: source.financeNative.binding.toolId } }
  assertPlacement(actor, context)
  await revalidateConsumedFinanceNativeSource(deps.prisma, context.consumedSources, source,
    financeNativeSourceBinding(actor, context.run.id))
}
