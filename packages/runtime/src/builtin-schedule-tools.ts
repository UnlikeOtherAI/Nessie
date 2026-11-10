import { AGENT_REMINDER_CAPS, CHECK_BACK_IN_MINUTES } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const SCHEDULE_TASK_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'schedule_task',
  category: 'scheduling',
  summary: 'Create or amend this agent\'s scheduled task.',
  label: 'Schedule Task',
  description:
    'Schedule yourself to run a task later — once, on a recurring cron schedule, ' +
    'or on a fixed interval. The task can be ANYTHING you are able to do with your ' +
    'tools (web search, fetching URLs, reading/writing files, sending messages, ' +
    'MCP tools, delegating to sub-agents, etc.) — describe it in plain language in ' +
    '`instructions`. When the schedule fires you run with those instructions as ' +
    'your prompt, and what is worth telling goes to the target conversation; findings are saved to ' +
    'your long-term memory automatically. Defaults to the current conversation if ' +
    'no target is given. Examples: every weekday 9am → cron "0 9 * * 1-5"; ' +
    'hourly → cron "0 * * * *"; once at a specific time → kind "once" with an ISO ' +
    '`at`; every 30 minutes → kind "interval" with every_minutes 30. ' +
    'For an amendment, inspect list_scheduled_tasks and pass the existing task id ' +
    'with the complete replacement instructions. Omit schedule to preserve its cadence ' +
    'and next run; omit name to preserve its label. The destination and authorizer stay ' +
    'the same; omit target. Do not create a duplicate. If also asked to start now, ' +
    'save the amendment and perform the task in this turn. Confirm the saved tool result ' +
    'before claiming future runs changed.',
  parameters: {
    type: 'object',
    properties: {
      id: {
        type: 'string',
        description: 'Existing task id from list_scheduled_tasks to amend. Omit only to create a new task.',
      },
      instructions: {
        type: 'string',
        description:
          'Plain-language description of the task to perform each time the ' +
          'schedule fires, including what is worth telling the person and when to stay quiet.',
      },
      schedule: {
        type: 'object',
        description: 'Required for a new task. Omit when amending to keep its timing unchanged.',
        properties: {
          kind: {
            type: 'string',
            enum: ['once', 'recurring', 'interval'],
            description:
              '"once" = a single run at `at`; "recurring" = repeat on `cron`; ' +
              '"interval" = repeat every `every_minutes` minutes.',
          },
          at: {
            type: 'string',
            description:
              'Absolute ISO 8601 date-time for a one-off run (kind "once"), e.g. '
              + '"2026-06-01T09:00:00Z". Must include a UTC offset/Z and be in the '
              + 'future. Resolve relative times ("tomorrow 9am") against the current '
              + 'time given in your system context.',
          },
          cron: {
            type: 'string',
            description:
              'Standard 5-field cron expression for recurring runs (kind "recurring").',
          },
          every_minutes: {
            type: 'integer',
            description: 'Interval length in minutes (kind "interval").',
            minimum: 1,
          },
          timezone: {
            type: 'string',
            description:
              'IANA timezone (e.g. "Europe/London") applied to cron schedules. '
              + 'Defaults to UTC if omitted — set it when the user means a local '
              + 'wall-clock time, asking them if their timezone is unknown.',
          },
        },
        required: ['kind'],
      },
      target: {
        type: 'string',
        description:
          'Optional channel ID or scoped slug (project/channel) to post results into. ' +
          'Omit to use the current conversation. Use channel_find first when you only know a name.',
      },
      name: {
        type: 'string',
        description: 'Optional short label for the scheduled task.',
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
    'List the scheduled tasks you have created for the current user, including ' +
    'their schedule, target conversation, next run time, and whether they are active. ' +
    'Pass an id to read that task\'s complete saved instructions before amending it.',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string', description: 'Optional exact task id to inspect before an amendment.' } },
  },
  safe: true,
}

export const CANCEL_SCHEDULED_TASK_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'cancel_scheduled_task',
  category: 'scheduling',
  summary: 'Disable a scheduled task by its ID or name.',
  label: 'Cancel Scheduled Task',
  description:
    'Cancel (disable) a previously scheduled task by its id or name so it stops ' +
    'running.',
  parameters: {
    type: 'object',
    properties: {
      id: {
        type: 'string',
        description: 'The scheduled task id to cancel.',
      },
      name: {
        type: 'string',
        description: 'The scheduled task name to cancel (used when id is omitted).',
      },
    },
  },
  safe: false,
}

/**
 * `check_back_in`: a one-off reminder an agent sets for itself
 * (docs/standards/ticket-work.md → "Reminders, the quiet wake and the sweep").
 * Not a schedule: it never runs as a person, counts against no person's
 * schedule cap, and in ticket work fires as the work record's own wake.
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
    + 'one of the ticket\'s wakes. Outside ticket work you wake as yourself, with nobody behind the run, '
    + `and a conversation holds at most ${AGENT_REMINDER_CAPS.pendingPerThread} pending reminders; it is `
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
  description: 'Delivery timing. A recurring local time requires the recipient IANA timezone.',
  properties: { ...taskScheduleParameters.properties,
    timezone: { type: 'string',
      description: 'Required for recurring messages: recipient IANA timezone, e.g. Europe/Prague. Ask if unknown.' },
  },
}

export const SCHEDULE_MESSAGE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'schedule_message', category: 'scheduling', summary: 'Schedule an exact message from this agent.',
  label: 'Schedule Message', safe: false,
  description: 'Save the exact content to appear as a message from you at the scheduled time, without another '
    + 'model run. Defaults to this conversation; target may name another channel you are allowed to post in. '
    + 'For 7am in a recipient’s local time, use cron 0 7 * * * and that recipient’s IANA timezone. '
    + 'A shared conversation has one delivery time: schedule separately in each recipient conversation when '
    + 'their local times differ. Never use the server timezone or assume UTC for a local time. '
    + 'If the recipient timezone is unknown, ask. For a one-off use an ISO timestamp with offset/Z. '
    + 'Use list_scheduled_tasks and cancel_scheduled_task to inspect or cancel saved messages. '
    + 'Detected secrets are redacted before saving; the result reports that change. '
    + 'Use schedule_task when you need to do work or generate fresh content later.',
  parameters: { type: 'object', properties: {
    content: { type: 'string', description: 'Exact message text to deliver later.' },
    schedule: messageScheduleParameters,
    target: SCHEDULE_TASK_TOOL_DEFINITION.parameters.properties['target'],
    name: SCHEDULE_TASK_TOOL_DEFINITION.parameters.properties['name'],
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
