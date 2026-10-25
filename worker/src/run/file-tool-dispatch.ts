import { runAttachmentListTool, runAttachmentReadTool, runAttachmentUploadTool } from './pa-tools/attachments.js'
import { wrapTool } from './tool-util.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'

/** File operations keep one dispatcher as their source and research controls grow. */
export const dispatchFileTool = (
  name: string, args: Record<string, unknown>, context: BuiltinToolRuntimeContext, inputSummary: string,
): Promise<AgenticToolResult> | null => {
  if (name === 'attachment_read') return wrapTool(inputSummary, () => runAttachmentReadTool(context, {
    id: typeof args.id === 'string' ? args.id : undefined, offset: args.offset, limit: args.limit,
    action: args.action, section: args.section, query: args.query, question: args.question,
    researchId: args.researchId, retry: args.retry,
  }))
  if (name === 'attachment_list') return wrapTool(inputSummary, () => runAttachmentListTool(context, {
    channelId: typeof args.channelId === 'string' ? args.channelId : undefined,
    threadId: typeof args.threadId === 'string' ? args.threadId : undefined, limit: args.limit,
  }))
  if (name === 'attachment_upload') return wrapTool(inputSummary, () => runAttachmentUploadTool(context, {
    contentBase64: typeof args.contentBase64 === 'string' ? args.contentBase64 : undefined,
    filename: typeof args.filename === 'string' ? args.filename : undefined,
    mime: typeof args.mime === 'string' ? args.mime : undefined,
  }))
  return null
}
