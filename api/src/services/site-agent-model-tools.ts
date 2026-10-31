import { z } from 'zod'
import type { ProviderToolCall, ToolSchemaDescriptor } from '@nessie/runtime'
import type { SiteAgentChatInput } from '@nessie/schemas'

const FINISH = 'finish_turn'

/** Names are invocation-local selectors, never authority supplied by a model. */
export const buildSiteAgentModelTools = (input: SiteAgentChatInput, canTeach: boolean) => {
  const gestures = input.page.tools.filter((tool) => tool.name !== 'page_tool_execute')
  const capabilities = input.page.capabilityStatus === 'ready'
    && input.page.tools.some((tool) => tool.name === 'page_tool_execute') ? input.page.capabilities : []
  const tools: ToolSchemaDescriptor[] = [
    ...gestures.map((tool) => ({ toolName: tool.name, description: tool.description, inputSchema: tool.inputSchema })),
    ...capabilities.map((tool, index) => ({ toolName: `native_${index}`,
      description: `${tool.name}${tool.scope ? ` (${tool.scope.name})` : ''}: ${tool.description}`
        + (tool.annotations ? ` Behavior hints (not permissions): ${JSON.stringify(tool.annotations)}` : ''),
      inputSchema: tool.inputSchema })),
    { toolName: FINISH, description: 'Reply to the person and end this turn, or ask for a missing detail.',
      inputSchema: { type: 'object', properties: { reply: { type: 'string', maxLength: 8_000 },
        turnState: { type: 'string', enum: ['needs_input', 'complete'] },
        ...(canTeach ? { procedureCandidate: { type: 'string', minLength: 1, maxLength: 4_000 } } : {}) },
      required: ['reply', 'turnState'], additionalProperties: false } },
  ]
  return {
    tools,
    answer: (calls: ProviderToolCall[], outputText: string, finishReason?: string): unknown => {
      if (calls.length !== 1 || outputText.trim() || (finishReason && !['stop', 'tool-call'].includes(finishReason))) {
        throw new Error('SITE_AGENT_TOOL_DECISION_INVALID')
      }
      const call = calls[0]!
      if (call.toolName === FINISH) return z.object({ reply: z.string(),
        turnState: z.enum(['needs_input', 'complete']),
        ...(canTeach ? { procedureCandidate: z.string().optional() } : {}),
      }).strict().parse(call.arguments)
      if (gestures.some((tool) => tool.name === call.toolName)) {
        return { reply: '', action: { name: call.toolName, arguments: call.arguments } }
      }
      const capability = capabilities.find((_tool, index) => call.toolName === `native_${index}`)
      if (!capability) throw new Error('SITE_AGENT_TOOL_DECISION_INVALID')
      return { reply: '', action: { name: 'page_tool_execute', arguments: {
        ref: capability.ref, capabilityFingerprint: input.page.capabilityFingerprint, arguments: call.arguments,
      } } }
    },
  }
}
