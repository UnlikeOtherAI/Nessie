import type { ComponentType } from 'react'
import { internalEventFixtureHooks, type InternalEventName } from '@nessie/schemas'

import type { InternalEventFieldErrors } from '../internal-event-form'

/**
 * One small form per catalogue event (docs/standards/internal-events.md →
 * "The admin"): the event's own settings — the channel it listens to, its
 * mode, its instructions — written into `values`, which the editor posts as
 * `{ event, ...values }`. A field's server refusal arrives in `errors` under
 * the config key its path names.
 */
export type InternalEventFormProps = {
  /** The agent the trigger wakes, for a form that offers what that agent may be given. */
  agentId: string
  errors: InternalEventFieldErrors
  onChange: (values: Record<string, unknown>) => void
  values: Record<string, unknown>
}

export type InternalEventFormComponent = ComponentType<InternalEventFormProps>

/**
 * The shipped events' forms, by name. Empty until the first consumers bind to
 * the catalogue: the Clients binding adds its form here, and the comment
 * agent its own.
 */
export const INTERNAL_EVENT_FORMS: Readonly<Partial<Record<InternalEventName, InternalEventFormComponent>>> = {}

/** The event's form, or null: a preview fixture brings its own (`registerInternalEventFixture`). */
export const internalEventFormFor = (event: InternalEventName): InternalEventFormComponent | null =>
  INTERNAL_EVENT_FORMS[event]
  ?? (internalEventFixtureHooks(event).form as InternalEventFormComponent | undefined)
  ?? null
