import { z } from 'zod'
import type { safeFetch } from '@nessie/runtime'
import { TwilioProviderError } from './twilio-provider-request.js'
import type { WhatsAppProviderCredential } from './whatsapp-provider.js'
import { createWhatsAppTemplateProvider, WhatsAppTemplateExpectation } from './whatsapp-template-provider.js'
export { WhatsAppTemplateExpectation } from './whatsapp-template-provider.js'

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
  const expected = WhatsAppTemplateExpectation.parse(input.expected)
  const approval = await createWhatsAppTemplateProvider(input).read(input.contentSid, expected)
  if (approval.status !== 'approved') throw new TwilioProviderError('WHATSAPP_TEMPLATE_UNAVAILABLE')
  // A missing substitution must never send the provider's example/default value to a customer.
  const keys = [...new Set([...expected.body.matchAll(/\{\{([1-9]\d*)\}\}/gu)].map(match => match[1]!))].sort()
  const supplied = Object.keys(input.variables).sort()
  if (keys.length !== supplied.length || keys.some((key, index) => key !== supplied[index])) {
    throw new TwilioProviderError('WHATSAPP_TEMPLATE_VARIABLES_INVALID')
  }
  const rendered = expected.body.replace(/\{\{([1-9]\d*)\}\}/gu, (_match, key: string) => input.variables[key]!)
  if ([...rendered].length > 1600) throw new TwilioProviderError('WHATSAPP_MESSAGE_TOO_LONG')
}
