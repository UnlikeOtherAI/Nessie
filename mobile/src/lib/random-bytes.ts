import { uuid } from 'expo-modules-core'

/** The system's generator, the only secure one this app can call without a new package. */
export const randomBytes = (count: number): Uint8Array => {
  const bytes = new Uint8Array(count)
  let filled = 0
  while (filled < count) {
    const hex = uuid.v4().replaceAll('-', '')
    for (let index = 0; index < 16 && filled < count; index++) {
      // These two bytes hold the version and the variant, which are not random.
      if (index === 6 || index === 8) continue
      bytes[filled++] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
    }
  }
  return bytes
}
