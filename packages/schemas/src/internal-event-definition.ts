import { z } from 'zod'

import type { ToolCategoryId } from './tool-categories.js'

/**
 * What one internal event declares (docs/standards/internal-events.md →
 * "The catalogue"). An entry is data: the engine reads it to validate a fire,
 * resolve a trigger, confine a run and render a kickoff, and the admin reads
 * it to offer the event by name. The two code hooks an event may need — who
 * may install a trigger on it, what is rechecked when it fires — are looked up
 * by name in `@nessie/team-admin` and the worker, never carried here.
 *
 * Kept apart from `internal-events.ts` so an entry module can import
 * `defineInternalEvent` while the catalogue imports the entry.
 */

/** `<area>.<noun_verb>`: the wire name, and the CHECK on `agent_triggers.event_name`. */
export const INTERNAL_EVENT_NAME_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]+)+$/

/**
 * The closed scope vocabulary, and the CHECK on `agent_triggers.scope_kind`.
 * A new kind is a new migration and a new resolver
 * (`INTERNAL_EVENT_SCOPE_RESOLVERS`).
 */
export const InternalEventScopeKindSchema = z.enum(['organization', 'comms_endpoint', 'board_source'])
export type InternalEventScopeKind = z.infer<typeof InternalEventScopeKindSchema>

export const InternalEventTrustSchema = z.enum(['trusted', 'untrusted'])
export type InternalEventTrust = z.infer<typeof InternalEventTrustSchema>

export const InternalEventThreadsSchema = z.enum(['fixed', 'per_subject'])
export type InternalEventThreads = z.infer<typeof InternalEventThreadsSchema>

export const InternalEventTargetChannelSchema = z.enum(['public_project_channel', 'event_owned'])
export type InternalEventTargetChannel = z.infer<typeof InternalEventTargetChannelSchema>

/** A payload the kickoff carries inline; above it the source passes a reference the agent reads. */
export const INTERNAL_EVENT_PAYLOAD_MAX_BYTES = 16_384

/**
 * The skip reason every entry has without declaring it: a fire for a subject
 * already woken as often as its event allows (`subjectWakeLimits`). An entry
 * may not declare it among its own.
 */
export const INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON = 'wake_limit'

/**
 * The delivery outcomes a wake limit counts: the ones that cost a run. A fold
 * into a kickoff still waiting costs none, and a skip or a duplicate wakes
 * nothing. The partial index the count reads names exactly these.
 */
export const INTERNAL_EVENT_COUNTED_WAKE_OUTCOMES = ['started', 'pended'] as const

/** How often one subject may wake its agent, per trigger, in any hour and any 24 hours. */
export type InternalEventSubjectWakeLimits = { readonly perHour: number; readonly perDay: number }

export type InternalEventToolCategories = Readonly<Partial<Record<ToolCategoryId, 'all' | 'safe_only'>>>

export type InternalEventDefinition<
  Config extends z.ZodRawShape = z.ZodRawShape,
  Payload extends z.ZodTypeAny = z.ZodTypeAny,
  Summary extends z.ZodTypeAny = z.ZodTypeAny,
  Result extends z.ZodTypeAny | null = z.ZodTypeAny | null,
> = {
  readonly name: string
  /** `triggers.json` → `internalEvents.<name>.label`: the admin picker's words. */
  readonly labelKey: string
  readonly descriptionKey: string
  /**
   * What the event is, in English, for the agent tools' prose and the Agent
   * Designer's catalogue, which are generated from the schemas package and
   * cannot read the admin's catalogues. The admin reads `descriptionKey`.
   */
  readonly description: string
  /** The run's `actionContext.purpose`; one per entry, and it drains alone. */
  readonly purpose: string
  /** What the agent is told: validated at fire, rendered into the kickoff, never stored on the delivery. */
  readonly payloadSchema: Payload
  /** Metadata only: stored on the delivery, read by whoever may read the trigger. */
  readonly summarySchema: Summary
  /** Summary string fields allowed past 200 characters, each with why. */
  readonly summaryTextFields?: Readonly<Record<string, string>>
  /**
   * The config field naming the scoped object, and the kind a fire is matched
   * by; null means organisation-wide (stored as `organization` and the
   * organisation's id, so every fire is the same indexed read).
   */
  readonly scope: { readonly kind: Exclude<InternalEventScopeKind, 'organization'>; readonly configKey: string } | null
  readonly threads: InternalEventThreads
  /**
   * At most this many wakes per subject, per trigger, in any hour and any 24
   * hours; a fire past either is skipped as `wake_limit`, and a fold into a
   * kickoff still waiting is never limited. `per_subject` events only, and
   * untrusted ones only, where it is required: a stranger who writes again and
   * again otherwise keeps the agent running for as long as they write. A
   * trusted event's wakes are the agent's own work and are never limited.
   */
  readonly subjectWakeLimits?: InternalEventSubjectWakeLimits
  /** What the subject is called on the trigger page: "conversation", "post", "request". */
  readonly subjectNoun: string
  readonly trust: InternalEventTrust
  /** The categories an untrusted wake may hold, each `all` or `safe_only`; required when untrusted. */
  readonly toolCategories: InternalEventToolCategories | null
  /**
   * Builtins a wake never holds even when a category above admits them, by
   * id: a read that records no source (`document_read` reads the platform's
   * own documentation) could reach a stranger unseen.
   */
  readonly excludedTools?: string[]
  /** Optional narrower set inside the admitted categories. */
  readonly allowedTools?: string[]
  readonly targetChannel: InternalEventTargetChannel
  /** The typed config arm's fields; `event` is added by the union. Every field described. */
  readonly config: Config
  /** A result schema, or null; when set the run is offered `event_result_submit`. */
  readonly result: Result
  /** At most one enabled, active trigger per scope (the partial unique index). */
  readonly oneLivePerScope: boolean
  /** The event's own skip reasons and the sentence each reads as on the Triggers page. */
  readonly skipReasons: Readonly<Record<string, string>>
}

/** An entry as a feature author writes it: the literal types are kept for the typed fire. */
export const defineInternalEvent = <
  Config extends z.ZodRawShape,
  Payload extends z.ZodTypeAny,
  Summary extends z.ZodTypeAny,
  Result extends z.ZodTypeAny | null,
>(definition: InternalEventDefinition<Config, Payload, Summary, Result>) => definition
