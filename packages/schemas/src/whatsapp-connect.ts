import { z } from 'zod'

export const WhatsAppConnectInputSchema = z.object({
  idempotencyKey: z.string().uuid(), phoneNumber: z.string().regex(/^\+[1-9]\d{6,14}$/),
  displayName: z.string().trim().min(1).max(256),
  locale: z.enum(['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']).default('en-GB'),
}).strict()
export type WhatsAppConnectInput = z.infer<typeof WhatsAppConnectInputSchema>

export const WhatsAppConnectViewSchema = z.object({
  id: z.string().uuid(), phoneNumber: z.string(), displayName: z.string(),
  state: z.enum(['signup', 'authorized', 'registering', 'pending', 'connected', 'uncertain',
    'failed', 'cancelled', 'expired']),
  providerStatus: z.string().nullable(),
  failureCode: z.enum(['provider_refused', 'registration_unconfirmed', 'authority_required',
    'number_connected_elsewhere', 'business_connected_elsewhere', 'provider_unavailable']).nullable(),
  endpointId: z.string().uuid().nullable(), expiresAt: z.string().datetime(),
}).strict()
export type WhatsAppConnectView = z.infer<typeof WhatsAppConnectViewSchema>
export const WhatsAppConnectStartSchema = z.object({
  session: WhatsAppConnectViewSchema, launchUrl: z.string().url().nullable(),
}).strict()
export const WhatsAppConnectListSchema = z.object({ sessions: z.array(WhatsAppConnectViewSchema),
  nextCursor: z.string().uuid().nullable() }).strict()
export const WhatsAppConnectStatusSchema = z.object({ configured: z.boolean(), canManage: z.boolean() }).strict()
export const WhatsAppSignupResultSchema = z.object({
  wabaId: z.string().regex(/^[1-9]\d{4,29}$/), phoneNumberId: z.string().regex(/^[1-9]\d{4,29}$/),
  code: z.string().min(1).max(4096),
}).strict()

/** Exact Facebook origins only. A suffix check would also trust attackerfacebook.com. */
export const parseWhatsAppSignupEvent = (origin: string, payload: unknown):
  | { kind: 'finished'; wabaId: string; phoneNumberId: string }
  | { kind: 'cancelled' | 'failed' } | null => {
  if (!['https://www.facebook.com', 'https://web.facebook.com', 'https://business.facebook.com'].includes(origin)) return null
  let value = payload
  if (typeof payload === 'string') {
    if (payload.length > 16_384) return null
    try { value = JSON.parse(payload) } catch { return null }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const envelope = value as Record<string, unknown>
  if (envelope.type !== 'WA_EMBEDDED_SIGNUP') return null
  if (envelope.event === 'CANCEL' || envelope.event === 'ERROR') {
    return { kind: envelope.event === 'CANCEL' ? 'cancelled' : 'failed' }
  }
  if (envelope.event !== 'FINISH' || !envelope.data || typeof envelope.data !== 'object') return null
  const data = envelope.data as Record<string, unknown>
  if (typeof data.waba_id !== 'string' || typeof data.phone_number_id !== 'string'
    || !/^[1-9]\d{4,29}$/.test(data.waba_id) || !/^[1-9]\d{4,29}$/.test(data.phone_number_id)) return null
  return { kind: 'finished', wabaId: data.waba_id, phoneNumberId: data.phone_number_id }
}
