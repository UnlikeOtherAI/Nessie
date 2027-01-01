import {
  PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT,
  PROJECT_AUTONOMOUS_DRIVE_MODES,
} from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const PROJECT_DRIVE_GET_TOOL_ID = 'project_drive_get'
export const PROJECT_DRIVE_SET_TOOL_ID = 'project_drive_set'

/**
 * Per-project autonomous work drive controls (docs/standards/project-autonomous-drive.md).
 *
 * A board editor can throttle, pause, or bump up an agent's autonomous ticket pickup
 * per project simply by sending the agent a chat message. `project_drive_set` requires
 * the person's own live chat turn and live board-edit permission; throttling down never
 * aborts running coding sessions.
 */
export const PROJECT_DRIVE_TOOL_DEFINITIONS: readonly BuiltinToolDefinition[] = [
  {
    id: PROJECT_DRIVE_GET_TOOL_ID,
    category: 'conversation',
    summary: 'Read this agent\'s autonomous drive, active tickets and backlog per project.',
    label: 'Read Project Autonomous Drive',
    description: 'Inspect this agent\'s per-project autonomous drive mode (off, steady, high, max), effective parallel '
      + 'ticket cap, active in-progress and review ticket counts, and unblocked backlog count. Pass projectId for one '
      + 'project, or omit it in chat to list every project where this agent has a board ticket trigger. '
      + 'Project views also flag your In progress tickets without live work and Done tickets with unchecked ordinary Evals. '
      + 'For Review, inspect up to five of your oldest active tickets awaiting answers with ticket_read and '
      + 'ticket_comment_list (order="newest") in that project room. If unavailable, name the decision for the lead. '
      + 'Live criteria use separate deployment proof. '
      + 'Check existing evidence before planning independent verification. These counts grant no new authority.',
    parameters: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          format: 'uuid',
          description: 'Optional project id. Omit in a project room to inspect that room\'s project, or in DM to list all.',
        },
      },
    },
    safe: true,
  },
  {
    id: PROJECT_DRIVE_SET_TOOL_ID,
    category: 'conversation',
    summary: 'Pause, throttle or raise this agent\'s autonomous ticket pickup on a project.',
    label: 'Set Project Autonomous Drive',
    description: 'Use when a person with board edit permission asks you in chat to pause, slow down, throttle, turn on, '
      + 'or bump up autonomous ticket pickup on a project (for example: "bump ERP to max", "throttle ERP to 1", '
      + '"pause autonomous pickup on ERP", "take up to 6 tickets in parallel"). Modes: off (0), steady (default 2), '
      + 'high (default 4), max (default 8, bounded by free Computer session slots). Pass maxParallel (0-'
      + `${PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT}) for an exact parallel cap. Only works during the person's own `
      + 'live chat message. Throttling down never aborts running sessions; bumping up immediately pulls eligible '
      + 'unblocked backlog tickets up to the new cap and available capacity.',
    parameters: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          format: 'uuid',
          description: 'Project id to update (optional inside a project channel, where it defaults to that project).',
        },
        mode: {
          type: 'string',
          enum: [...PROJECT_AUTONOMOUS_DRIVE_MODES],
          description: 'Target autonomous drive level: off, steady, high, or max.',
        },
        maxParallel: {
          type: ['integer', 'null'],
          minimum: 0,
          maximum: PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT,
          description: 'Optional exact cap on parallel active non-review tickets (0-16). Null restores the mode default.',
        },
        note: {
          type: ['string', 'null'],
          maxLength: 400,
          description: 'Short optional note capturing the person\'s pacing instruction.',
        },
      },
      required: ['mode'],
    },
    safe: false,
  },
]
