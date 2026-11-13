import { executorT3ToolOperations } from '@nessie/schemas/t3-session'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/** Existing protected Access entries, never callable functions or runtime availability claims. */
export const CODING_SESSION_GRANT_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 't3_session_http_orchestration_shellSnapshot', label: 'T3 orchestration.shellSnapshot',
    summary: 'Permit the original T3 shell catalog read.',
    description: 'Requires coding_sessions_read and current whole-source authority. '
      + 'This protected grant is not a callable function or an execution grant.',
    safe: true,
  },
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
].map(definition => ({ ...definition, category: 'coding-sessions',
  parameters: { type: 'object', properties: {} }, requiresExplicitGrant: true,
  requiresPersonalAssistantGrant: true }))
