import { CODE_REVIEWS_CHANGE_TOOL_ID, CODE_REVIEWS_READ_TOOL_ID, CodeReviewsAgentAnswerSchema,
  CodeReviewsAgentOperationSchema } from '@nessie/schemas'

import { assertRunWriteReleasable } from '../execute/requester-authority.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'

/**
 * `code_reviews_read` and `code_reviews_change` (docs/standards/deeptest-reviews.md). The API does the work
 * as the live person asking, with every check their own page has; the arguments never name a person or team.
 */
const runCodeReviewsTool = (tool: string) =>
  async (context: BuiltinToolRuntimeContext, args: Record<string, unknown>): Promise<{ outputPreview: string }> => {
    const userId = resolveEffectiveUserId(context)
    const teamId = resolveRunTeamId(context)
    if (!context.run.interactive || !userId || !teamId || context.actorContext.tenant.teamId !== teamId
      || context.actorContext.actionContext.purpose === 'clients.reply') {
      throw new Error('A live person must request this work in the selected team.')
    }
    if (!context.clientsIdentityOperation) throw new Error('Code reviews are unavailable on this server.')
    const action = CodeReviewsAgentOperationSchema.parse({ operation: 'code_reviews', call: { tool, input: args } })
    if (tool === CODE_REVIEWS_CHANGE_TOOL_ID) {
      await assertRunWriteReleasable(context, { toolName: tool, surface: 'what this code review change saves',
        outcome: 'nothing was changed', instead: 'A person who may read that source can make the change themselves.' })
    }
    const { projectId, result } = CodeReviewsAgentAnswerSchema.parse(await context.clientsIdentityOperation({
      action,
      actorContext: context.actorContext,
      agentId: context.agentId,
      runId: context.run.id,
      ...(context.toolCallId ? { toolCallId: context.toolCallId } : {}),
    }))
    // An ordinary project's review is for everyone in the project; a security project's stays with the person asking.
    context.consumedSources?.add(projectId
      ? { scopeType: 'project', scopeId: projectId } : { scopeType: 'user', scopeId: userId })
    return { outputPreview: JSON.stringify(result) }
  }

export const CODE_REVIEW_TOOL_RUNNERS: Readonly<Record<string, ReturnType<typeof runCodeReviewsTool>>> = {
  [CODE_REVIEWS_READ_TOOL_ID]: runCodeReviewsTool(CODE_REVIEWS_READ_TOOL_ID),
  [CODE_REVIEWS_CHANGE_TOOL_ID]: runCodeReviewsTool(CODE_REVIEWS_CHANGE_TOOL_ID),
}
