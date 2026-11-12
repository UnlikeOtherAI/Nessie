import { decryptWithKeyRing, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { z } from 'zod'

const PREFIX = 'nessie-login-v1.'
const PURPOSE = 'auth.debug-login'
const rawCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const payload = z.object({ code: rawCode, configUrl: z.string().url() }).strict()
const encryptedParts = z.object({ ciphertext: z.string(), iv: z.string(), authTag: z.string() }).strict()

/** UOA retains one-use, expiry and source-revocation authority over the enclosed grant. */
export const sealDebugLoginCode = (input: z.infer<typeof payload>, secret: string): string => {
  const sealed = encryptWithKeyRing(toEncryptionKeyRing(secret), PURPOSE, JSON.stringify(payload.parse(input)))
  const token = PREFIX + Buffer.from(JSON.stringify(sealed)).toString('base64url')
  if (token.length > 4096) throw new Error('Login code exceeds its transport limit')
  return token
}

/** Only a server-authenticated envelope may select a stored configuration. */
export const openDebugLoginCode = (
  token: string, secret: string,
): { code: string; configUrl?: string } | null => {
  if (rawCode.safeParse(token).success) return { code: token }
  if (token.length > 4096 || !token.startsWith(PREFIX)) return null
  try {
    const sealed = encryptedParts.parse(JSON.parse(Buffer.from(token.slice(PREFIX.length), 'base64url').toString()))
    const opened = decryptWithKeyRing(toEncryptionKeyRing(secret), PURPOSE, sealed)
    if (opened.keyVersion === null) return null // Legacy ciphertext has no authenticated purpose.
    return payload.parse(JSON.parse(opened.plaintext))
  } catch { return null }
}
