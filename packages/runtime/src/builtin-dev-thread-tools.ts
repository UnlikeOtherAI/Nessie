import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const sessionId = { type: 'string', description: 'The session id Nessie returned when it started the ticket thread.' }
const requestKey = { type: 'string', format: 'uuid', description: 'A UUID for this operation. Reuse it on retry.' }
const message = { type: 'string', minLength: 1, maxLength: 20_000 }
const tool = (id: string, label: string, summary: string, properties: Record<string, unknown>,
  required: string[], safe: boolean): BuiltinToolDefinition => ({
  id, category: 'coding-sessions', label, summary, description: summary, safe,
  parameters: { type: 'object', properties, required },
})

export const DEV_THREAD_TOOLS = [
  tool('dev_thread_start', 'Start ticket thread',
    'Start a ticket thread with environment and project IDs from dev_machines.',
    { taskId: { type: 'string', format: 'uuid' }, environmentId: { type: 'string', format: 'uuid' },
      t3ProjectId: { type: 'string', description: 'The T3 project id in that environment.' }, requestKey, message,
      title: { type: 'string' }, role: { type: 'string', enum: ['implementer', 'reviewer', 'helper'] },
      parentId: sessionId }, ['taskId', 'environmentId', 't3ProjectId', 'requestKey', 'message', 'title', 'role'], false),
  tool('dev_thread_send', 'Message ticket thread', 'Send instructions to a linked ticket thread.',
    { sessionId, requestKey, message }, ['sessionId', 'requestKey', 'message'], false),
  tool('dev_thread_read', 'Read ticket thread', 'Read a page of activity from a linked ticket thread.',
    { sessionId, before: { type: 'string' }, after: { type: 'string' }, limit: { type: 'integer', maximum: 100 } },
    ['sessionId'], true),
  tool('dev_thread_wait', 'Wait for ticket thread', 'Wait up to 30 seconds for a linked ticket thread.',
    { sessionId, timeoutMs: { type: 'integer', maximum: 30_000 } }, ['sessionId'], true),
  tool('dev_thread_interrupt', 'Interrupt ticket thread', 'Interrupt the current run of a linked ticket thread.',
    { sessionId, requestKey }, ['sessionId', 'requestKey'], false),
]
