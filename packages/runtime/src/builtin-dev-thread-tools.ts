import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const sessionId = { type: 'string', description: 'The session id Nessie returned when it started the ticket thread.' }
const requestKey = { type: 'string', format: 'uuid', description: 'A UUID for this operation. Reuse it on retry.' }
const message = { type: 'string', minLength: 1, maxLength: 20_000 }
const tool = (id: string, label: string, summary: string, properties: Record<string, unknown>,
  required: string[], safe: boolean): BuiltinToolDefinition => ({
  id, category: 'coding-sessions', label, summary, description: summary, safe,
  parameters: { type: 'object', properties, required },
})

const modelSelection = { type: 'object', required: ['choiceId', 'model'], properties: {
  choiceId: { type: 'string', description: 'Opaque provider instance handle from dev_machines.' },
  model: { type: 'string' }, effort: { type: 'string', description: 'One advertised effort. Omit its option ID from options when using this field.' }, options: { type: 'array', items: { type: 'object', required: ['id', 'value'],
    properties: { id: { type: 'string' }, value: { anyOf: [{ type: 'string' }, { type: 'boolean' }] } } } },
} }
export const DEV_THREAD_TOOLS = [
  tool('dev_thread_start', 'Start ticket thread',
    'Start one isolated ticket writer using a workspace and exact model options from dev_machines. '
    + 'Use an advertised effort or the exact offered option ID. Retry a lost reply with the identical arguments and key. '
    + 'Never ask the writer to install tools, use personal credentials, open another PR or merge.',
    { taskId: { type: 'string', format: 'uuid' }, environmentId: { type: 'string', format: 'uuid' },
      t3ProjectId: { type: 'string', description: 'The T3 project id in that environment.' }, requestKey, message,
      title: { type: 'string' }, role: { type: 'string', enum: ['implementer'] }, modelSelection,
      workspaceStrategy: { type: 'object', properties: { type: { type: 'string', enum: ['worktree'] } }, required: ['type'] },
      selectionReason: { type: 'string' }, observedAt: { type: 'string' },
      platform: { type: 'string', enum: ['linux', 'macos', 'windows'] }, requires: { type: 'array', items: { type: 'string' } },
      alternatives: { type: 'array', items: modelSelection, description: 'Comparable, authorised alternatives only on confirmed quota exhaustion. Omit for a pinned choice.' } },
    ['taskId', 'environmentId', 't3ProjectId', 'requestKey', 'message', 'title', 'role', 'workspaceStrategy',
      'selectionReason', 'modelSelection'], false),
  tool('dev_thread_recover', 'Recover ticket thread',
    'Look up the original request from dev_machines. Reconcile a lost start with its saved selection and request key.',
    { taskId: { type: 'string', format: 'uuid' }, environmentId: { type: 'string', format: 'uuid' }, requestKey },
    ['taskId', 'environmentId', 'requestKey'], false),
  tool('dev_thread_provision', 'Ask the Computer owner about setup',
    'Ask for a human decision before an operator installs a dependency or SDK or provisions a Computer. For a standalone start, omit taskId and environmentId. Setup still requires the owner’s decision.',
    { taskId: { type: 'string', format: 'uuid' }, environmentId: { type: 'string', format: 'uuid' },
      machineId: { type: 'string', format: 'uuid' }, component: { type: 'string' }, version: { type: 'string' },
      operation: { type: 'string', enum: ['install_dependency', 'install_sdk', 'provision_machine'] } },
    ['machineId', 'operation', 'component', 'version'], false),
  tool('dev_thread_review', 'Review the published ticket head',
    'Start an independent T3 review on a separate worktree pinned to the published head. Repeat while pending and after each push. Use the returned review sessionId for delivery decisions.',
    { sessionId, head: { type: 'string', pattern: '^[0-9a-f]{40}$' } }, ['sessionId', 'head'], false),
  tool('dev_thread_publish', 'Publish ticket pull request',
    'After the writer pushes its assigned branch, verify the full head SHA with the host and open or recover this ticket’s one PR. Retry with the same head after a lost reply.',
    { sessionId, head: { type: 'string', pattern: '^[0-9a-f]{40}$' }, pullRequestUrl: { type: 'string' } },
    ['sessionId', 'head'], false),
  tool('dev_thread_send', 'Message ticket thread', 'Send instructions to a linked ticket thread.',
    { sessionId, requestKey, message }, ['sessionId', 'requestKey', 'message'], false),
  tool('dev_thread_read', 'Read ticket thread', 'Read a page of activity from a linked ticket thread.',
    { sessionId, before: { type: 'string' }, after: { type: 'string' }, limit: { type: 'integer', maximum: 100 } },
    ['sessionId'], true),
  tool('dev_thread_wait', 'Wait for ticket thread', 'Wait up to 30 seconds for a linked ticket thread.',
    { sessionId, timeoutMs: { type: 'integer', maximum: 30_000 } }, ['sessionId'], true),
  tool('dev_thread_interrupt', 'Interrupt ticket thread', 'Interrupt the current run. Set retire to permanently withdraw this writer and archive its thread.',
    { sessionId, requestKey, retire: { type: 'boolean' } }, ['sessionId', 'requestKey'], false),
]
