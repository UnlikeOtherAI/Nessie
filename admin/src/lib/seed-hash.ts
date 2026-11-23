/**
 * A stable number for a short string: 32-bit FNV-1a, small, the same in every
 * engine and well spread for short strings. What a generated picture or a
 * colour is chosen by, so the same seed always draws the same thing.
 */
export const seedHash = (value: string): number => {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}
