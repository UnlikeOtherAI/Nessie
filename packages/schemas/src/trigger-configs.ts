import { z } from 'zod'

import {
  DocumentTriggerFireOnFieldSchema,
  DocumentTriggerIncludeAgentEditsSchema,
  DocumentTriggerInstructionsSchema,
  DocumentTriggerKindsSchema,
  DocumentTriggerLabelsSchema,
  DocumentTriggerQuietSecondsSchema,
} from './document-triggers.js'
import { InternalEventTriggerConfigSchema, internalEventConfigArm, internalEvents } from './internal-events.js'
import type { AgentTriggerType } from './lifecycle.js'
import { describeObjectFields } from './schema-prose.js'
import { TicketAssignOnPickupSchema, TicketChangedStoredConfigSchema } from './ticket-triggers.js'

/**
 * What each agent trigger type is configured with, as one discriminated union
 * (docs/plans/2026-09-23-ticket-driven-agents/triggers.md, "Configuration").
 *
 * Every field carries a `.describe()`, and the agent tools' `type` enum and
 * config prose, and the Agent Designer's trigger catalogue, are generated from
 * this union rather than written by hand. So the union holds exactly the types
 * an agent may be given (a test holds it equal to `RELEASED_TRIGGER_TYPES`).
 *
 * `ticket_changed` and `document_changed` are validated by their arms, by
 * `createAgentTrigger` and `updateAgentTrigger`, which answer with field-level
 * refusals. The other arms describe the keys their fire paths read, and are
 * open to the keys they do not name; those types keep the checks they always
 * had, and the generic refusal with them.
 */

const uuid = z.string().uuid()

const promptField = z
  .string()
  .optional()
  .describe('What the agent should do when this fires.')

const untilField = z
  .string()
  .optional()
  .describe('An ISO 8601 time after which it never runs again.')

/**
 * Whose a trigger is, as the agent tools describe their `visibility` argument
 * (docs/standards/trigger-visibility.md). Beside the config union rather than
 * in it: it is one choice for the trigger, not a setting of a type.
 */
export const TRIGGER_VISIBILITY_RULE =
  '"private": only the owner sees the trigger, and automatic runs act as them, with their access to files '
  + 'and connected accounts. "team": the trigger follows team access, and automatic runs act as the agent, '
  + 'with the access the agent has in the team.'

export const TRIGGER_CREATE_VISIBILITY_DESCRIPTION = `${TRIGGER_VISIBILITY_RULE} On a shared agent, scheduled and `
  + 'interval triggers default to private. Manual, ordinary webhook and open event triggers default to team. '
  + 'The Personal Assistant is always private. A private agent’s selectable triggers are private. '
  + 'Ticket, document, catalogue event and Sentry webhook triggers are team-wide.'

export const TRIGGER_UPDATE_VISIBILITY_DESCRIPTION = `${TRIGGER_VISIBILITY_RULE} Omit visibility to keep it. `
  + 'On a live turn in your private conversation, an eligible trigger made private belongs to you. '
  + 'Made team-wide, it uses the agent’s team access and you become its payer. '
  + 'Fixed-scope and email triggers keep their scope.'

/** Deliveries accepted before a change of authority keep their original revision. */
export const triggerVisibilityRevision = (config: unknown): string | undefined => {
  if (!config || typeof config !== 'object' || !('visibilityRevision' in config)) return undefined
  const parsed = uuid.safeParse(config.visibilityRevision)
  return parsed.success ? parsed.data : undefined
}

export const ManualTriggerConfigSchema = z
  .object({ prompt: promptField })
  .passthrough()
  .describe('Runs when a person presses Run on the Triggers page.')

export const ScheduledTriggerConfigSchema = z
  .object({
    cron: z.string().describe('A cron expression, e.g. "0 9 * * 1-5" for 09:00 on weekdays.'),
    timezone: z.string().optional().describe('The IANA time zone the cron is read in, e.g. "Europe/Prague".'),
    until: untilField,
    mode: z.literal('once').optional().describe('Fire once, at nextRunAt, and then stop.'),
    prompt: promptField,
  })
  .passthrough()
  .describe('Runs on a cron schedule.')

export const IntervalTriggerConfigSchema = z
  .object({
    interval_minutes: z.number().int().min(1).describe('Minutes between two runs.'),
    until: untilField,
    prompt: promptField,
  })
  .passthrough()
  .describe('Runs every so many minutes.')

export const WebhookTriggerConfigSchema = z
  .object({ prompt: promptField })
  .passthrough()
  .describe(
    'Runs when a request reaches its intake URL. Its intake key is generated for it '
    + 'and read from the Triggers page, never from chat.',
  )

export const EventTriggerConfigSchema = z
  .object({
    events: z.array(z.string()).min(1).describe('The event names that start the agent.'),
    filter: z
      .record(z.unknown())
      .optional()
      .describe('An exact match on the event payload\'s top-level fields.'),
    prompt: promptField,
  })
  .passthrough()
  .describe('Runs when one of the named platform events happens.')

/** The open (legacy) shape: arbitrary names and a flat filter, unchanged, and tried after the catalogue. */
export const OpenEventTriggerConfigSchema = EventTriggerConfigSchema

/**
 * An `event` trigger's config: a catalogue event with the settings that event
 * takes (docs/standards/internal-events.md), else the open shape. The server
 * tells them apart by `event` (`isInternalEventTriggerConfig`); a catalogue
 * arm is strict, so the open arm's passthrough never admits its unknown keys.
 */
export const AnyEventTriggerConfigSchema = z
  .union([InternalEventTriggerConfigSchema, OpenEventTriggerConfigSchema])
  .describe(
    'Runs when a named internal event happens (a catalogue event, with its own settings), or on one of the '
    + 'open platform events.',
  )

/** Why the target channel of an `event` trigger is constrained, said once. */
export const INTERNAL_EVENT_TARGET_CHANNEL_RULE =
  'For an open event, the channel the run posts in. For a catalogue event that works in a project channel, a live, '
  + 'ordinary, public channel of the project that the agent is bound to, because everyone who can read the channel '
  + 'can open the threads the event opens there; leave it out for an event that opens its threads in a channel of '
  + 'its own.'

// ─── ticket_changed ─────────────────────────────────────────────────────────

/** A trigger's per-ticket limits, as a person may set them. */
export const TICKET_TRIGGER_LIMIT_DEFAULTS = { startsPerDay: 20, wakesPerTicket: 30 } as const

/** The platform ceiling each limit is clamped to, whatever a trigger says. */
export const TICKET_TRIGGER_LIMIT_CEILINGS = { startsPerDay: 100, wakesPerTicket: 100 } as const

export const TicketTriggerLimitsSchema = z
  .object({
    wakesPerTicket: z
      .number()
      .int()
      .min(1)
      .max(TICKET_TRIGGER_LIMIT_CEILINGS.wakesPerTicket)
      .default(TICKET_TRIGGER_LIMIT_DEFAULTS.wakesPerTicket)
      .describe(
        'Model runs one ticket\'s work may use, the pickup included. When they are used up the '
        + 'work stops, and a person restarts it by moving the ticket out of and back into a start-work column.',
      ),
    startsPerDay: z
      .number()
      .int()
      .min(1)
      .max(TICKET_TRIGGER_LIMIT_CEILINGS.startsPerDay)
      .default(TICKET_TRIGGER_LIMIT_DEFAULTS.startsPerDay)
      .describe('Tickets this trigger may start work on in one day.'),
  })
  .strict()
  .default({})
  .describe('Limits the platform enforces on this trigger\'s work.')
export type TicketTriggerLimits = z.infer<typeof TicketTriggerLimitsSchema>

/** The quiet wake's default and bounds, in minutes. */
export const TICKET_QUIET_WAKE_MINUTES = { default: 30, min: 15, max: 1440 } as const

/**
 * The quiet wake: an `active` record with no working session, no pending
 * reminder, no open question and no wake for this long is woken with reason
 * `quiet`, so a ticket a weak model forgot never sits in progress for ever.
 */
export const TicketQuietWakeMinutesSchema = z
  .number()
  .int()
  .min(TICKET_QUIET_WAKE_MINUTES.min)
  .max(TICKET_QUIET_WAKE_MINUTES.max)
  .nullable()
  .default(TICKET_QUIET_WAKE_MINUTES.default)
  .describe(
    'Minutes of quiet after which the platform wakes the agent on live work that has nothing else '
    + 'scheduled — no reminder, no question waiting for an answer, no wake. Each quiet wake counts '
    + 'against wakesPerTicket. null turns the quiet wake off.',
  )

/** How long work waits for its own offline machine before another may take it, in hours. */
export const TICKET_WAITING_MACHINE_HOURS = { default: 24, min: 1, max: 168 } as const

/**
 * A ticket's work that waits for the machine it was working on, gone offline,
 * keeps that machine's slot. After this many hours the platform takes the work
 * off it and queues it again, so another machine of the pool can take it; the
 * offline machine's sessions are closed when it reconnects. Not one of the
 * terms machine access pins: it only decides which of the confirmed machines
 * works the ticket.
 */
export const TicketWaitingMachineHoursSchema = z
  .number()
  .int()
  .min(TICKET_WAITING_MACHINE_HOURS.min)
  .max(TICKET_WAITING_MACHINE_HOURS.max)
  .default(TICKET_WAITING_MACHINE_HOURS.default)
  .describe(
    'Hours a ticket\'s work waits for its own machine to come back online. After that it is queued again '
    + 'for another machine of the pool, and a new coding session starts there.',
  )

export const TicketTriggerInstructionsSchema = z.object({
  general: z.string({ required_error: 'Give the agent its written workflow.' })
    .trim().min(1, 'Give the agent its written workflow.').describe(
    'The complete written workflow. Read the ticket as the task brief. Describe startup, progress, '
    + 'follow-up, completion and machine choice here, or reference a skill the agent can read.',
  ),
}, { required_error: 'give the agent its written workflow, at least {"general": "…"}' })
  .strict().describe('One written workflow, applied in the context of each event.')
export type TicketTriggerInstructions = z.infer<typeof TicketTriggerInstructionsSchema>

const PICKUP_COLUMN_REFUSAL =
  'name a column by exactly one of {"id": …}, {"name": …} or {"category": "todo" | "in_progress" | "review"}'

/**
 * A start-work column as a person or the Designer names it; stored by id.
 * Each form refuses a second key with the same sentence the union refuses a
 * shape it does not know, so `{id, name}` never reads as "unrecognized key".
 */
export const TicketPickupColumnSchema = z.union(
  [
    z.object({ id: uuid.describe('A column id, from project_structure_read.') })
      .strict(PICKUP_COLUMN_REFUSAL),
    z.object({
      name: z.string().trim().min(1).describe('A column\'s name on the board, matched without case.'),
    }).strict(PICKUP_COLUMN_REFUSAL),
    z.object({
      category: z
        .enum(['todo', 'in_progress', 'review'])
        .describe('Every column of this category on the board.'),
    }).strict(PICKUP_COLUMN_REFUSAL),
  ],
  { errorMap: () => ({ message: PICKUP_COLUMN_REFUSAL }) },
)
export type TicketPickupColumn = z.infer<typeof TicketPickupColumnSchema>

const stored = TicketChangedStoredConfigSchema.shape

/**
 * The `ticket_changed` config as a person or the Designer writes it. The
 * server resolves it into `TicketChangedStoredConfigSchema` — the board and
 * the pickup columns by id — so follow and endOn are that schema's own
 * fields, and the stored form and this one cannot disagree about them.
 */
export const TicketChangedTriggerConfigSchema = z
  .object({
    boardId: uuid
      .optional()
      .describe('The board whose tickets this trigger works. May be left out when the project has one board.'),
    boardResearch: stored.boardResearch.describe(
      'Explicit human-sponsored serial research. Null keeps ordinary human-origin admission. '
      + 'Only a person can authorize the exact coordinator, receiving rule and CRM tools.',
    ),
    onAssignment: stored.onAssignment,
    typeIds: stored.typeIds,
    pickup: z
      .object({
        columns: z
          .array(TicketPickupColumnSchema)
          .min(1)
          .describe('Start-work columns: a person who can edit the board moving a ticket into one starts work.'),
        assignOnPickup: TicketAssignOnPickupSchema,
      })
      .strict()
      .nullable()
      .optional()
      .describe('Leave out, or set null, when only assignment starts work.'),
    follow: stored.follow.describe('Which changes wake the agent while a ticket\'s work is live.'),
    endOn: stored.endOn,
    instructions: TicketTriggerInstructionsSchema,
  })
  .strict()
  .describe(
    'Starts an agent\'s work when a board editor assigns a ticket to it (onAssignment), or moves it into a '
    + 'start-work column, or creates it there, and wakes the agent again while the work is live. '
    + 'A move by an agent, an API token or a connected board never starts work. Every ticket '
    + 'gets its own work thread in the target channel.',
  )
export type TicketChangedTriggerConfig = z.infer<typeof TicketChangedTriggerConfigSchema>

/**
 * The stored config with its limits and instructions typed, for the readers
 * that need them (the work record and its kickoffs). Instructions stay
 * optional: a trigger migrated from a board watcher has none until a person
 * writes them.
 */
export const TicketChangedWorkConfigSchema = TicketChangedStoredConfigSchema.extend({
  instructions: TicketTriggerInstructionsSchema.optional(),
})
export type TicketChangedWorkConfig = z.infer<typeof TicketChangedWorkConfigSchema>

/** Why the target channel of a ticket trigger is constrained, said once. */
export const TICKET_TRIGGER_TARGET_CHANNEL_RULE =
  'A live, ordinary, public channel of the board\'s project that the agent is bound to. It must be '
  + 'public because every ticket reader has to be able to open the ticket\'s work thread.'

// ─── document_changed ───────────────────────────────────────────────────────

/**
 * The `document_changed` config as a person or the Designer writes it. The
 * server resolves it into `DocumentChangedStoredConfigSchema` — the space
 * always by id — so the narrowing fields are that schema's own.
 */
export const DocumentChangedTriggerConfigSchema = z
  .object({
    spaceId: uuid
      .optional()
      .describe(
        'The document space to watch, of the target channel\'s project. May be left out: then the space of '
        + 'folderPageId or pageIds, or else the project\'s Documents space.',
      ),
    folderPageId: uuid.optional().describe('Only pages inside this folder, at any depth.'),
    pageIds: z.array(uuid).min(1).max(50).optional().describe('Only these pages.'),
    labels: DocumentTriggerLabelsSchema.optional(),
    kinds: DocumentTriggerKindsSchema,
    fireOn: DocumentTriggerFireOnFieldSchema,
    quietSeconds: DocumentTriggerQuietSecondsSchema,
    includeAgentEdits: DocumentTriggerIncludeAgentEditsSchema,
    instructions: DocumentTriggerInstructionsSchema,
  })
  .strict()
  .describe(
    'Wakes the agent when a watched document of the project is saved (or published), once per quiet '
    + 'window, to review the change. An edit to a ticket\'s document reaches that ticket\'s live work for the '
    + 'same agent, in its work thread; any other edit is reviewed in the document\'s own thread in the target '
    + 'channel. The agent reads the change with kb_page_diff; nothing of the document is in the wake itself.',
  )
export type DocumentChangedTriggerConfig = z.infer<typeof DocumentChangedTriggerConfigSchema>

/** Why the target channel of a document trigger is constrained, said once. */
export const DOCUMENT_TRIGGER_TARGET_CHANNEL_RULE =
  'A live, ordinary, public channel of the documents\' project that the agent is bound to. Every reader of '
  + 'that channel must be able to read the watched space, because the agent reviews each change there.'

// ─── The union ─────────────────────────────────────────────────────────────

export const AgentTriggerConfigInputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('manual'), config: ManualTriggerConfigSchema }),
  z.object({ type: z.literal('scheduled'), config: ScheduledTriggerConfigSchema }),
  z.object({ type: z.literal('interval'), config: IntervalTriggerConfigSchema }),
  z.object({ type: z.literal('webhook'), config: WebhookTriggerConfigSchema }),
  z.object({
    type: z.literal('event'),
    targetChannelId: uuid.optional().describe(INTERNAL_EVENT_TARGET_CHANNEL_RULE),
    config: AnyEventTriggerConfigSchema,
  }),
  z.object({
    type: z.literal('ticket_changed'),
    targetChannelId: uuid.describe(TICKET_TRIGGER_TARGET_CHANNEL_RULE),
    config: TicketChangedTriggerConfigSchema,
  }),
  z.object({
    type: z.literal('document_changed'),
    targetChannelId: uuid.describe(DOCUMENT_TRIGGER_TARGET_CHANNEL_RULE),
    config: DocumentChangedTriggerConfigSchema,
  }),
])
export type AgentTriggerConfigInput = z.infer<typeof AgentTriggerConfigInputSchema>

type UnionType = AgentTriggerConfigInput['type']

/**
 * The trigger types an agent may be given, in the union's order: what the
 * agent tools' `type` enum offers, and what every create surface accepts.
 */
export const AGENT_TRIGGER_INPUT_TYPES: readonly (UnionType & AgentTriggerType)[] =
  AgentTriggerConfigInputSchema.options.map((option) => option.shape.type.value)

const armFor = (type: UnionType): z.AnyZodObject =>
  AgentTriggerConfigInputSchema.optionsMap.get(type) as z.AnyZodObject

/**
 * An `event` config's forms: the open shape, then each catalogue event as
 * `event = "<name>"` with its own fields beneath it — the catalogue as this
 * process holds it, so a registered fixture reads as a shipped entry does.
 */
const describeEventConfigForms = (depth: number): string[] => {
  const pad = '  '.repeat(depth)
  return [
    `${pad}- open events — ${OpenEventTriggerConfigSchema.description ?? ''}`.trimEnd(),
    ...describeObjectFields(OpenEventTriggerConfigSchema, depth + 1),
    ...internalEvents().flatMap((entry) => [
      `${pad}- event = "${entry.name}" — ${entry.description}`,
      ...describeObjectFields(internalEventConfigArm(entry).omit({ event: true }), depth + 1),
    ]),
  ]
}

/**
 * One trigger type's arm as bullets: what it does (its config's description),
 * then every other field the arm takes, then the config's own fields nested
 * under `config` — or, for a config that is a union of forms, each form.
 */
export const describeAgentTriggerType = (type: UnionType, depth = 0): string[] => {
  const arm = armFor(type)
  const config = arm.shape.config as z.ZodTypeAny
  const pad = '  '.repeat(depth)
  return [
    `${pad}- ${type} — ${config.description ?? ''}`.trimEnd(),
    ...describeObjectFields(arm.omit({ config: true, type: true }), depth + 1),
    ...config instanceof z.ZodUnion
      ? [`${pad}  - config: one of`, ...describeEventConfigForms(depth + 2)]
      : [`${pad}  - config: object`, ...describeObjectFields(config as z.AnyZodObject, depth + 2)],
  ]
}

/** Every type an agent may be given, described from the union. */
export const describeAgentTriggerTypes = (depth = 0): string[] =>
  AGENT_TRIGGER_INPUT_TYPES.flatMap((type) => describeAgentTriggerType(type, depth))
