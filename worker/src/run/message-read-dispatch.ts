import { runMessageSearchTool } from './pa-tools.js'
import { runMessageHistoryTool } from './pa-tools/message-history.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { wrapTool } from './tool-util.js'

/**
 * Dispatch for the tools that read a conversation's messages: the phrase
 * search and the ordered read. Model arguments arrive as `unknown`, so each
 * case coerces them before the handler sees them. Returns null when the tool
 * is not one of them.
 */
export const dispatchMessageReadTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
  inputSummary: string,
): Promise<AgenticToolResult> | null => {
  const channelId = typeof args.channelId === 'string' ? args.channelId : undefined
  switch (toolName) {
    case 'message_search':
      return wrapTool(inputSummary, () =>
        runMessageSearchTool(context, {
          channelId,
          limit: args.limit,
          query: String(args.query ?? ''),
        }),
      )
    case 'message_history':
      return wrapTool(inputSummary, () =>
        runMessageHistoryTool(context, {
          cardRef: args.cardRef ?? undefined,
          before: typeof args.before === 'string' ? args.before : undefined,
          channelId,
          limit: args.limit,
          mine: args.mine === true,
          threadId: typeof args.threadId === 'string' ? args.threadId : undefined,
        }),
      )
    default:
      return null
  }
}
