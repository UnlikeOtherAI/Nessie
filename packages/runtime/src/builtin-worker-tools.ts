import { GenericWorkerResultSchema } from '@nessie/schemas'
import { CAPABILITY_USE_TOOL_ID } from './tool-catalog.js'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/** A receipt on the existing durable assignment, not a message or a new agent. */
export const WORKER_REPORT_TOOL: BuiltinToolDefinition = {
  id: 'worker_report', category: 'agents', label: 'Return worker outcome',
  summary: 'Record the outcome and exact evidence of an assigned worker task.',
  description: 'For a temporary worker assignment only. Record complete, partial, blocked, waiting or '
    + 'needs_capability with a concise summary and exact persisted evidence ids. evidence is required, even when empty. '
    + 'For research, cite your own run id from the assignment facts. For tool_call evidence, use the Persisted '
    + 'successful tool_call id beneath the tool result, never its provider call id. Complete must have evidence; '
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
  }, required: ['version', 'state', 'summary', 'evidence'] },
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
      + 'To extend a parked needs_capability worker, pass its assignmentId and exact requested capabilityIds; '
      + 'the task, model, principal and checkpoint stay the same. Nested workers are disabled.',
    parameters: {
      type: 'object',
      properties: {
        assignmentId: { type: 'string', description: 'Existing needs_capability assignment to resume; omit task.' },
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
      required: [],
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

// Fan-out to a sub-agent. Advertised to ordinary agent runs so the model can
// push discovery legwork out of its own context; the worker dispatches it
// itself (nested loop, isolated MCP view, small fixed budget) rather than
// through the builtin executor, and never advertises it inside a sub-agent or
// on a DeepWater launch turn.
export const DELEGATE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'delegate',
  category: 'agents',
  summary: 'Delegate focused discovery work to a sub-agent.',
  label: 'Delegate to Sub-agent',
  description:
    'Dispatch a focused sub-agent to do discovery legwork — searches, fetches, ' +
    'and external (MCP) lookups — and report back a short digest instead of raw ' +
    'results. Use one sub-agent per angle to keep bulky pages and transcripts out ' +
    'of this conversation, then work from the digests. The sub-agent sees only the ' +
    'task you write, cannot ask you questions, and cannot delegate further.',
  parameters: {
    type: 'object',
    properties: {
      task: {
        type: 'string',
        description:
          'A self-contained task description for the sub-agent. Include any relevant context — the sub-agent only sees this string, not the rest of your conversation.',
      },
      hint: {
        type: 'string',
        description:
          'Optional hint about which tool category to favor (e.g. "web search", "filesystem", "github").',
      },
    },
    required: ['task'],
  },
  // NOT safe, and the flag is load-bearing rather than descriptive. `safe` says
  // a call only reads; a delegation does not, because the sub-agent inherits
  // the parent run's resolved builtins minus `delegate` itself
  // (`worker/src/run/execute/agent-loop.ts`) and can therefore send mail, file
  // a ticket or ring somebody. While this said `true`, the tool-effect ledger
  // excluded the dispatch on that flag alone — `agents` was already an
  // effectful category — so a resumed run re-issued the delegation and the
  // second sub-agent's own calls carried new tool-call ids that matched no
  // earlier claim. The parent's `delegate` call is the one id stable across
  // executions, so claiming it is what stops the whole sub-run repeating.
  // (Consequence, and the right one: `reviewableToolSurface` now offers a
  // delegation to automated review in organisations whose policy asks for it.)
  safe: false,
}

// A capability worker: dispatched inline by the worker like `delegate`, never
// through the builtin executor, and claimed like it (not `safe`: the worker
// calls the group's operations, writes included). Always active in a main
// agent's catalog (`ToolCatalog`); no inline or task worker holds it.
export const CAPABILITY_USE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: CAPABILITY_USE_TOOL_ID, category: 'agents', label: 'Capability Worker',
  summary: 'Hand a task to a worker holding every operation of one capability group.',
  description: 'Hand a task to a worker that holds every operation of one capability, or of one of its groups, '
    + 'already loaded, and get back only its result. Use it for work across a large group instead of loading '
    + 'that group here. Calls for the same group in this run continue the same worker, which keeps what it '
    + 'learned. The worker sees only the task and context you write and cannot ask you questions.',
  parameters: { type: 'object', properties: {
    capabilityId: { type: 'string', description: 'Exact capability ID from tool_catalog.' },
    groupId: { type: 'string', description: 'Exact group ID from the opened capability; omit when it has none.' },
    task: { type: 'string', description: 'A self-contained task for the worker.' },
    context: { type: 'string', description: 'Optional facts the worker needs, in plain words.' },
  }, required: ['capabilityId', 'task'] },
  safe: false,
}
