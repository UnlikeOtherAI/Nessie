import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'

const PREFIX = 'nessie-site-session-v1'
const Scope = z.object({
  installationId: z.string().uuid(), hostOrigin: z.string().url(),
  subject: z.string().min(1), organizationId: z.string().min(1), teamId: z.string().min(1),
  configUrl: z.string().url(),
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/), expiresAt: z.number().int(),
}).strict()
export type SiteAgentSessionTarget = { installationId: string; hostOrigin: string }
const key = (secret: string) => createHash('sha256').update(`${PREFIX}:${secret}`).digest()

/** The enclosed UOA grant supplies replay protection; it never appears in plaintext in the host document. */
export const issueSiteAgentSessionHandoff = (
  input: Omit<z.infer<typeof Scope>, 'expiresAt'>, secret: string, now = Date.now(),
): string => {
  const value = Scope.parse({ ...input, expiresAt: now + 60_000 })
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv)
  cipher.setAAD(Buffer.from(PREFIX))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
  return [PREFIX, iv.toString('base64url'), encrypted.toString('base64url'),
    cipher.getAuthTag().toString('base64url')].join('.')
}

export const readSiteAgentSessionHandoff = (
  token: string, target: SiteAgentSessionTarget, secret: string, now = Date.now(),
): z.infer<typeof Scope> | null => {
  try {
    if (token.length > 4096) return null
    const [prefix, iv, encrypted, tag, extra] = token.split('.')
    if (prefix !== PREFIX || !iv || !encrypted || !tag || extra !== undefined) return null
    const ivBuf = Buffer.from(iv, 'base64url')
    const tagBuf = Buffer.from(tag, 'base64url')
    if (ivBuf.length !== 12 || tagBuf.length !== 16) return null
    const decipher = createDecipheriv('aes-256-gcm', key(secret), ivBuf, { authTagLength: 16 })
    decipher.setAAD(Buffer.from(PREFIX))
    decipher.setAuthTag(tagBuf)
    const bytes = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()])
    const value = Scope.parse(JSON.parse(bytes.toString()))
    return value.installationId === target.installationId && value.hostOrigin === target.hostOrigin
      && value.expiresAt > now && value.expiresAt <= now + 60_000 ? value : null
  } catch { return null }
}
