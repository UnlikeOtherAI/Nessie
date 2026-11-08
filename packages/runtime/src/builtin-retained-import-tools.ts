import { RETAINED_IMPORT_TOOL_OPERATIONS } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const RETAINED_IMPORT_TOOL_DEFINITIONS: BuiltinToolDefinition[] = RETAINED_IMPORT_TOOL_OPERATIONS
  .map(operation => ({
    id: operation.name, category: 'executors', label: operation.title, summary: `${operation.title}.`,
    description: operation.description + ' Finite metadata only; no verification, approval, native confirmation or lease tokens.',
    parameters: { type: 'object', properties: {} }, inputSchema: operation.inputSchema,
    deriveParametersFromInputSchema: true, safe: operation.effect === 'read',
    personalAssistantOnly: true, requiresLiveRequester: true,
    requiresExplicitGrant: true, requiresPersonalAssistantGrant: true,
  }))
