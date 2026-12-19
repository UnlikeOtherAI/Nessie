import { createHash } from 'node:crypto'

/** Canonical argument fingerprint shared by frozen approvals and their consumers. */
export const stableJsonStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }

  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJsonStringify(entry)).join(',')}]`
  }

  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left.localeCompare(right),
  )
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableJsonStringify(entry)}`)
    .join(',')}}`
}

export const hashJsonValue = (value: unknown): string =>
  createHash('sha256').update(stableJsonStringify(value)).digest('hex')

/**
 * A UUID derived from a value: the same value always names the same row, so a
 * retry or a racing writer collides on the key instead of writing twice.
 * Shaped as a name-based (version 5) UUID so every `uuid` column accepts it.
 */
export const derivedUuid = (value: unknown): string => {
  const hash = hashJsonValue(value)
  return [hash.slice(0, 8), hash.slice(8, 12), '5' + hash.slice(13, 16), '8' + hash.slice(17, 20), hash.slice(20, 32)]
    .join('-')
}
