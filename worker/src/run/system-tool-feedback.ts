import { saveSystemToolFeedback } from '@nessie/runtime'
import { SYSTEM_TOOL_FEEDBACK_TOOL_ID } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

export const runSystemToolFeedback = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  if (!context.toolCallId) throw new Error('Feedback requires a durable tool call identity.')
  await saveSystemToolFeedback(context.prisma, input, {
    organizationId: context.channel.organizationId,
    teamId: context.channel.owningTeamId ?? context.channel.teamId ?? null,
    agentId: context.agentId, userId: context.run.originatingUserId ?? null,
    runId: context.run.id, callId: context.toolCallId, actorContext: context.actorContext,
  })
  return { toolName: SYSTEM_TOOL_FEEDBACK_TOOL_ID, inputSummary: 'System tool usability report',
    outputPreview: 'Feedback saved for installation superusers. Semantic indexing is queued.' }
}
