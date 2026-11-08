import { executorT3ToolOperations } from '@nessie/schemas/t3-session'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/** Existing protected Access entries, never callable functions or runtime availability claims. */
export const CODING_SESSION_GRANT_DEFINITIONS: BuiltinToolDefinition[] = [
  ...(['coding_sessions_read', 'coding_sessions_execute'] as const).map(scope => ({
    id: scope, label: scope === 'coding_sessions_read' ? 'Read coding sessions' : 'Direct coding sessions',
    summary: scope === 'coding_sessions_read'
      ? 'Permit explicitly granted coding-session reads.' : 'Permit explicitly granted coding-session changes.',
    description: 'Requires a separate grant for each named operation and current source authority. '
      + 'Read and execute are independent; neither grants the other. This permission is not a callable tool.',
    safe: scope === 'coding_sessions_read',
  })),
  ...executorT3ToolOperations().filter(operation => operation.kind === 'finite').map(operation => ({
    id: operation.name, label: `T3 ${operation.command ?? operation.method}`,
    summary: `Permit the named T3 ${operation.command ?? operation.method} operation.`,
    description: 'Requires the independently granted coding-session read or execute permission resolved from '
      + 'the original input, current source authority and an available canonical handler. '
      + 'Granting this entry does not make an unsupported operation available.',
    safe: operation.annotations.readOnlyHint,
  })),
].map(definition => ({ ...definition, category: 'executors',
  parameters: { type: 'object', properties: {} }, requiresExplicitGrant: true,
  requiresPersonalAssistantGrant: true }))
