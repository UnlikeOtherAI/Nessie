/** Narrow readers for Graph's JSON, which every graph module shares. */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const readString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

export const readNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

export const readArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
}

/**
 * Teams message bodies arrive as HTML. This is markup conversion, not
 * interpretation: block ends become line breaks, tags are dropped and the
 * common entities decoded, so an agent reads what the person wrote.
 */
export const htmlToText = (html: string): string =>
  html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
      if (!entity.startsWith('#')) return ENTITIES[entity.toLowerCase()] ?? match
      const hex = entity[1] === 'x' || entity[1] === 'X'
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** A person's display name from Graph's `identitySet` (`from`, `createdBy`). */
export const identityName = (value: unknown): string | null => {
  if (!isRecord(value)) return null
  for (const key of ['user', 'application', 'device']) {
    const identity = value[key]
    if (isRecord(identity)) {
      const name = readString(identity.displayName)
      if (name) return name
    }
  }
  return null
}
