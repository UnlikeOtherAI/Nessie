import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import {
  AGENT_TODO_MAX_STEPS,
  AGENT_TODO_STEP_INSTRUCTIONS_MAX,
  AGENT_TODO_STEP_KEY_MAX,
  AGENT_TODO_STEP_TITLE_MAX,
  AGENT_TODO_TEMPLATE_NAME_MAX,
} from '@nessie/schemas'

export const TODO_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'todo_template_propose',
    category: 'todos',
    summary: 'Save a private reusable checklist or propose a shared template for review.',
    label: 'Propose To-do Template',
    description:
      'Save reusable instructions for repeatable work; this does not start a pending checklist. '
      + 'Use todo_start to track current work. '
      + 'In the requester’s verified agent home, saves an active reusable checklist privately. '
      + 'In a shared room, proposes a team template for administrator review. '
      + 'Personal templates may reuse only the requester’s own checklist and home conversation material. '
      + 'Other scoped sources or unknown private authors are refused. Shared proposals require no scoped sources.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: AGENT_TODO_TEMPLATE_NAME_MAX,
          description: 'Short reusable checklist name.' },
        description: { type: 'string', description: 'Optional description.' },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: AGENT_TODO_MAX_STEPS,
          description: 'Ordered reusable step objects, each with title and instructions; never strings.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', maxLength: AGENT_TODO_STEP_TITLE_MAX,
                description: 'Short step title.' },
              instructions: { type: 'string', maxLength: AGENT_TODO_STEP_INSTRUCTIONS_MAX,
                description: 'Exact instructions.' },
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
    summary: 'Create a pending checklist, copy a template, or resume selected open work.',
    label: 'Start To-do',
    description:
      'Choose one mode: create with title and ordered step objects; copy an active template '
      + 'with templateId and optional title; or resume a selected open checklist with todoId alone. '
      + 'Creating needs no existing id. Preserve an exact requested title and step order. '
      + 'New steps start pending, including work waiting for inputs. When asked to save pending work, '
      + 'do not execute it, read its prerequisites, or invent file/workbook associations. '
      + 'One run can own one open checklist. Private titles and steps may use only the requester’s own '
      + 'checklist/home material. Returns the saved checklist and step keys for updates.',
    parameters: {
      type: 'object',
      properties: {
        templateId: {
          type: 'string',
          format: 'uuid',
          description: 'Selected active template id; omit todoId and steps.',
        },
        todoId: {
          type: 'string',
          format: 'uuid',
          description: 'Selected open checklist id to resume; omit title, templateId and steps.',
        },
        title: {
          type: 'string',
          maxLength: AGENT_TODO_TEMPLATE_NAME_MAX,
          description: 'Keep an exact requested title. Required with steps; '
            + 'optional with templateId; never with todoId.',
        },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: AGENT_TODO_MAX_STEPS,
          description: 'Ordered pending step objects, each with title and instructions; '
            + 'never strings. Use with title only.',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', maxLength: AGENT_TODO_STEP_KEY_MAX,
                pattern: '^[a-z0-9][a-z0-9_-]*$', description: 'Optional stable step key; generated when omitted.' },
              title: { type: 'string', maxLength: AGENT_TODO_STEP_TITLE_MAX,
                description: 'Short step title in the requested order.' },
              instructions: { type: 'string', maxLength: AGENT_TODO_STEP_INSTRUCTIONS_MAX,
                description: 'Step deliverable and stated dependencies, including missing inputs.' },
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
      + 'On private checklists, notes and measured counts may use only the requester’s own checklist/home material. '
      + 'After reading other restricted sources, record status only: omit note and progress '
      + '(or use progress: null to clear old counts).',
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
          type: ['object', 'null'],
          description:
            'Optional measured counts within this step, never checklist totals. '
            + 'Omit to preserve; null clears old counts. '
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
