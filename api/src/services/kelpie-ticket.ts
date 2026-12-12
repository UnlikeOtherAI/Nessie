import { z } from 'zod'
import { loadUoaDelegatedIdentitySettings, requestUoaOrganization, type UoaOrgRequestDeps } from '@nessie/runtime'
import { KelpieError } from '@nessie/runtime/kelpie'
import type { KelpieOwner } from '@nessie/schemas'

export type KelpieTicketIdentity = KelpieOwner & { source: 'embedded' | 'native'; expiresAt: number; ticketId: string }
const TicketSchema = z.object({ active: z.literal(true), iss: z.string().url(), sub: z.string().min(1).max(200),
  aud: z.string().url(), client_id: z.string().min(1), app_id: z.string().min(1),
  exp: z.number().int().positive(), jti: z.string().min(1).max(200) })
const ValidTicketSchema = z.discriminatedUnion('source', [
  TicketSchema.extend({ source: z.literal('native'), app_id: z.literal('com.unlikeotherai.kelpie') }),
  TicketSchema.extend({ source: z.literal('embedded') }),
])
/** UOA verifies signature, audience, scopes and live account epoch before any claim is trusted. */
export const validateKelpieTicket = async (
  ticket: string, deps: UoaOrgRequestDeps = {}, env: NodeJS.ProcessEnv = process.env,
): Promise<KelpieTicketIdentity> => {
  const settings = loadUoaDelegatedIdentitySettings(env)
  const resource = env.KELPIE_CONNECT_RESOURCE?.trim()
  if (!settings || !resource) throw new KelpieError('KELPIE_DISABLED', 503, 'Kelpie connectivity is not configured.')
  const url = new URL(resource)
  if (url.protocol !== 'https:' || url.pathname !== '/api/kelpie/connect' || url.search || url.hash
    || url.username || url.password || url.hostname !== settings.sourceDomain) {
    throw new KelpieError('KELPIE_DISABLED', 503, 'Kelpie connectivity is not configured.')
  }
  if (!ticket || ticket.length > 16_384) throw new KelpieError('KELPIE_AUTH_INVALID', 401, 'Kelpie authentication failed.')
  let value: unknown
  try {
    value = await requestUoaOrganization(settings, '/embedded/kelpie/connect/validate',
      { method: 'POST', body: { ticket }, includeConfigUrl: false }, deps)
  } catch {
    // Includes upstream downtime: stale authority never keeps a socket admitted.
    throw new KelpieError('KELPIE_AUTH_INVALID', 401, 'Kelpie authentication failed.')
  }
  const parsed = ValidTicketSchema.safeParse(value)
  const now = Math.floor(Date.now() / 1000)
  if (!parsed.success || parsed.data.iss !== settings.authBaseUrl || parsed.data.aud !== resource
    || parsed.data.source === 'embedded' && parsed.data.app_id !== `embedded:${settings.sourceDomain}`
    || parsed.data.exp <= now || parsed.data.exp > now + 125) {
    throw new KelpieError('KELPIE_AUTH_INVALID', 401, 'Kelpie authentication failed.')
  }
  return { issuer: parsed.data.iss, subject: parsed.data.sub, source: parsed.data.source,
    expiresAt: parsed.data.exp * 1000, ticketId: parsed.data.jti }
}
