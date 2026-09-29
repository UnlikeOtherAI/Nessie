/** Structural readers for Meta's JSON: every field is checked, nothing is assumed. */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const stringOf = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null

export const integerOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null

export const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** An ISO instant from Meta's milliseconds or its `2026-09-28T10:00:00+0000`, else null. */
export const instantOf = (value: unknown): string | null => {
  const date = typeof value === 'number' && Number.isFinite(value)
    ? new Date(value)
    : typeof value === 'string'
      ? new Date(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
      : null
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : null
}
