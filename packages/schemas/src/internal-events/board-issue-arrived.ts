import { z } from 'zod'

import { defineInternalEvent } from '../internal-event-definition.js'

export const BOARD_ISSUE_ARRIVED_PURPOSE = 'board.issue_triage'
export const BOARD_ISSUE_TRIAGE_TOOLS = [
  'ticket_list', 'ticket_read', 'ticket_board_read', 'ticket_labels_read', 'ticket_comment_list',
  'ticket_update', 'ticket_move', 'ticket_comment_add',
] as const

export const BoardIssueArrivedPayloadSchema = z.object({
  taskId: z.string().uuid(), sourceId: z.string().uuid(), createdAt: z.string().datetime(),
}).strict()

/** A new provider issue, rather than the first import of an older issue. */
export const BOARD_ISSUE_ARRIVED_EVENT = defineInternalEvent({
  name: 'board.issue_arrived',
  labelKey: 'internalEvents.board.issue_arrived.label',
  descriptionKey: 'internalEvents.board.issue_arrived.description',
  description: 'Triage newly created issues from one connected GitHub repository source. Opens one thread per issue '
    + 'in a public channel of that project. Only issues created after this trigger was installed qualify; '
    + 'imports, edits, comments and webhook retries do not start new work. Reads existing project tickets to compare '
    + 'duplicates. May change only the arriving issue’s labels, Nessie priority, comments and closed status. '
    + 'No implementation, machine access, scheduling or agent configuration. Required tool grants: '
    + BOARD_ISSUE_TRIAGE_TOOLS.join(', ') + '.',
  purpose: BOARD_ISSUE_ARRIVED_PURPOSE,
  payloadSchema: BoardIssueArrivedPayloadSchema,
  summarySchema: BoardIssueArrivedPayloadSchema,
  scope: { kind: 'board_source', configKey: 'sourceId' },
  threads: 'per_subject',
  subjectNoun: 'issue',
  subjectWakeLimits: { perHour: 1, perDay: 1 },
  trust: 'untrusted',
  toolCategories: { projects: 'all' },
  allowedTools: [...BOARD_ISSUE_TRIAGE_TOOLS],
  targetChannel: 'public_project_channel',
  config: {
    projectId: z.string().uuid().describe('The project owning the connected source and target channel, from project_list.'),
    sourceId: z.string().uuid().describe('The connected GitHub repository source from the project board’s Sources settings.'),
    instructions: z.object({ general: z.string().trim().min(1).max(4_000)
      .describe('Standing instructions for labels, priority and duplicate decisions; no implementation work.') })
      .strict().describe('How to label, prioritize and identify genuine duplicates. Leave uncertain duplicates open.'),
  },
  result: null,
  oneLivePerScope: true,
  skipReasons: {
    backlog: 'The issue predates this trigger; imported backlog is not triaged.',
    issue_unavailable: 'The arriving issue is no longer open on this source’s board.',
  },
})
