import { SYSTEM_TOOL_FEEDBACK_TOOL_ID, SystemToolFeedbackInputSchema } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const SYSTEM_TOOL_FEEDBACK_TOOL: BuiltinToolDefinition = {
  id: SYSTEM_TOOL_FEEDBACK_TOOL_ID,
  category: 'conversation',
  summary: 'Report confusing Nessie system tool instructions that wasted effort.',
  label: 'Report system tool feedback',
  description: 'Report costly gaps in Nessie tool or app/MCP setup guidance to installation superusers. '
    + 'Use generic examples only. Omit user, customer, company, private or secret data and connected-app internals. Nessie attaches provenance.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      expected: { type: 'string' },
      discovered: { type: 'string' },
      effort: { type: 'string', description: 'Avoidable calls, tokens or time; label estimates as estimates.' },
      tools: { type: 'array', items: { type: 'string' }, description: 'Nessie tool names.' },
      suggestedFix: { type: 'string' },
    },
    required: ['title', 'expected', 'discovered', 'effort', 'tools'],
  },
  inputSchema: SystemToolFeedbackInputSchema,
  safe: true,
}
