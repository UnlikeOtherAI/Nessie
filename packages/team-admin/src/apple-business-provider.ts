import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'

/** Operator-provisioned pilot brand. The public account ID alone cannot claim a brand. */
const Account = z.object({
  organizationId: z.string().uuid(), teamId: z.string().uuid(), businessId: z.string().uuid(),
  label: z.string().trim().min(1).max(120),
  host: z.string().regex(/^[a-z0-9-]+\.api\.infobip\.com$/i),
  apiKey: z.string().min(1), webhookPassword: z.string().min(32),
})
export type AppleBusinessAccount = z.infer<typeof Account>
export function appleBusinessAccount(): AppleBusinessAccount | null {
  const value = process.env.NESSIE_APPLE_BUSINESS_INFOBIP
  if (!value) return null
  try { return Account.parse(JSON.parse(value)) } catch { return null }
}

export const appleCustomerId = z.string().regex(/^urn:(?:mbid|biz):[A-Za-z0-9+/=:_-]+$/).max(2048)
const Identifier = z.string().min(1).max(250)
const Timestamp = z.string().transform((value, ctx) => {
  const at = new Date(value)
  if (!Number.isFinite(at.getTime())) ctx.addIssue({ code: 'custom', message: 'Invalid event date' })
  return at
})
export const AppleInbound = z.object({ results: z.array(z.object({
  sender: z.string(), to: z.string(), integrationType: z.literal('APPLE_BC'), messageId: Identifier,
  receivedAt: Timestamp, message: z.object({ type: z.string(), text: z.string().max(10000).optional() }),
})).min(1).max(2000) })
export const AppleReports = z.object({ results: z.array(z.object({
  sender: z.string(), to: z.string(), messageId: Identifier, doneAt: Timestamp,
  status: z.object({ groupName: z.string(), name: z.string() }),
})).min(1).max(2000) })

/** Infobip's inbound schema and examples use opposite directions. Require both actual identities. */
export function applePeer(businessId: string, sender: string, to: string): string | null {
  const peer = sender === businessId ? to : to === businessId ? sender : null
  const parsed = appleCustomerId.safeParse(peer)
  return parsed.success ? parsed.data : null
}

export async function sendAppleBusinessText(account: AppleBusinessAccount, customer: string, body: string,
  messageId: string, request: typeof safeFetch = safeFetch): Promise<'sent' | 'failed' | 'delivery_unknown'> {
  if (!appleCustomerId.safeParse(customer).success || !body.trim() || body.length > 3000) return 'failed'
  try {
    const response = await request('https://' + account.host + '/apple-mfb/1/messages', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: 'App ' + account.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ messages: [{ sender: account.businessId, destinations: [{ to: customer, messageId }],
        content: { type: 'TEXT', text: body } }] }),
    }, { maxRedirects: 0 })
    if ([400, 401, 403, 404, 422].includes(response.status)) return 'failed'
    if (!response.ok) return 'delivery_unknown'
    const parsed = z.object({ messages: z.array(z.object({ messageId: Identifier, destination: z.string(),
      status: z.object({ groupName: z.string() }) })).length(1) }).safeParse(await response.json())
    const sent = parsed.success ? parsed.data.messages[0] : null
    if (!sent || sent.messageId !== messageId || sent.destination !== customer) return 'delivery_unknown'
    if (sent.status.groupName === 'REJECTED') return 'failed'
    return ['PENDING', 'DELIVERED'].includes(sent.status.groupName) ? 'sent' : 'delivery_unknown'
  } catch { return 'delivery_unknown' }
}
