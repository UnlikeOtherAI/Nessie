import { z } from 'zod'
import { SmsCountryCode, smsSid } from './sms-provider-request.js'

export const SmsOperatorEvidence = z.object({
  version: z.literal(1), accountSid: smsSid('AC'), region: z.enum(['us1', 'ie1']),
  source: z.literal('twilio-console-and-country-guidelines'),
  observedAt: z.string().datetime(),
  // Accepted from older deployments; a calendar deadline must not disable a standing number.
  expiresAt: z.string().datetime().optional(),
  routes: z.array(z.object({ senderCountry: SmsCountryCode,
    senderRegistration: z.discriminatedUnion('state', [
      z.object({ state: z.literal('not-required') }).strict(),
      z.object({ state: z.literal('verified'), numberSids: z.array(smsSid('PN')).min(1) }).strict(),
    ]).optional(),
    destinationCountries: z.array(SmsCountryCode).min(1).max(250).refine((values) =>
      new Set(values).size === values.length),
  }).strict()).min(1).max(250).refine((routes) => new Set(routes.map((route) =>
    route.senderCountry)).size === routes.length),
}).strict()

