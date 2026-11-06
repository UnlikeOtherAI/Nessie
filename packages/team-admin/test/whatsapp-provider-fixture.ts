import { randomUUID } from 'node:crypto'
import { createWhatsAppProvider, type WhatsAppProviderAccount, type WhatsAppProviderSender } from '../src/whatsapp-provider.js'

/** Real provider adapter over synthetic HTTP receipts; never reaches Twilio. */
export const whatsappProviderFixture = (factory = createWhatsAppProvider) => {
  const parent = { accountSid: `AC${randomUUID().replaceAll('-', '')}`, authToken: 'synthetic-parent-token' }
  const child = { accountSid: `AC${randomUUID().replaceAll('-', '')}`, authToken: 'synthetic-child-token' }
  const senderSid = `XE${randomUUID().replaceAll('-', '')}`
  const state = { accountCreates: 0, senderCreates: 0, requests: 0, loseAccountResponse: false,
    loseSenderResponse: false, hideSender: false, online: true, unavailable: false, refuseSenderOnce: false,
    profileNames: [] as string[] }
  const messages = new Map<string, Record<string, unknown>>()
  let account: WhatsAppProviderAccount | null = null
  let sender: WhatsAppProviderSender | null = null
  const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
  const provider = factory({ parent, fetchImpl: async (target, init) => {
    state.requests += 1
    if (state.unavailable) throw new Error('Synthetic provider outage')
    const url = new URL(String(target))
    if (url.hostname === 'api.twilio.com') {
      const messageSid = /\/Messages\/((?:SM|MM)[a-fA-F0-9]{32})\.json$/.exec(url.pathname)?.[1]
      if (messageSid) return messages.has(messageSid)
        ? response(messages.get(messageSid)) : response({ code: 20404 }, 404)
      if (init?.method === 'POST') {
        state.accountCreates += 1
        account = { sid: child.accountSid, owner_account_sid: parent.accountSid, auth_token: child.authToken,
          friendly_name: new URLSearchParams(String(init.body)).get('FriendlyName')!, status: 'active' }
        if (state.loseAccountResponse) throw new Error('Synthetic lost account response after acceptance')
        return response(account, 201)
      }
      const current = account ? { ...account, auth_token: child.authToken } : null
      return response(url.pathname.endsWith('/Accounts.json')
        ? { accounts: current ? [current] : [], next_page_uri: null } : current)
    }
    if (url.hostname !== 'messaging.twilio.com') throw new Error('Unexpected provider host')
    if (init?.method === 'POST') {
      const payload = JSON.parse(String(init.body)) as Partial<WhatsAppProviderSender>
      if (url.pathname.endsWith('/Senders')) {
        state.senderCreates += 1
        state.profileNames.push(payload.profile?.name ?? '')
        if (state.refuseSenderOnce) {
          state.refuseSenderOnce = false
          return response({ code: 63110 }, 400)
        }
        sender = { ...payload, sid: senderSid, status: 'CREATING' } as WhatsAppProviderSender
        if (state.loseSenderResponse) throw new Error('Synthetic lost sender response after acceptance')
      } else if (sender) sender = { ...sender, webhook: payload.webhook }
      return response(sender, 201)
    }
    const current = sender ? { ...sender, status: state.online ? 'ONLINE' : 'CREATING' } : null
    return response(url.pathname.endsWith('/Senders')
      ? { senders: current && !state.hideSender ? [current] : [], meta: { next_page_url: null } } : current)
  } })
  return { provider, parent, child, state, messages }
}
