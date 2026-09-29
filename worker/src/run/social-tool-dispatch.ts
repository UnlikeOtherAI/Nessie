import {
  SOCIAL_COMMENT_HIDE_TOOL_ID,
  SOCIAL_COMMENT_REPLY_TOOL_ID,
  SOCIAL_COMMENTS_LIST_TOOL_ID,
} from '@nessie/runtime'

import {
  runSocialCommentHideTool,
  runSocialCommentReplyTool,
  runSocialCommentsListTool,
} from './pa-tools/social-comment-tools.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'

/**
 * The public-comment family (docs/plans/2026-09-28-comms/event-triggers.md
 * §8), dispatched together so the generic run dispatcher stays
 * orchestration. Null for every other tool.
 */
export const dispatchSocialTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
  inputSummary: string,
): Promise<AgenticToolResult> | null => {
  switch (toolName) {
    case SOCIAL_COMMENTS_LIST_TOOL_ID:
      return wrapTool(inputSummary, () => runSocialCommentsListTool(context, args))
    case SOCIAL_COMMENT_REPLY_TOOL_ID:
      return wrapTool(inputSummary, () => runSocialCommentReplyTool(context, args))
    case SOCIAL_COMMENT_HIDE_TOOL_ID:
      return wrapTool(inputSummary, () => runSocialCommentHideTool(context, args))
    default:
      return null
  }
}
