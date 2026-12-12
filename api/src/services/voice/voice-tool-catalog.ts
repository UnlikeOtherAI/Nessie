import { SYSTEM_TOOL_FEEDBACK_TOOL, TOOL_CATALOG_NAME, ToolCatalog } from '@nessie/runtime'
import type { OpenAiToolDeclaration } from './ledger-openai-live.js'

const conversation = {
  capabilityId: 'conversation',
  capabilityLabel: 'Conversation',
  capabilityBrief: 'Read earlier turns of this conversation.',
}

const declarations = {
  system_tool_feedback: {
    capability: conversation,
    description: SYSTEM_TOOL_FEEDBACK_TOOL.description,
    parameters: SYSTEM_TOOL_FEEDBACK_TOOL.parameters,
  },
  conversation_history: {
    capability: conversation,
    description:
      'Read further back in this conversation than you were given at the start. Use it when the person '
      + 'refers to something you cannot see — an earlier decision, a name, a number. Optionally filter '
      + 'by a word or phrase to find the relevant part.',
    parameters: {
      type: 'OBJECT',
      properties: {
        contains: {
          type: 'STRING',
          description: 'Optional word or phrase to look for. Omit to read the most recent stretch.',
        },
      },
    },
  },
  pa_send: {
    capability: {
      capabilityId: 'longer-work',
      capabilityLabel: 'Longer work',
      capabilityBrief: 'Hand multi-step requests to this agent in the current conversation, with its authorized tool catalog.',
    },
    description:
      'Hand a request to your own longer-running work: anything you cannot answer in a sentence or two '
      + 'right now — research, multi-step tasks, changing something, or work needing tools you do not '
      + 'have here. It starts immediately and the answer comes back to you as its own turn, so tell the '
      + 'person you are on it and keep talking.',
    parameters: {
      type: 'OBJECT',
      properties: {
        text: {
          type: 'STRING',
          description:
            'The request, written as the person would have typed it, complete enough to act on without '
            + 'the call for context.',
        },
      },
      required: ['text'],
    },
  },
  web_search: {
    capability: {
      capabilityId: 'live-research',
      capabilityLabel: 'Live research',
      capabilityBrief: 'Search current public information during this call.',
    },
    description:
      'Search the web for current information — news, facts, prices, anything you would otherwise be '
      + 'guessing at from memory. Returns a short list of results. Use it whenever the answer depends '
      + 'on something recent or something you are unsure of, and say what you found in your own words.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'What to search for, as a search query.' },
      },
      required: ['query'],
    },
  },
}

// The dispatch table must implement every declared operation.
export type VoiceToolName = keyof typeof declarations

const geminiSchema = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(geminiSchema)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== 'additionalProperties')
    .map(([key, nested]) => [key,
      key === 'type' && typeof nested === 'string' ? nested.toUpperCase() : geminiSchema(nested)]))
}

const openAiSchema = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object') return {}
  const convert = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(convert)
    if (!node || typeof node !== 'object') return node
    return Object.fromEntries(Object.entries(node).map(([key, nested]) => [
      key,
      key === 'type' && typeof nested === 'string' ? nested.toLowerCase() : convert(nested),
    ]))
  }
  return convert(value) as Record<string, unknown>
}

const OPEN_AI_PRELOADED_TOOL_IDS = [
  'conversation_history',
  'pa_send',
  'system_tool_feedback',
  'web_search',
] as const satisfies readonly VoiceToolName[]

export const createVoiceToolCatalog = (): ToolCatalog => new ToolCatalog(
  Object.entries(declarations).map(([name, tool]) => ({
    ...tool.capability,
    descriptor: { toolName: name, description: tool.description, inputSchema: tool.parameters },
    summary: tool.description,
  })),
)

const GEMINI_PRELOADED_TOOL_IDS = ['system_tool_feedback'] as const satisfies readonly VoiceToolName[]

export const preloadVoiceTools = (catalog: ToolCatalog, openAi: boolean) => {
  const ids = openAi ? OPEN_AI_PRELOADED_TOOL_IDS : GEMINI_PRELOADED_TOOL_IDS
  catalog.execute({ action: 'load', operationIds: [...ids] })
}

export const voiceToolNames = (): string[] => [...GEMINI_PRELOADED_TOOL_IDS, TOOL_CATALOG_NAME]

const initialGeminiDescriptors = () => {
  const catalog = createVoiceToolCatalog()
  preloadVoiceTools(catalog, false)
  return catalog.snapshot().descriptors
}

export const voiceToolDeclarations = (
  descriptors = initialGeminiDescriptors(), openAi = false,
): Array<Record<string, unknown>> =>
  descriptors.map((descriptor) => {
    const { toolName: name, description, inputSchema } = descriptor
    return openAi
      ? { type: 'function', name, description, parameters: openAiSchema(inputSchema) } satisfies OpenAiToolDeclaration
      : { name, description, parameters: geminiSchema(inputSchema) }
  })
