import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const TODO_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'todo_template_propose',
    category: 'todos',
    summary: 'Save a private reusable checklist or propose a shared template for review.',
    label: 'Propose To-do Template',
    description:
      'In your own built-in agent conversation, saves an active reusable checklist privately for the requester. '
      + 'On an ordinary agent, creates a shared draft and asks an organization owner or admin to review it. '
      + 'Personal templates may reuse only the requester’s own checklist and home conversation material. '
      + 'Other scoped sources or unknown private authors are refused. Shared proposals require no scoped sources.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short reusable checklist name.' },
        description: { type: 'string', description: 'Optional description.' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short step title.' },
              instructions: { type: 'string', description: 'Exact instructions.' },
            },
            required: ['title', 'instructions'],
          },
        },
      },
      required: ['name', 'steps'],
    },
    safe: false,
  },
  {
    id: 'todo_start',
    category: 'todos',
    summary: 'Start one of this agent\'s to-do checklists.',
    label: 'Start To-do',
    description:
      'Private standalone titles and steps may use only the requester’s own checklist/home material. '
      + 'Start an active checklist template, adopt one open to-do, or create and start '
      + 'one standalone checklist. Returns the current ordered checklist exactly as stored.',
    parameters: {
      type: 'object',
      properties: {
        templateId: {
          type: 'string',
          description: 'Active to-do template id to instantiate and start.',
        },
        todoId: {
          type: 'string',
          description: 'Open to-do instance id to adopt and start.',
        },
        title: {
          type: 'string',
          description: 'Standalone to-do title; use together with steps.',
        },
        steps: {
          type: 'array',
          description: 'Standalone to-do steps; use together with title.',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', description: 'Optional stable step key.' },
              title: { type: 'string', description: 'Short step title.' },
              instructions: { type: 'string', description: 'Exact step instructions.' },
            },
            required: ['title', 'instructions'],
          },
        },
      },
    },
    safe: false,
  },
  {
    id: 'todo_step_update',
    category: 'todos',
    summary: 'Record progress on the active to-do checklist.',
    label: 'Update To-do Step',
    description:
      'Update one step on the to-do this run currently owns. Returns the current full '
      + 'checklist so it stays fresh if a person changes another step. '
      + 'Use progress for counts — done of total, and how many failed — never put counts only in the note. '
      + 'On private checklists, notes and units may use only the requester’s own checklist/home material. '
      + 'After reading other restricted sources, record status and counts without a note or unit.',
    parameters: {
      type: 'object',
      properties: {
        todoId: { type: 'string', description: 'The active to-do instance id.' },
        stepKey: { type: 'string', description: 'Stable key of the step to update.' },
        status: {
          type: 'string',
          enum: ['pending', 'running', 'completed', 'failed', 'skipped'],
          description: 'Use running while executing, pending while waiting for inputs, '
            + 'failed for an unsuccessful attempt, and completed only when done. Explain blockers in an allowed note.',
        },
        note: { type: 'string', description: 'Optional outcome note for the step.' },
        progress: {
          type: 'object',
          description:
            'Counts within this step, never checklist-wide completion, '
            + 'e.g. {"done":37,"total":61,"failed":3,"unit":"invoices"}. '
            + 'done and failed are each at most total; unit is a word or two for what is counted.',
          properties: {
            done: { type: 'integer', minimum: 0 },
            total: { type: 'integer', minimum: 0 },
            failed: { type: 'integer', minimum: 0 },
            unit: { type: 'string' },
          },
          required: ['done'],
        },
      },
      required: ['todoId', 'stepKey', 'status'],
    },
    safe: false,
  },
]
