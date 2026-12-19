import { AGENT_REMINDER_PENDING_PER_THREAD, CHECK_BACK_IN_MINUTES, TICKET_WORK_CHECK_BACK_MAX_MINUTES } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const SCHEDULE_TASK_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'schedule_task',
  category: 'scheduling',
  summary: 'Create or amend this agent\'s scheduled task.',
  label: 'Schedule Task',
  description: 'Create or edit a schedule. In a DM, repeating tasks get a separate conversation by default. '
    + 'Use the conversation clock unless the person specifies another zone. '
    + 'A frequency suffices. Choose missing times. For monitoring, tell each run what to look up and when '
    + 'to notify. Defer lookups until then unless asked to act now. To amend, read by id, '
    + 'replace instructions, preserve destination and authorizer. Omit unchanged schedule/name. Verify receipt.',
  parameters: {
    type: 'object',
    properties: {
      id: {
        type: 'string', format: 'uuid',
        description: 'Amend this task UUID. Omit to create.',
      },
      instructions: {
        type: 'string',
        description: 'Work, reporting and silence conditions.',
      },
      schedule: {
        type: 'object',
        description: 'Required on create.',
        properties: {
          kind: {
            type: 'string',
            enum: ['once', 'recurring', 'interval'],
            description: 'once uses at, recurring uses cron, interval uses every_minutes.',
          },
          at: {
            type: 'string',
            description: 'Future ISO 8601 with offset or Z, relative to supplied clock.',
          },
          cron: {
            type: 'string',
            description:
              'Five fields. Example for twice a week at 9 am: 0 9 * * 1,4.',
          },
          every_minutes: {
            type: 'integer',
            minimum: 1,
          },
          timezone: {
            type: 'string',
            description: 'IANA zone for cron. Supply the zone from the conversation clock unless overridden.',
          },
        },
        required: ['kind'],
      },
      target: {
        type: 'string',
        description:
          'Omit for this room. Only for another room, use its channel ID or project/channel slug from channel_find.',
      },
      name: {
        type: 'string',
      },
      conversation: {
        type: 'string',
        enum: ['own', 'here'],
        description: 'In a DM, "own" gives repeating updates a separate chat with no prior history. '
          + 'Use "here" only when asked to post here or for one-offs. With id, only when a one-off becomes repeating.',
      },
    },
    required: ['instructions'],
  },
  safe: false,
}

export const LIST_SCHEDULED_TASKS_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'list_scheduled_tasks',
  category: 'scheduling',
  summary: 'List scheduled tasks created for the current user.',
  label: 'List Scheduled Tasks',
  description:
    'List this user’s agent tasks, timing, target and status. Calendar events are separate. '
    + 'Pass a task UUID for full instructions before amendment.',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string', format: 'uuid' } },
  },
  safe: true,
}

export const CANCEL_SCHEDULED_TASK_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'cancel_scheduled_task',
  category: 'scheduling',
  summary: 'Disable a scheduled task by its ID or name.',
  label: 'Cancel Scheduled Task',
  description:
    'Disable an agent task only when asked to stop it. Use its task UUID or exact name. '
    + 'This cannot change a calendar event or redirect updates.',
  parameters: {
    type: 'object',
    properties: {
      id: {
        type: 'string', format: 'uuid',
      },
      name: {
        type: 'string',
      },
    },
  },
  safe: false,
}

/**
 * `check_back_in`: a one-off reminder an agent sets for itself
 * (docs/standards/ticket-work.md → "Reminders, the quiet wake and the sweep").
 * Not a schedule: it never runs as a person, and in ticket work fires as the
 * work record's own wake.
 */
export const CHECK_BACK_IN_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'check_back_in',
  category: 'scheduling',
  summary: 'Wake yourself in this thread after a number of minutes.',
  label: 'Check Back In',
  description:
    `Wake me in this thread after \`minutes\` (${CHECK_BACK_IN_MINUTES.min} to ${CHECK_BACK_IN_MINUTES.max}). `
    + 'Use it when you are waiting for something that will not wake you, such as CI or a person\'s answer. '
    + 'It replaces this ticket\'s pending reminder. In ticket work every reminder that fires counts as '
    + `one of the ticket's wakes, and a wait longer than ${TICKET_WORK_CHECK_BACK_MAX_MINUTES} minutes is shortened `
    + 'to that: an assigned ticket is checked at least hourly. Outside ticket work you wake as yourself, with nobody behind the run, '
    + `and a conversation holds at most ${AGENT_REMINDER_PENDING_PER_THREAD} pending reminders; it is `
    + 'refused in a direct conversation with the Personal Assistant or the Agent Designer.',
  parameters: {
    type: 'object',
    properties: {
      minutes: {
        type: 'integer',
        minimum: CHECK_BACK_IN_MINUTES.min,
        maximum: CHECK_BACK_IN_MINUTES.max,
        description: `Minutes from now, a whole number from ${CHECK_BACK_IN_MINUTES.min} to ${CHECK_BACK_IN_MINUTES.max}.`,
      },
      note: {
        type: 'string',
        description:
          'What you are waiting for, in a few words ("waiting for CI"). It is shown on the ticket and '
          + 'handed back to you when the reminder fires.',
      },
    },
    required: ['minutes', 'note'],
  },
  safe: false,
}

export const LIST_CHECK_BACK_INS_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'list_check_back_ins',
  category: 'scheduling',
  summary: 'List pending follow-up reminders in this conversation.',
  label: 'List Check Backs',
  description:
    'Read the pending reminders you set here, including each ID, note and due time. Use this when someone asks what you will remind them about. Scheduled tasks and ticket-work reminders have separate controls.',
  parameters: {
    type: 'object',
    properties: {
      cursor: { type: 'string', description: 'Continue from the nextCursor returned by the previous list.' },
    },
  },
  safe: true,
}

export const CANCEL_CHECK_BACK_IN_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'cancel_check_back_in',
  category: 'scheduling',
  summary: 'Cancel a pending follow-up reminder in this conversation.',
  label: 'Cancel Check Back',
  description:
    'Cancel one reminder you set here, using its exact reminder ID. If you do not know the ID, list the pending reminders first. This does not cancel scheduled tasks or ticket-work reminders.',
  parameters: {
    type: 'object',
    properties: {
      reminderId: {
        type: 'string',
        description: 'The reminder ID returned by check_back_in or list_check_back_ins.',
      },
    },
    required: ['reminderId'],
  },
  safe: false,
}

const taskScheduleParameters = SCHEDULE_TASK_TOOL_DEFINITION.parameters.properties['schedule'] as {
  properties: Record<string, unknown>
}
const messageScheduleParameters = {
  ...taskScheduleParameters,
  description: 'Delivery timing.',
  properties: { ...taskScheduleParameters.properties,
    timezone: { type: 'string',
      description: 'Recipient IANA zone required for recurring messages.' },
  },
}

export const SCHEDULE_MESSAGE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'schedule_message', category: 'scheduling', summary: 'Schedule an exact message from this agent.',
  label: 'Schedule Message', safe: false,
  description: 'Deliver exact text later without inference. For fresh work use schedule_task. '
    + 'One time per chat. For local-time delivery schedule separately per recipient; ask for unknown zones. '
    + 'Inspect/cancel with list_scheduled_tasks/cancel_scheduled_task. Receipt reports redactions.',
  parameters: { type: 'object', properties: {
    content: { type: 'string' },
    schedule: messageScheduleParameters,
    target: SCHEDULE_TASK_TOOL_DEFINITION.parameters.properties['target'],
    name: SCHEDULE_TASK_TOOL_DEFINITION.parameters.properties['name'],
    conversation: { type: 'string', enum: ['own', 'here'], description: 'As for schedule_task.' },
  }, required: ['content', 'schedule'] },
}

/** Scheduling is intrinsic to every agent; destination and owner admission still apply. */
export const ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS: ReadonlySet<string> = new Set([
  'schedule_message', 'schedule_task', 'list_scheduled_tasks', 'cancel_scheduled_task',
])

/** Every scheduling tool, in the order the catalogue lists them. */
export const SCHEDULE_TOOL_DEFINITIONS: readonly BuiltinToolDefinition[] = [
  SCHEDULE_TASK_TOOL_DEFINITION,
  SCHEDULE_MESSAGE_TOOL_DEFINITION,
  LIST_SCHEDULED_TASKS_TOOL_DEFINITION,
  CANCEL_SCHEDULED_TASK_TOOL_DEFINITION,
  CHECK_BACK_IN_TOOL_DEFINITION,
  LIST_CHECK_BACK_INS_TOOL_DEFINITION,
  CANCEL_CHECK_BACK_IN_TOOL_DEFINITION,
]
