import type { CrmField } from '@nessie/schemas'

/**
 * When a field of an existing record is written (docs/standards/design-system.md
 * → "Settings save as they change"). A pick is the change, so a select, a
 * yes/no or a linked record saves the moment it is chosen. Everything typed —
 * and the controls made of several inputs (a name, an address, an amount,
 * opening hours, a list of values) — saves once the person rests, leaves the
 * field or presses Enter, so a half-typed value is never sent.
 */
export const savesWhenPicked = (field: Pick<CrmField, 'type'>): boolean =>
  field.type === 'select' || field.type === 'boolean' || field.type === 'reference'

/** A long text keeps what was typed when its save is refused, so Retry can send it again. */
export const keptOnRefusal = (field: Pick<CrmField, 'type'>): boolean => field.type === 'textarea'

/** Whether two field values are the same value, however they were built. */
export const sameValue = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left ?? null) === JSON.stringify(right ?? null)

/** The values without the given keys; the same object when none of them is there. */
export const withoutKeys = (values: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> =>
  keys.some((key) => Object.hasOwn(values, key))
    ? Object.fromEntries(Object.entries(values).filter(([key]) => !keys.includes(key)))
    : values
