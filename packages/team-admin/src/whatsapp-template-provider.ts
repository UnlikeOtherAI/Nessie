import { z } from 'zod'
import type { safeFetch } from '@nessie/runtime'
import { smsSid } from './sms-provider-request.js'
import type { WhatsAppProviderCredential } from './whatsapp-provider.js'
import { twilioProviderRequest, TwilioProviderError } from './twilio-provider-request.js'

export const WhatsAppTemplateExpectation = z.object({
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  language: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']),
  body: z.string().min(1).max(3200),
}).strict()
export type WhatsAppTemplateExpectation = z.infer<typeof WhatsAppTemplateExpectation>

const Content = z.object({ sid: smsSid('HX'), account_sid: smsSid('AC'), friendly_name: z.string().optional(),
  language: z.string(), types: z.object({ 'twilio/text': z.object({ body: z.string() }).strict() }).strict(),
})
const Approval = z.object({ name: z.string(), category: z.enum(['UTILITY', 'MARKETING', 'AUTHENTICATION']),
  content_type: z.literal('twilio/text'), status: z.string(), rejection_reason: z.string().nullish(),
})

const parsed = <T>(schema: z.ZodType<T>, raw: unknown, mutation = false): T => {
  const result = schema.safeParse(raw)
  if (!result.success) throw new TwilioProviderError('WHATSAPP_TEMPLATE_UNAVAILABLE', mutation)
  return result.data
}

/** Fixed owning-account Content API. The caller persists each mutation attempt before calling it. */
export const createWhatsAppTemplateProvider = (input: {
  credential: WhatsAppProviderCredential; fetchImpl?: typeof safeFetch; signal?: AbortSignal
}) => {
  const account = smsSid('AC').parse(input.credential.accountSid)
  if (!input.credential.authToken) throw new TwilioProviderError('CREDENTIAL_UNAVAILABLE')
  const request = (path: string, json?: Record<string, unknown>) => {
    const options = { origin: 'https://content.twilio.com', path, username: account,
      password: input.credential.authToken, fetchImpl: input.fetchImpl, signal: input.signal }
    return json ? twilioProviderRequest({ ...options, method: 'POST', json }) : twilioProviderRequest(options)
  }
  const contentMatches = (raw: unknown, expected: WhatsAppTemplateExpectation, sid?: string, mutation = false) => {
    const content = parsed(Content, raw, mutation)
    if (content.account_sid !== account || (sid && content.sid !== sid)
      || content.language !== expected.language || content.types['twilio/text'].body !== expected.body) {
      throw new TwilioProviderError('WHATSAPP_TEMPLATE_UNAVAILABLE', mutation)
    }
    return content
  }
  return {
    /** Discovery after a lost create is read-only; no match never authorizes another create. */
    async find(expectedInput: WhatsAppTemplateExpectation) {
      const expected = WhatsAppTemplateExpectation.parse(expectedInput)
      let path: string | null = `/v2/Content?PageSize=100&ContentName=${encodeURIComponent(expected.name)}`
      const visited = new Set<string>()
      let found: string | null = null
      while (path) {
        if (visited.size >= 40 || visited.has(path)) throw new TwilioProviderError('WHATSAPP_TEMPLATE_SEARCH_INCOMPLETE')
        visited.add(path)
        const page = parsed(z.object({ contents: z.array(z.object({ sid: smsSid('HX'),
          account_sid: z.literal(account), friendly_name: z.string() }).passthrough()).max(100),
        meta: z.object({ next_page_url: z.string().nullable() }) }), await request(path))
        for (const item of page.contents) {
          if (item.friendly_name !== expected.name) continue
          const content = contentMatches(item, expected)
          if (found !== null) throw new TwilioProviderError('WHATSAPP_TEMPLATE_SEARCH_AMBIGUOUS')
          found = content.sid
        }
        if (!page.meta.next_page_url) { path = null; continue }
        let next: URL
        try { next = new URL(page.meta.next_page_url) } catch {
          throw new TwilioProviderError('WHATSAPP_TEMPLATE_SEARCH_INCOMPLETE')
        }
        if (next.origin !== 'https://content.twilio.com' || next.pathname !== '/v2/Content'
          || next.username || next.password || next.hash) {
          throw new TwilioProviderError('WHATSAPP_TEMPLATE_SEARCH_INCOMPLETE')
        }
        path = next.pathname + next.search
      }
      return found ? { contentSid: found } : null
    },
    async create(expectedInput: WhatsAppTemplateExpectation, examples: Record<string, string>) {
      const expected = WhatsAppTemplateExpectation.parse(expectedInput)
      // Authentication requires WhatsApp's dedicated authentication content type, never arbitrary text.
      if (expected.category === 'AUTHENTICATION') throw new TwilioProviderError('WHATSAPP_TEMPLATE_TYPE_UNSUPPORTED')
      const keys = [...new Set([...expected.body.matchAll(/\{\{([1-9]\d*)\}\}/gu)].map(match => match[1]!))].sort()
      const values = z.record(z.string(), z.string().min(1).max(1600)).parse(examples)
      const supplied = Object.keys(values).sort()
      if (keys.length !== supplied.length || keys.some((key, index) => key !== supplied[index])) {
        throw new TwilioProviderError('WHATSAPP_TEMPLATE_VARIABLES_INVALID')
      }
      const raw = await request('/v1/Content', { friendly_name: expected.name, language: expected.language,
        variables: values, types: { 'twilio/text': { body: expected.body } } })
      const content = contentMatches(raw, expected, undefined, true)
      if (content.friendly_name !== expected.name) throw new TwilioProviderError('WHATSAPP_TEMPLATE_UNAVAILABLE', true)
      return { contentSid: content.sid }
    },
    async submit(contentSid: string, expectedInput: WhatsAppTemplateExpectation) {
      const sid = smsSid('HX').parse(contentSid)
      const expected = WhatsAppTemplateExpectation.parse(expectedInput)
      if (expected.category === 'AUTHENTICATION') throw new TwilioProviderError('WHATSAPP_TEMPLATE_TYPE_UNSUPPORTED')
      contentMatches(await request(`/v1/Content/${sid}`), expected, sid)
      const approval = parsed(Approval, await request(`/v1/Content/${sid}/ApprovalRequests/WhatsApp`, {
        name: expected.name, category: expected.category,
      }), true)
      if (approval.name !== expected.name || approval.category !== expected.category) {
        throw new TwilioProviderError('WHATSAPP_TEMPLATE_UNAVAILABLE', true)
      }
      return { status: approval.status, reason: approval.rejection_reason ?? null }
    },
    async read(contentSid: string, expectedInput: WhatsAppTemplateExpectation) {
      const sid = smsSid('HX').parse(contentSid)
      const expected = WhatsAppTemplateExpectation.parse(expectedInput)
      const [rawContent, rawApproval] = await Promise.all([
        request(`/v1/Content/${sid}`), request(`/v1/Content/${sid}/ApprovalRequests`),
      ])
      contentMatches(rawContent, expected, sid)
      const result = parsed(z.object({ sid: z.literal(sid), account_sid: z.literal(account), whatsapp: Approval }),
        rawApproval)
      if (result.whatsapp.name !== expected.name || result.whatsapp.category !== expected.category) {
        throw new TwilioProviderError('WHATSAPP_TEMPLATE_UNAVAILABLE')
      }
      return { status: result.whatsapp.status, reason: result.whatsapp.rejection_reason ?? null }
    },
  }
}
