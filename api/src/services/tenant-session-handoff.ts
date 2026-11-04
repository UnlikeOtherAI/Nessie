import { z } from 'zod'
import { BrowserSessionBindingSchema, readBrowserSessionProof, signBrowserSessionProof } from './browser-session-proof.js'
export { matchesLiveBrowserSession as matchesLiveTenantHandoff } from './browser-session-proof.js'

const PREFIX = 'nessie-tenant-handoff-v1'
const FRAGMENT_KEY = 'nessie-handoff'
export const TENANT_HANDOFF_TTL_SECONDS = 60
/** The UOA team a target address was verified for; absent for an organisation's portal. */
export const HandoffTeamSchema = z.object({
  externalOrgId: z.string().min(1).max(512),
  externalTeamId: z.string().min(1).max(512),
}).strict()
export type HandoffTeam = z.infer<typeof HandoffTeamSchema>
const ProofSchema = BrowserSessionBindingSchema.extend({
  expiresAt: z.number().int().positive(),
  targetOrigin: z.string().url(),
  team: HandoffTeamSchema.optional(),
  /** Verified organisation-path prefix; null means a team-specific hostname. */
  teamPath: z.string().max(256).regex(/^(?:\/[^/?#]+)?$/).nullable().optional(),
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

/**
 * The address a browser opens to carry its sign-in across. Fragments never
 * reach the static server or a Referer; an original hash rides as `fragment=`.
 * The admin's `tenantHandoffUrl` builds the same shape and reads it back.
 */
export const tenantHandoffUrl = (href: string, proof: string): string => {
  const target = new URL(href)
  const fragment = new URLSearchParams({ [FRAGMENT_KEY]: proof })
  if (target.hash) fragment.set('fragment', target.hash.slice(1))
  target.hash = fragment.toString()
  return target.href
}
