import type { ZodType } from 'zod'

/**
 * Safely parse a JSON Server-Sent Event payload, optionally validating with Zod.
 * Returns `null` when the payload is malformed or does not match `schema`.
 */
export const parseSseEventData = <T = unknown>(
  event: Event,
  schema?: ZodType<T>,
): T | null => {
  const raw = (event as MessageEvent<unknown>).data
  if (typeof raw !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!schema) return parsed as T
    const result = schema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}
