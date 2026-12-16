import { z } from 'zod'

import { SUPPORT_EVENT } from './internal-events/clients-support-triage.js'
import { BOARD_ISSUE_ARRIVED_EVENT } from './internal-events/board-issue-arrived.js'

import {
  INTERNAL_EVENT_NAME_PATTERN,
  INTERNAL_EVENT_PAYLOAD_MAX_BYTES,
  type InternalEventDefinition,
} from './internal-event-definition.js'
import { NEWSLETTER_ACTIVITY_INTERNAL_EVENT } from './internal-events/newsletter-activity.js'
import { SOCIAL_PAGE_COMMENT_EVENT } from './internal-events/social-page-comment.js'

/**
 * The internal event catalogue (docs/standards/internal-events.md): the named
 * events a part of Nessie fires from the transaction that made its fact
 * durable, and everything derived from them — the typed config arm of an
 * `event` trigger, the purposes that drain alone, the delivery envelope and
 * the kickoff metadata.
 *
 * An entry lives in its own file under `internal-events/` and joins the
 * catalogue by one line here. A name outside the catalogue is an open event:
 * `POST /api/v1/workflows/events` and `dispatchEventTriggers` keep serving it unchanged.
 */

/**
 * The shipped catalogue: a public comment on a connected Page or Instagram
 * account (`social.page_comment`), and what a newsletter campaign's
 * recipients did (`newsletter.activity`), and a new connected GitHub issue
 * (`board.issue_arrived`). Every derivation below reads it at
 * call time, so a registered fixture joins it like a shipped entry.
 */
export const INTERNAL_EVENTS = [
  SOCIAL_PAGE_COMMENT_EVENT,
  NEWSLETTER_ACTIVITY_INTERNAL_EVENT,
  BOARD_ISSUE_ARRIVED_EVENT,
  SUPPORT_EVENT,
] as const satisfies readonly InternalEventDefinition[]

/** A shipped entry, for the typed payload of a source's fire. */
export type ShippedInternalEvent = (typeof INTERNAL_EVENTS)[number]

/**
 * A catalogue event's name: a shipped entry's, or a registered fixture's.
 * Checked at run time (`internalEventByName`), because a stored trigger names
 * an event the catalogue may no longer hold.
 */
export type InternalEventName = string

/**
 * A fixture's own hooks, registered beside it the way a feature registers its
 * hooks and its form beside its entry. Opaque here, because each is typed by
 * the package that reads it: `@nessie/team-admin` reads `install`
 * (`installHooksFor`), the worker `fire` (`fireHooksFor`), the admin `form`
 * (`internalEventFormFor`), each after its own shipped table.
 */
export type InternalEventFixtureHooks = {
  readonly install?: object
  readonly fire?: object
  readonly form?: object
}

type Fixture = { readonly entry: InternalEventDefinition; hooks: InternalEventFixtureHooks }

/**
 * Entries registered for this process by a test suite or a preview fixture —
 * never by production code, which ships only `INTERNAL_EVENTS` and the two
 * hook tables. A registered entry joins every lookup below, so the engine,
 * the run setup and the admin picker exercise it exactly as they would a
 * shipped one.
 */
const fixtures: Fixture[] = []

/** Every entry the catalogue holds in this process: the shipped ones, then any registered fixture. */
export const internalEvents = (): readonly InternalEventDefinition[] =>
  fixtures.length === 0 ? INTERNAL_EVENTS : [...INTERNAL_EVENTS, ...fixtures.map((fixture) => fixture.entry)]

/**
 * Tests and preview fixtures only. Registering the same entry again replaces
 * its hooks; another entry of a name the catalogue holds throws.
 */
export const registerInternalEventFixture = (
  entry: InternalEventDefinition,
  hooks: InternalEventFixtureHooks = {},
): void => {
  const existing = internalEvents().find((candidate) => candidate.name === entry.name)
  const fixture = fixtures.find((candidate) => candidate.entry === entry)
  if (existing && !fixture) throw new Error(`The internal event catalogue already holds ${entry.name}.`)
  if (fixture) fixture.hooks = hooks
  else fixtures.push({ entry, hooks })
}

/**
 * The fixture leaves the catalogue again. A suite that shares its process
 * with others (`--experimental-test-isolation=none`) registers around its own
 * tests only, so no other suite ever sees the fixture.
 */
export const unregisterInternalEventFixture = (entry: InternalEventDefinition): void => {
  const index = fixtures.findIndex((candidate) => candidate.entry === entry)
  if (index >= 0) fixtures.splice(index, 1)
}

/** A registered fixture's hooks, or none: a shipped entry's hooks live in their own tables. */
export const internalEventFixtureHooks = (name: string): InternalEventFixtureHooks =>
  fixtures.find((fixture) => fixture.entry.name === name)?.hooks ?? {}

export const internalEventByName = (name: string): InternalEventDefinition | null =>
  internalEvents().find((entry) => entry.name === name) ?? null

export const isInternalEventName = (value: unknown): value is InternalEventName =>
  typeof value === 'string' && internalEventByName(value) !== null

export const internalEventNames = (): InternalEventName[] => internalEvents().map((entry) => entry.name)

/** The entry whose run this purpose names: each entry has its own. */
export const internalEventByPurpose = (purpose: string | null | undefined): InternalEventDefinition | null =>
  purpose ? internalEvents().find((entry) => entry.purpose === purpose) ?? null : null

/** Every entry's purpose: each drains alone (`@nessie/db`'s `purposeDrainsAlone`). */
export const internalEventPurposes = (): ReadonlySet<string> =>
  new Set(internalEvents().map((entry) => entry.purpose))

export const isInternalEventPurpose = (purpose: string | null | undefined): boolean =>
  internalEventByPurpose(purpose) !== null

/** A name as stored: the pattern alone, so a delivery of an event since removed still reads. */
export const InternalEventStoredNameSchema = z.string().regex(INTERNAL_EVENT_NAME_PATTERN)

/** A name the catalogue holds now. */
export const InternalEventNameSchema = InternalEventStoredNameSchema.refine(isInternalEventName, {
  message: 'no such internal event',
})

// ─── The typed config ──────────────────────────────────────────────────────

/** One entry's arm of the config union: `{ event: '<name>', ...its config }`, strict. */
export const internalEventConfigArm = (entry: InternalEventDefinition): z.AnyZodObject =>
  z.object({
    event: z.literal(entry.name).describe('The internal event this trigger listens to.'),
    ...entry.config,
  }).strict().describe(entry.description)

export type InternalEventTriggerConfig = { event: InternalEventName } & Record<string, unknown>

type ConfigArms = [z.ZodDiscriminatedUnionOption<'event'>, ...z.ZodDiscriminatedUnionOption<'event'>[]]

/**
 * One strict arm per catalogue entry, built when it is read, so a registered
 * fixture is an arm like a shipped entry. With no entries it refuses every
 * config, which is what an empty catalogue means.
 */
export const InternalEventTriggerConfigSchema = z.lazy((): z.ZodType<InternalEventTriggerConfig> =>
  z.discriminatedUnion(
    'event',
    internalEvents().map(internalEventConfigArm) as unknown as ConfigArms,
  ) as unknown as z.ZodType<InternalEventTriggerConfig>)
  .describe('A catalogue event, with the settings that event takes.')

/** Whether a stored or submitted `event` config names a catalogue event rather than open ones. */
export const isInternalEventTriggerConfig = (config: unknown): boolean =>
  typeof config === 'object' && config !== null && !Array.isArray(config)
  && typeof (config as Record<string, unknown>)['event'] === 'string'

// ─── A fire's delivery ─────────────────────────────────────────────────────

/** The dedupe key a fire's delivery row holds: one delivery per (trigger, event, source key). */
export const internalEventDeliveryKey = (event: InternalEventName, dedupeKey: string): string =>
  `ie:${event}:${dedupeKey}`

/** `agent_trigger_deliveries.source` of every fire: the delivery-retry poller never re-attempts one. */
export const INTERNAL_EVENT_DELIVERY_SOURCE = 'internal_event'

export const InternalEventDeliveryOutcomeSchema = z.enum(['started', 'pended', 'folded', 'skipped'])
export type InternalEventDeliveryOutcome = z.infer<typeof InternalEventDeliveryOutcomeSchema>

/**
 * `agent_trigger_deliveries.payload` of a fire: metadata only — the event,
 * the subject, the entry's summary and what the fire did. The payload itself
 * is never stored here: `GET /api/v1/workflows/triggers/:id/history` is read by whoever
 * may read the trigger.
 */
export const InternalEventDeliveryPayloadSchema = z.object({
  event: InternalEventStoredNameSchema,
  subjectKey: z.string().max(200).nullable(),
  summary: z.record(z.unknown()),
  outcome: InternalEventDeliveryOutcomeSchema,
  skipReason: z.string().optional(),
  threadId: z.string().uuid().optional(),
}).strict().superRefine((payload, context) => {
  if ((payload.outcome === 'skipped') !== (payload.skipReason !== undefined)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['skipReason'],
      message: 'A skipped delivery says why, and only a skipped one does.',
    })
  }
})
export type InternalEventDeliveryPayload = z.infer<typeof InternalEventDeliveryPayloadSchema>

const KickoffEventSchema = z.object({
  deliveryId: z.string().uuid(),
  at: z.string().datetime(),
  payload: z.record(z.unknown()),
}).strict()
export type InternalEventKickoffEvent = z.infer<typeof KickoffEventSchema>

/** `Message.metadata` of a kickoff: every fire folded into it, in order. */
export const InternalEventKickoffMetadataSchema = z.object({
  internalEventKickoff: z.object({
    triggerId: z.string().uuid(),
    event: InternalEventStoredNameSchema,
    subjectKey: z.string().nullable(),
    events: z.array(KickoffEventSchema).min(1),
  }).strict(),
})
export type InternalEventKickoffMetadata = z.infer<typeof InternalEventKickoffMetadataSchema>

/** The kickoff metadata a message carries, or null for any other message. */
export const internalEventKickoffOf = (
  metadata: unknown,
): InternalEventKickoffMetadata['internalEventKickoff'] | null => {
  const parsed = InternalEventKickoffMetadataSchema.safeParse(metadata)
  return parsed.success ? parsed.data.internalEventKickoff : null
}

/** A payload's size as the kickoff would carry it. */
export const internalEventPayloadBytes = (payload: unknown): number =>
  new TextEncoder().encode(JSON.stringify(payload) ?? '').byteLength

/** Whether a payload fits inline; above the limit a source passes a reference instead. */
export const internalEventPayloadFits = (payload: unknown): boolean =>
  internalEventPayloadBytes(payload) <= INTERNAL_EVENT_PAYLOAD_MAX_BYTES
