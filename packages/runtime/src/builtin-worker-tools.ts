import { GenericWorkerResultSchema } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/** A receipt on the existing durable assignment, not a message or a new agent. */
export const WORKER_REPORT_TOOL: BuiltinToolDefinition = {
  id: 'worker_report', category: 'agents', label: 'Return worker outcome',
  summary: 'Record the outcome and exact evidence of an assigned worker task.',
  description: 'For a temporary worker assignment only. Record complete, partial, blocked, waiting or '
    + 'needs_capability with a concise summary and exact persisted evidence ids. Complete must have evidence; '
    + 'a successful tool call alone is not proof of the requested external effect. For waiting, use card_post '
    + 'wait:true or browser_login_request to register an actual resumable wait. Never invent evidence ids.',
  parameters: { type: 'object', properties: {
    version: { type: 'integer', enum: [1] },
    state: { type: 'string', enum: ['complete', 'partial', 'blocked', 'waiting', 'needs_capability'] },
    summary: { type: 'string' },
    evidence: { type: 'array', items: { type: 'object', properties: {
      kind: { type: 'string', enum: ['tool_call', 'artifact', 'message', 'run'] }, id: { type: 'string' },
    }, required: ['kind', 'id'], additionalProperties: false } },
    missingCapabilityIds: { type: 'array', items: { type: 'string' } },
  }, required: ['version', 'state', 'summary', 'evidence'], additionalProperties: false },
  inputSchema: GenericWorkerResultSchema,
  safe: false,
}

export const SPAWN_SUBTASK_TOOL: BuiltinToolDefinition = {
    id: 'spawn_subtask',
    category: 'agents',
    summary: 'Create a child agent for a specific subtask.',
    label: 'Spawn Sub-Task',
    description:
      'Assign substantial work to one generic internal worker with isolated durable state and the exact '
      + 'admitted parent model and reasoning settings. Choose capabilityIds from the catalogue directory; '
      + 'they limit discovery and grant no access. Return expectedOutput and exact requirements. '
      + 'The worker can wait for clarification/login and returns its outcome and persisted evidence automatically. '
      + 'Nested workers are disabled. Short operations may be performed directly.',
    parameters: {
      type: 'object',
      properties: {
        capabilityIds: { type: 'array', items: { type: 'string' },
          description: 'Exact capability ids from tool_catalog; may compose several permitted capabilities.' },
        expectedOutput: { type: 'string', description: 'Required deliverable and evidence/acceptance criteria.' },
        task: {
          type: 'string',
          description: 'Clear description of the sub-task to delegate',
        },
        role: {
          type: 'string',
          description:
            'Role for the child agent: researcher, builder, reviewer',
        },
      },
      required: ['task'],
    },
    // NOT safe — the same correction `delegate` needed, and for a worse
    // failure. `safe` says a call only reads; this one writes three durable
    // rows in one transaction (`worker/src/run/subtask-tools.ts`): a child
    // `Agent`, its `Run`, and its `Task`, then enqueues that run. While this
    // said `true`, the flag alone kept the dispatch out of `run_tool_effects`
    // — `agents` was already an effectful category — so a resumed run spawned
    // the child a SECOND time. Nothing collapses the repeat onto the first:
    // the child's name embeds a fresh `randomUUID().slice(0, 8)`, so there is
    // no natural key, and the enqueue's idempotency key is built from that new
    // child's id. The damage is visible to a person, not just to bookkeeping —
    // a second agent in the list, a second task on the board, and a second
    // execution of the work.
    // (Consequence, and the right one: `reviewableToolSurface` now offers a
    // spawn to automated review in organisations whose policy asks for one. It
    // creates a durable agent and dispatches a run; that is precisely the kind
    // of act a reviewing organisation wants to see before it happens.)
    safe: false,
  }
