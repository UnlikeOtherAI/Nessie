import { AGENT_PORTRAIT_CARD_TOOL, AgentPortraitOfferInputSchema, isPersonAuthoredMessageMetadata } from '@nessie/schemas'
import { authorizeAgentPortraitTarget, offeredPortraitStyles } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'
import { postAgentCard } from './agent-card-post.js'

export const runAgentPortraitOfferTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const runContext = context.runContext
  const messageId = runContext?.run.triggerMessageId
  if (!runContext || !messageId || runContext.run.delegationInvocationId || runContext.mailAutomation) {
    throw new Error('Portrait styles can only be offered in a conversation when a person asks for them.')
  }
  if (runContext.run.personalInferenceSnapshot != null) {
    throw new Error('Portrait generation is unavailable with this personal ChatGPT source.')
  }
  const member = await resolveLiveActingMember(context)
  const request = await context.prisma.message.findFirst({
    where: { id: messageId, userId: member.userId, role: 'user', threadId: context.run.threadId, deletedAt: null },
    select: { metadata: true },
  })
  if (!request || !isPersonAuthoredMessageMetadata(request.metadata)) {
    throw new Error('Only the person who sent this message can choose a portrait.')
  }

  const args = AgentPortraitOfferInputSchema.parse(input)
  const target = await authorizeAgentPortraitTarget(
    context.prisma, member.actorContext, args.agentId ?? context.agentId, context.uoaAssuranceResolver,
  )
  if (!target) throw new Error('The agent’s appearance cannot be changed from this team.')
  const self = target.agent.id === context.agentId
  const created = await postAgentCard(context, runContext, {
    card: {
      schemaVersion: 1,
      title: self ? 'What would you like me to look like?' : 'What should this agent look like?',
      blocks: [{ type: 'portrait', styles: offeredPortraitStyles(target.lockedStyle), locked: !!target.lockedStyle }],
      actions: [
        { key: 'default', label: 'Use default', style: 'secondary', submits: false },
        { key: 'generate', label: 'Generate avatar', style: 'primary', submits: true },
      ],
    },
    portraitRequest: {
      targetAgentId: target.agent.id, targetName: target.agent.name,
      teamId: member.teamId, personal: target.personal, self,
      ...(target.lockedStyle ? { lockedStyle: target.lockedStyle } : {}),
    },
    respondentUserIds: [member.userId],
    expiresAt: null,
  })
  return {
    deliveredToConversation: true,
    inputSummary: 'Offer portrait styles',
    outputPreview: JSON.stringify({ cardId: created.cardId, messageId: created.messageId, status: 'open' }),
    toolName: AGENT_PORTRAIT_CARD_TOOL,
  }
}
