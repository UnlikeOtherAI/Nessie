import { z } from 'zod'

/** Usernames route by an opaque business-scoped ID, never by digits extracted from it. */
export const WhatsAppUserId = z.string().regex(/^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$(?![\s\S])/)
export const WhatsAppPhoneAddress = z.string().regex(/^whatsapp:\+[1-9]\d{6,14}$(?![\s\S])/)
export const WhatsAppAddress = z.union([
  WhatsAppPhoneAddress,
  z.string().refine(value => value.startsWith('whatsapp:')
    && WhatsAppUserId.safeParse(value.slice('whatsapp:'.length)).success),
])

/** Meta sends numeric wa_id values; Twilio sends E.164 or business-scoped identifiers. */
export const whatsappContactKey = (value: string, accountScope: string): {
  providerScope: string; senderKey: string
} | null => {
  if (/^\+?[1-9]\d{6,14}$(?![\s\S])/.test(value)) {
    return { providerScope: '', senderKey: value.startsWith('+') ? value : `+${value}` }
  }
  if (accountScope && WhatsAppUserId.safeParse(value).success) {
    // Until portfolio custody is attested, a channel account is the safe identity boundary.
    return { providerScope: accountScope, senderKey: value }
  }
  return null
}
