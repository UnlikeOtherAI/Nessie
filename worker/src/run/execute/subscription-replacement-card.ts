import { postAgentCard } from '../pa-tools/agent-card-post.js'
import { parseOrganizationId } from '@nessie/schemas'
import { UiLanguageSchema, UserPreferencesSchema, type AgentModelReplacement, type AgentCardSpec, type SubscriptionModelOption } from '@nessie/schemas'
import { renderAgentCardPlainText, buildAgentModelReplacementCard } from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'

export type SubscriptionReplacementCard = {
  card: AgentCardSpec; binding: AgentModelReplacement; respondentUserIds: string[]
}

export const subscriptionReplacementCard = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  replacement?: { binding: AgentModelReplacement; models: SubscriptionModelOption[] },
): Promise<SubscriptionReplacementCard | undefined> => {
  // Only the subscription owner may receive an actionable repair on their turn.
  if (!replacement || !replacement.models.length
    || context.agent.systemManaged
    || context.agent.ownerUserId !== replacement.binding.ownerUserId
    || replacement.binding.ownerUserId !== (payload.actorContext.actionContext.effectiveUserId
      ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : null))) return undefined
  const user = await deps.prisma.user.findUnique({
    where: { id: replacement.binding.ownerUserId }, select: { preferences: true },
  })
  const preferences = UserPreferencesSchema.safeParse(user?.preferences)
  const language = UiLanguageSchema.safeParse(preferences.success ? preferences.data.language : undefined)
  const card = buildAgentModelReplacementCard({ model: replacement.binding.model, models: replacement.models,
    ...(language.success ? { language: language.data } : {}) })
  return card ? { card, binding: replacement.binding, respondentUserIds: [replacement.binding.ownerUserId] } : undefined
}

export const postSubscriptionReplacementCard = async (
  deps: ExecutionDependencies, context: RunContext, replacement: SubscriptionReplacementCard,
) => {
  const posted = await postAgentCard({
    prisma: deps.prisma, realtimeTransport: deps.realtimeTransport, agentId: context.agent.id,
    channel: { id: context.channel.id, organizationId: parseOrganizationId(context.channel.organizationId),
      systemChannelType: context.channel.systemChannelType },
    run: { id: context.run.id, threadId: context.run.threadId },
  }, context, { card: replacement.card, modelReplacement: replacement.binding,
    respondentUserIds: replacement.respondentUserIds, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) })
  return { id: posted.messageId, content: renderAgentCardPlainText(replacement.card),
    contentVisibility: posted.restricted ? 'generic' as const : 'full' as const }
}
