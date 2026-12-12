import { createHash } from 'node:crypto'

/**
 * Remember's canonical JSON and request hash, byte for byte
 * (`@remember-ninja/learning` → `hashes.ts`): keys sorted at every depth, then
 * SHA-256 of the UTF-8 text. Both services hash the same body and compare, so
 * a second spelling of this function would refuse every request.
 */
const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, child]) => [key, ordered(child)]),
    )
  }
  return value
}

export const rememberCanonicalJson = (value: unknown): string => JSON.stringify(ordered(value))

export const rememberContentHash = (value: string): string =>
  createHash('sha256').update(value).digest('hex')

export const rememberRequestHash = (value: unknown): string =>
  rememberContentHash(rememberCanonicalJson(value))
