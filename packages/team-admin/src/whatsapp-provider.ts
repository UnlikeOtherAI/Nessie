import type { safeFetch } from '@nessie/runtime'
import { z } from 'zod'
import { SmsE164, smsSid } from './sms-provider-request.js'
import { twilioProviderRequest, TwilioProviderError } from './twilio-provider-request.js'
import { twilioMessageSid } from './twilio-message-media.js'
import { WhatsAppAddress, WhatsAppPhoneAddress } from './whatsapp-address.js'
import { assertWhatsAppTemplate, assertWhatsAppTextWindow, WhatsAppTemplateExpectation } from './whatsapp-message-policy.js'
export { WhatsAppAddress } from './whatsapp-address.js'

const MetaId = z.string().regex(/^[1-9]\d{4,29}$/)
const Account = z.object({
  sid: smsSid('AC'), owner_account_sid: smsSid('AC'), auth_token: z.string().min(1),
  friendly_name: z.string(), status: z.enum(['active', 'suspended', 'closed']),
})
const Sender = z.object({
  sid: smsSid('XE'), sender_id: z.string().regex(/^whatsapp:\+[1-9]\d{6,14}$/),
  status: z.enum(['CREATING', 'ONLINE', 'OFFLINE', 'PENDING_VERIFICATION', 'VERIFYING',
    'ONLINE:UPDATING', 'TWILIO_REVIEW', 'DRAFT', 'STUBBED']),
  configuration: z.object({ waba_id: MetaId }),
  webhook: z.object({ callback_url: z.string().nullable().optional(), callback_method: z.string().optional(),
    status_callback_url: z.string().nullable().optional(), status_callback_method: z.string().optional(),
  }).nullable().optional(),
})
const SenderPage = z.object({ senders: z.array(Sender).max(50),
  meta: z.object({ next_page_url: z.string().url().nullable() }) })
export const WhatsAppMessageSid = twilioMessageSid
export const WhatsAppProviderMessage = z.object({
  sid: WhatsAppMessageSid, account_sid: smsSid('AC'), from: WhatsAppAddress, to: WhatsAppAddress,
  direction: z.enum(['inbound', 'outbound-api', 'outbound-reply']),
  status: z.enum(['accepted', 'scheduled', 'queued', 'sending', 'sent', 'delivered', 'read',
    'undelivered', 'failed', 'canceled', 'receiving', 'received']),
  body: z.string().max(20_000), num_media: z.string().regex(/^(?:\d|10)$/),
  date_created: z.string().refine(value => Number.isFinite(Date.parse(value))),
  error_code: z.number().int().nullable(),
})

export type WhatsAppProviderAccount = z.infer<typeof Account>
export type WhatsAppProviderSender = z.infer<typeof Sender>
export type WhatsAppProviderCredential = { accountSid: string; authToken: string }
export type WhatsAppProvider = ReturnType<typeof createWhatsAppProvider>
export type WhatsAppSenderBinding = {
  phoneNumber: string; wabaId: string; displayName: string; inboundUrl: string; statusUrl: string
}

const SendMessage = z.object({
  from: WhatsAppPhoneAddress, to: WhatsAppAddress,
  statusCallback: z.string().url().refine(value => {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash
  }),
  content: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('text'), lastInboundAt: z.date(), body: z.string().min(1).max(3200)
      .refine(value => [...value].length <= 1600) }).strict(),
    z.object({ kind: z.literal('template'), contentSid: smsSid('HX'),
      expected: WhatsAppTemplateExpectation,
      variables: z.record(z.string().min(1).max(100), z.string().max(1600))
        .refine(value => Object.keys(value).length <= 100),
    }).strict(),
  ]),
}).strict()
export type WhatsAppProviderSend = z.infer<typeof SendMessage>

const parse = <T>(schema: z.ZodType<T>, value: unknown, mutation = false): T => {
  const result = schema.safeParse(value)
  if (!result.success) throw new TwilioProviderError('INVALID_RESPONSE', mutation)
  return result.data
}
const assertCredential = (credential: WhatsAppProviderCredential) => {
  smsSid('AC').parse(credential.accountSid)
  if (!credential.authToken) throw new TwilioProviderError('CREDENTIAL_UNAVAILABLE')
}
const assertBinding = (binding: WhatsAppSenderBinding) => {
  SmsE164.parse(binding.phoneNumber)
  MetaId.parse(binding.wabaId)
  z.string().trim().min(1).max(256).parse(binding.displayName)
  for (const value of [binding.inboundUrl, binding.statusUrl]) {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
      throw new TwilioProviderError('CALLBACK_INVALID')
    }
  }
}

/** Matching caller input is insufficient: only the owning subaccount's provider receipt binds a sender. */
export const assertWhatsAppSenderBinding = (sender: WhatsAppProviderSender, binding: WhatsAppSenderBinding,
  requireCallbacks = false): void => {
  if (sender.sender_id !== `whatsapp:${binding.phoneNumber}` || sender.configuration.waba_id !== binding.wabaId) {
    throw new TwilioProviderError('SENDER_BINDING_MISMATCH')
  }
  if (requireCallbacks && (sender.webhook?.callback_url !== binding.inboundUrl
    || sender.webhook.callback_method !== 'POST' || sender.webhook.status_callback_url !== binding.statusUrl
    || sender.webhook.status_callback_method !== 'POST')) {
    throw new TwilioProviderError('CALLBACK_BINDING_MISMATCH')
  }
}

/** WhatsApp uses US1 subaccounts; the existing IE1 SMS number and its routing are never mutated. */
export const createWhatsAppProvider = (input: {
  parent: WhatsAppProviderCredential; fetchImpl?: typeof safeFetch
}) => {
  assertCredential(input.parent)
  const controller = new AbortController()
  const request = (credential: WhatsAppProviderCredential, service: 'api' | 'messaging', path: string,
    body?: { fields: Record<string, string> } | { json: Record<string, unknown> }) => {
    assertCredential(credential)
    return twilioProviderRequest({ origin: `https://${service}.twilio.com`, path,
      username: credential.accountSid, password: credential.authToken, fetchImpl: input.fetchImpl,
      signal: controller.signal,
      ...(body ? { ...body, method: 'POST' as const } : {}),
    })
  }
  const assertAccount = (account: WhatsAppProviderAccount, name: string, mutation = false) => {
    if (account.sid === input.parent.accountSid || account.owner_account_sid !== input.parent.accountSid
      || account.friendly_name !== name || account.status !== 'active') {
      throw new TwilioProviderError('ACCOUNT_BINDING_MISMATCH', mutation)
    }
    return account
  }
  const senderPayload = (binding: WhatsAppSenderBinding) => {
    assertBinding(binding)
    return { sender_id: `whatsapp:${binding.phoneNumber}`, configuration: { waba_id: binding.wabaId },
      profile: { name: binding.displayName }, webhook: {
        callback_url: binding.inboundUrl, callback_method: 'POST',
        status_callback_url: binding.statusUrl, status_callback_method: 'POST',
      } }
  }
  return {
    get closed() { return controller.signal.aborted },
    close() { controller.abort() },
    parentAccountSid: input.parent.accountSid,
    async createAccount(operationId: string) {
      z.string().uuid().parse(operationId)
      const name = `Nessie WhatsApp ${operationId}`
      return assertAccount(parse(Account, await request(input.parent, 'api', '/2010-04-01/Accounts.json', {
        fields: { FriendlyName: name },
      }), true), name, true)
    },
    async findAccount(operationId: string) {
      z.string().uuid().parse(operationId)
      const name = `Nessie WhatsApp ${operationId}`
      const page = parse(z.object({ accounts: z.array(Account).max(50), next_page_uri: z.string().nullable() }),
        await request(input.parent, 'api', `/2010-04-01/Accounts.json?${new URLSearchParams({
          FriendlyName: name, PageSize: '50',
        })}`))
      // Never create another account when the recovery search was incomplete or ambiguous.
      if (page.next_page_uri || page.accounts.length > 1) throw new TwilioProviderError('ACCOUNT_RECOVERY_AMBIGUOUS')
      return page.accounts[0] ? assertAccount(page.accounts[0], name) : null
    },
    async readAccount(accountSid: string) {
      smsSid('AC').parse(accountSid)
      const account = parse(Account, await request(input.parent, 'api',
        `/2010-04-01/Accounts/${accountSid}.json`))
      if (account.sid !== accountSid || account.sid === input.parent.accountSid
        || account.owner_account_sid !== input.parent.accountSid || account.status !== 'active') {
        throw new TwilioProviderError('ACCOUNT_BINDING_MISMATCH')
      }
      return account
    },
    async createSender(credential: WhatsAppProviderCredential, binding: WhatsAppSenderBinding) {
      const sender = parse(Sender, await request(credential, 'messaging', '/v2/Channels/Senders', {
        json: senderPayload(binding),
      }), true)
      try { assertWhatsAppSenderBinding(sender, binding) } catch { throw new TwilioProviderError('SENDER_BINDING_MISMATCH', true) }
      return sender
    },
    async readSender(credential: WhatsAppProviderCredential, sid: string) {
      smsSid('XE').parse(sid)
      const sender = parse(Sender, await request(credential, 'messaging', `/v2/Channels/Senders/${sid}`))
      if (sender.sid !== sid) throw new TwilioProviderError('SENDER_BINDING_MISMATCH')
      return sender
    },
    async findSender(credential: WhatsAppProviderCredential, binding: WhatsAppSenderBinding) {
      assertBinding(binding)
      const matches: WhatsAppProviderSender[] = []
      let path: string | null = '/v2/Channels/Senders?Channel=whatsapp&PageSize=50'
      for (let index = 0; path && index < 20; index += 1) {
        const page: z.infer<typeof SenderPage> = parse(SenderPage, await request(credential, 'messaging', path))
        for (const sender of page.senders) {
          if (sender.sender_id === `whatsapp:${binding.phoneNumber}`) {
            assertWhatsAppSenderBinding(sender, binding)
            matches.push(sender)
          }
        }
        path = null
        if (page.meta.next_page_url) {
          const next: URL = new URL(page.meta.next_page_url)
          if (next.origin !== 'https://messaging.twilio.com' || next.pathname !== '/v2/Channels/Senders'
            || next.username || next.password || next.hash) throw new TwilioProviderError('INVALID_PAGINATION')
          path = `${next.pathname}${next.search}`
        }
      }
      if (path || matches.length > 1) throw new TwilioProviderError('SENDER_RECOVERY_AMBIGUOUS')
      return matches[0] ?? null
    },
    async configureSender(credential: WhatsAppProviderCredential, sid: string, binding: WhatsAppSenderBinding) {
      smsSid('XE').parse(sid)
      const payload = senderPayload(binding)
      const sender = parse(Sender, await request(credential, 'messaging', `/v2/Channels/Senders/${sid}`, {
        json: { webhook: payload.webhook },
      }), true)
      try { assertWhatsAppSenderBinding(sender, binding, true) } catch {
        throw new TwilioProviderError('CALLBACK_BINDING_MISMATCH', true)
      }
      return sender
    },
    /** Provider readback, rather than a callback's body or clock, supplies the immutable message. */
    async readMessage(credential: WhatsAppProviderCredential, messageSid: string) {
      WhatsAppMessageSid.parse(messageSid)
      const message = parse(WhatsAppProviderMessage, await request(credential, 'api',
        `/2010-04-01/Accounts/${credential.accountSid}/Messages/${messageSid}.json`))
      if (message.sid !== messageSid || message.account_sid !== credential.accountSid) {
        throw new TwilioProviderError('MESSAGE_BINDING_MISMATCH')
      }
      return message
    },
    /** Transport only: the caller must claim durable financial and messaging authority before this one attempt. */
    async sendMessage(credential: WhatsAppProviderCredential, value: WhatsAppProviderSend) {
      const message = SendMessage.parse(value)
      assertCredential(credential)
      if (message.content.kind === 'text') assertWhatsAppTextWindow(message.content.lastInboundAt)
      else await assertWhatsAppTemplate({ credential, contentSid: message.content.contentSid,
        expected: message.content.expected, variables: message.content.variables,
        fetchImpl: input.fetchImpl, signal: controller.signal })
      const fields: Record<string, string> = {
        From: message.from, To: message.to, StatusCallback: message.statusCallback,
        ...(message.content.kind === 'text' ? { Body: message.content.body }
          : { ContentSid: message.content.contentSid, ContentVariables: JSON.stringify(message.content.variables) }),
      }
      const result = parse(WhatsAppProviderMessage, await request(credential, 'api',
        `/2010-04-01/Accounts/${credential.accountSid}/Messages.json`, { fields }), true)
      if (result.account_sid !== credential.accountSid || result.from !== message.from || result.to !== message.to
        || result.direction !== 'outbound-api'
        || (message.content.kind === 'text' && result.body !== message.content.body)) {
        throw new TwilioProviderError('MESSAGE_BINDING_MISMATCH', true)
      }
      return result
    },
  }
}
