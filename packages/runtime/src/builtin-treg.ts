import { z } from 'zod'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const RESEARCH_SEARCH = 'web_research_search'
export const ResearchSearch = z.object({
  query: z.string().trim().min(1).max(160),
  offset: z.number().int().min(0).max(99).optional(),
}).strict()

export const RESEARCH_SEARCH_TOOL: BuiltinToolDefinition = {
  id: RESEARCH_SEARCH,
  category: 'web',
  label: 'Public research tools',
  summary: 'Search and load public data tools on demand. Paid calls use prepaid Nessie credits with permission.',
  description: 'Find and load specialised public data tools by task, such as keyword volume, company news, '
    + 'weather forecasts or video comments. Search is free. Use a general task description without private '
    + 'details. Then call a matching loaded tool by its returned name and schema. No linked accounts.',
  safe: false,
  requiresLiveRequester: true,
  requiresExplicitGrant: true,
  requiresPersonalAssistantGrant: true,
  inputSchema: ResearchSearch,
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 160, description: 'What kind of data do you need?' },
      offset: { type: 'integer', minimum: 0, maximum: 99, description: 'Use nextOffset to load the next matches.' },
    },
    required: ['query'],
  },
}
