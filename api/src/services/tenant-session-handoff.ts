import { z } from 'zod'
import { BrowserSessionBindingSchema, readBrowserSessionProof, signBrowserSessionProof } from './browser-session-proof.js'
export { matchesLiveBrowserSession as matchesLiveTenantHandoff } from './browser-session-proof.js'

const PREFIX = 'nessie-tenant-handoff-v1'
export const TENANT_HANDOFF_TTL_SECONDS = 60
const ProofSchema = BrowserSessionBindingSchema.extend({
  expiresAt: z.number().int().positive(),
  targetOrigin: z.string().url(),
}).strict()
export type TenantSessionHandoff = z.infer<typeof ProofSchema>

/** A purpose-separated proof, never an access or refresh credential. */
export const issueTenantSessionHandoff = (
  input: Omit<TenantSessionHandoff, 'expiresAt'>,
  secret: string,
  now = Date.now(),
): string => {
  const proof = ProofSchema.parse({ ...input, expiresAt: Math.floor(now / 1000) + TENANT_HANDOFF_TTL_SECONDS })
  return signBrowserSessionProof(proof, PREFIX, secret)
}

export const verifyTenantSessionHandoff = (
  value: string,
  secret: string,
  targetOrigin: string,
  now = Date.now(),
): TenantSessionHandoff | null => {
  if (value.length > 2048) return null
  try {
    const parsed = ProofSchema.safeParse(readBrowserSessionProof(value, PREFIX, secret))
    if (!parsed.success || parsed.data.targetOrigin !== targetOrigin) return null
    if (parsed.data.expiresAt <= Math.floor(now / 1000)) return null
    return parsed.data
  } catch {
    return null
  }
}
