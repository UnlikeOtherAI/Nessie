import { z } from 'zod'
import type { safeFetch } from '@nessie/runtime'
import { smsSid } from './sms-provider-request.js'
import { twilioProviderRequest, TwilioProviderError } from './twilio-provider-request.js'
import type { WhatsAppProviderCredential } from './whatsapp-provider.js'

export const WhatsAppTemplateExpectation = z.object({
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']),
  body: z.string().min(1).max(3200),
}).strict()

/** Only a verified inbound occurrence can open the window; a future timestamp cannot extend it. */
export const assertWhatsAppTextWindow = (lastInboundAt: Date, now = new Date()): void => {
  const age = now.getTime() - lastInboundAt.getTime()
  if (!Number.isFinite(age) || age < 0 || age >= 24 * 60 * 60 * 1000) {
    throw new TwilioProviderError('WHATSAPP_WINDOW_CLOSED')
  }
}

/** Fresh owning-account evidence, never an AWS approval or the application's cached status. */
export const assertWhatsAppTemplate = async (input: {
  credential: WhatsAppProviderCredential; contentSid: string
  expected: z.infer<typeof WhatsAppTemplateExpectation>; variables: Record<string, string>
  fetchImpl?: typeof safeFetch; signal?: AbortSignal
}): Promise<void> => {
  const sid = smsSid('HX').parse(input.contentSid)
  const account = smsSid('AC').parse(input.credential.accountSid)
  const expected = WhatsAppTemplateExpectation.parse(input.expected)
  const read = (path: string) => twilioProviderRequest({ origin: 'https://content.twilio.com', path,
    username: account, password: input.credential.authToken, fetchImpl: input.fetchImpl, signal: input.signal })
  const [rawContent, rawApproval] = await Promise.all([
    read(`/v1/Content/${sid}`), read(`/v1/Content/${sid}/ApprovalRequests`),
  ])
  const content = z.object({ sid: z.literal(sid), account_sid: z.literal(account),
    language: z.literal(expected.language), types: z.object({
      'twilio/text': z.object({ body: z.literal(expected.body) }).strict(),
    }).strict(),
  }).safeParse(rawContent)
  const approval = z.object({ sid: z.literal(sid), account_sid: z.literal(account), whatsapp: z.object({
    name: z.literal(expected.name), category: z.literal(expected.category),
    content_type: z.literal('twilio/text'), status: z.literal('approved'),
  }) }).safeParse(rawApproval)
  if (!content.success || !approval.success) throw new TwilioProviderError('WHATSAPP_TEMPLATE_UNAVAILABLE')
  // A missing substitution must never send the provider's example/default value to a customer.
  const keys = [...new Set([...expected.body.matchAll(/\{\{([1-9]\d*)\}\}/gu)].map(match => match[1]!))].sort()
  const supplied = Object.keys(input.variables).sort()
  if (keys.length !== supplied.length || keys.some((key, index) => key !== supplied[index])) {
    throw new TwilioProviderError('WHATSAPP_TEMPLATE_VARIABLES_INVALID')
  }
  const rendered = expected.body.replace(/\{\{([1-9]\d*)\}\}/gu, (_match, key: string) => input.variables[key]!)
  if ([...rendered].length > 1600) throw new TwilioProviderError('WHATSAPP_MESSAGE_TOO_LONG')
}
