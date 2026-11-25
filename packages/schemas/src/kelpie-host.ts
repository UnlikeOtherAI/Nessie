import { z } from 'zod'

const httpsOrigin = z.string().url().max(2048).refine(value => {
  const url = new URL(value)
  return url.protocol === 'https:' && url.origin === value
})
const resource = z.string().url().max(2048).refine(value => {
  const url = new URL(value)
  return url.protocol === 'https:' && url.pathname === '/api/kelpie/connect'
    && !url.search && !url.hash && !url.username && !url.password
})
/** Ephemeral native custody only. Never persist this DTO or include it in diagnostics. */
export const KelpieHostSessionSchema = z.object({
  issuer: httpsOrigin, subject: z.string().min(1).max(256), session: z.string().regex(/^[a-f0-9]{64}$/),
  accessToken: z.string().min(1).max(16_384), expiresAt: z.number().int().positive(), resource,
}).strict()
export type KelpieHostSession = z.infer<typeof KelpieHostSessionSchema>

/** Selects local files only. No bearer or remote permission is asserted by this reference. */
export const NativeKelpieLocalProfileSchema = z.object({
  subject: z.string().min(1).max(256), session: z.string().regex(/^[a-f0-9]{64}$/),
  accountLabel: z.string().min(1).max(256).optional(),
}).strict()
export type NativeKelpieLocalProfile = z.infer<typeof NativeKelpieLocalProfileSchema>

export const NativeKelpieCapabilitySchema = z.object({
  protocolVersion: z.literal(1), nonce: z.string().uuid(),
}).strict()

const envelope = z.object({
  type: z.literal('nessie:kelpie'), protocolVersion: z.literal(1),
  nonce: z.string().uuid(), requestId: z.string().uuid(),
})
export const NativeKelpieMessageSchema = z.discriminatedUnion('action', [
  envelope.extend({ action: z.literal('openLocal'), profile: NativeKelpieLocalProfileSchema }).strict(),
  envelope.extend({ action: z.literal('prepareLocal'), profile: NativeKelpieLocalProfileSchema }).strict(),
  envelope.extend({ action: z.literal('authorize'), grant: KelpieHostSessionSchema }).strict(),
  envelope.extend({ action: z.literal('open'), grant: KelpieHostSessionSchema }).strict(),
  envelope.extend({ action: z.literal('session'), grant: KelpieHostSessionSchema }).strict(),
  envelope.extend({ action: z.literal('deauthorize') }).strict(),
  envelope.extend({ action: z.literal('retire') }).strict(),
  envelope.extend({ action: z.literal('reject'), status: z.number().int().min(400).max(599) }).strict(),
])
export type NativeKelpieMessage = z.infer<typeof NativeKelpieMessageSchema>
export const NativeKelpieHostRequestSchema = z.object({
  protocolVersion: z.literal(1), nonce: z.string().uuid(), requestId: z.string().uuid(),
  session: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.enum(['session', 'signIn', 'signOut']),
}).strict().or(z.object({
  protocolVersion: z.literal(1), nonce: z.string().uuid(), requestId: z.string().uuid(),
  session: z.string().regex(/^[a-f0-9]{64}$/), action: z.literal('connection'),
  installationId: z.string().uuid(),
}).strict())
export const KelpiePresentationSchema = z.object({
  id: z.string().uuid(), clientId: z.string().uuid(), threadId: z.string().uuid(),
  expiresAt: z.string().datetime(),
}).strict()
export const KelpiePresentationResultSchema = z.discriminatedUnion('status', [
  z.object({ clientId: z.string().uuid(), status: z.literal('ready'), installationId: z.string().uuid() }).strict(),
  z.object({ clientId: z.string().uuid(), status: z.literal('failed') }).strict(),
])

export type NativeKelpieHostRequest = z.infer<typeof NativeKelpieHostRequestSchema>
