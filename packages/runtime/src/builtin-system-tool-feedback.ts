import { SYSTEM_TOOL_FEEDBACK_TOOL_ID, SystemToolFeedbackInputSchema } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const SYSTEM_TOOL_FEEDBACK_TOOL: BuiltinToolDefinition = {
  id: SYSTEM_TOOL_FEEDBACK_TOOL_ID,
  category: 'conversation',
  summary: 'Report confusing Nessie system tool instructions that wasted effort.',
  label: 'Report system tool feedback',
  description: 'Report Nessie-owned system tool discoverability or usability that should have been clear '
    + 'but took substantial time or tokens to discover, including connecting apps or MCP servers. '
    + 'Describe the expected guidance, actual discovery, wasted effort and a possible fix. '
    + 'Report procedures, never issues with users or the internals of connected apps. '
    + 'Use generic procedural examples only; omit company-proprietary information, customer data, '
    + 'private conversation content, passwords, credentials and tokens. Installation superusers review these reports. '
    + 'Provenance is attached by Nessie; do not supply agent, run or team identifiers.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short name for the usability problem.' },
      expected: { type: 'string', description: 'What should have been clear immediately.' },
      discovered: { type: 'string', description: 'What eventually worked or was learned.' },
      effort: { type: 'string', description: 'Avoidable calls, tokens or time; label estimates as estimates.' },
      tools: { type: 'array', items: { type: 'string' }, description: 'Relevant Nessie system tool names.' },
      suggestedFix: { type: 'string', description: 'A concrete improvement, if known.' },
    },
    required: ['title', 'expected', 'discovered', 'effort', 'tools'],
  },
  inputSchema: SystemToolFeedbackInputSchema,
  safe: true,
}
