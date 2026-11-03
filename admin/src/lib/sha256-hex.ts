import { Sha256 } from '@aws-crypto/sha256-js'

/**
 * A synchronous SHA-256 of `text`, as lowercase hex. Synchronous because its
 * callers decide before the first render (startup session, read-cache scope)
 * or inside one (image addresses), where Web Crypto's promise cannot wait.
 */
export const sha256Hex = (text: string): string => {
  const digest = new Sha256()
  digest.update(text)
  return Array.from(digest.digestSync(), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
