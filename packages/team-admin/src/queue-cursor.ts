import { createHash } from 'node:crypto'

/** Bind the position to the caller and request criteria, independent of URL parameter order. */
export const queueCursorBinding = (scope: readonly string[], query: object): string => {
  const filters = Object.entries(query).filter(([key, value]) => key !== 'cursor' && value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return createHash('sha256').update(JSON.stringify([scope, filters])).digest('base64url')
}
