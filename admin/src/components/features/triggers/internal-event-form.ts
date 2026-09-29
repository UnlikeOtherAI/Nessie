import {
  internalEventByName,
  internalEventConfigArm,
  internalEvents,
  type InternalEventDefinition,
  type InternalEventName,
  type InternalEventTargetChannel,
} from '@nessie/schemas'

import { groupTriggerRefusals, refusalFieldIn, type TriggerFieldErrors } from './trigger-refusals'

/**
 * An `event` trigger's catalogue half of the Triggers editor as form state,
 * and the typed config it posts (docs/standards/internal-events.md → "The
 * admin"). The chosen event's own form (`internal-event-forms/`) writes the
 * values; this posts exactly `{ event, ...values }` — the arm the server
 * parses — and places each field-level refusal on the field its path names.
 * `open` is "Another event (advanced)": today's names and filter.
 */

export type InternalEventFormState = {
  event: InternalEventName | 'open'
  values: Record<string, unknown>
}

/** A new event trigger starts on the catalogue's first event, or on the open form when it has none. */
export const getDefaultInternalEventState = (): InternalEventFormState => ({
  event: internalEvents()[0]?.name ?? 'open',
  values: {},
})

/** The stored config read back: its event and its settings, the server's own keys already redacted. */
export const internalEventStateFromConfig = (config: Record<string, unknown>): InternalEventFormState => {
  const { event, ...values } = config
  return typeof event === 'string' ? { event, values } : { event: 'open', values: {} }
}

/** The config the create and update routes accept: exactly the arm, `event` first. */
export const buildInternalEventConfig = (
  state: InternalEventFormState & { event: InternalEventName },
): Record<string, unknown> => ({ event: state.event, ...state.values })

/** The catalogue entry the form names, or null for the open form or an event the catalogue no longer holds. */
export const chosenInternalEvent = (state: InternalEventFormState | undefined): InternalEventDefinition | null =>
  state && state.event !== 'open' ? internalEventByName(state.event) : null

/** Where the chosen event's threads open: a public project channel the person picks, or a channel of its own. */
export const internalEventChannelRule = (
  state: InternalEventFormState | undefined,
): InternalEventTargetChannel | null => chosenInternalEvent(state)?.targetChannel ?? null

/** The fields a refusal can land on: the arm's own keys, the event, and the channel. */
const fieldRoots = (event: InternalEventName): string[] => {
  const entry = internalEventByName(event)
  return entry
    ? ['event', 'targetChannelId', ...Object.keys(internalEventConfigArm(entry).shape).filter((key) => key !== 'event')]
    : ['event', 'targetChannelId']
}

export type InternalEventFieldErrors = TriggerFieldErrors

/** `instructions.general` → `instructions`; a path no field names is kept for the banner. */
export const groupInternalEventRefusals = (
  details: unknown,
  event: InternalEventName,
): { fields: InternalEventFieldErrors; rest: string[] } => {
  const roots = fieldRoots(event)
  return groupTriggerRefusals(details, (path) => refusalFieldIn(roots, path))
}
