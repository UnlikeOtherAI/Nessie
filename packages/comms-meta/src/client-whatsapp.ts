import type { MetaCallContext } from './client.js'
import { MetaGraphError } from './errors.js'
import { graphId, graphRequest } from './graph-request.js'
import { arrayOf, isRecord, stringOf } from './json.js'

export type WhatsAppPhone = { id: string; address: string; needsRegistration: boolean }

const rejected = () => new MetaGraphError({ code: 'PROVIDER_REJECTED' })

/** The embedded signup code is single-use and belongs to this app. */
export const exchangeWhatsAppCode = async ({ config, fetchImpl }: MetaCallContext, code: string) => {
  const result = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST', path: '/oauth/access_token',
    form: { client_id: config.appId, client_secret: config.appSecret, code },
  })
  const token = isRecord(result) && stringOf(result.access_token)
  if (!token) throw rejected()
  return token
}

/** Only a verified phone returned by this authenticated WABA may be bound. */
export const verifyWhatsAppPhone = async ({ config, fetchImpl }: MetaCallContext, input: {
  businessId: string; phoneId: string; token: string
}): Promise<WhatsAppPhone> => {
  graphId(input.phoneId)
  const path = '/' + graphId(input.businessId) + '/phone_numbers'
  const seen = new Set<string>()
  let after: string | null = null
  do {
    const result = await graphRequest(fetchImpl, config.graphVersion, { method: 'GET', path, token: input.token,
      query: { fields: 'id,display_phone_number,code_verification_status,status,platform_type,is_on_biz_app', limit: '100', ...(after ? { after } : {}) } })
    if (!isRecord(result)) throw rejected()
    for (const phone of arrayOf(result.data)) {
      if (!isRecord(phone) || phone.id !== input.phoneId || phone.code_verification_status !== 'VERIFIED') continue
      const address = stringOf(phone.display_phone_number)?.replace(/[ ()-]/g, '')
      if (address && /^\+?[1-9]\d{6,14}$/.test(address)) {
        const cloud = phone.platform_type === 'CLOUD_API'
        const registered = cloud && (phone.status === 'CONNECTED' || phone.is_on_biz_app === true)
        // Pending is a registration candidate. Unknown states or an on-premises migration need Meta's own setup.
        if (!registered && (phone.status !== 'PENDING' || phone.is_on_biz_app === true || phone.platform_type === 'ON_PREMISE')) throw rejected()
        return { id: input.phoneId, address: address.startsWith('+') ? address : '+' + address, needsRegistration: !registered }
      }
    }
    const paging = isRecord(result.paging) ? result.paging : null
    after = paging?.next && isRecord(paging.cursors) ? stringOf(paging.cursors.after) : null
    if (after && seen.has(after)) throw rejected()
    if (after) seen.add(after)
  } while (after)
  throw rejected()
}

export const registerWhatsAppPhone = async ({ config, fetchImpl }: MetaCallContext, phoneId: string, token: string,
  pin: string) => {
  if (!/^\d{6}$/.test(pin)) throw rejected()
  const result = await graphRequest(fetchImpl, config.graphVersion, { method: 'POST', path: '/' + graphId(phoneId) + '/register',
    token, json: { messaging_product: 'whatsapp', pin } })
  if (!isRecord(result) || result.success !== true) throw rejected()
}

export const subscribeWhatsAppAccount = async ({ config, fetchImpl }: MetaCallContext, businessId: string,
  token: string) => {
  const result = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST', path: '/' + graphId(businessId) + '/subscribed_apps', token,
  })
  if (!isRecord(result) || result.success !== true) throw rejected()
}

/** Ask Graph for a fresh short-lived download URL bound to this exact number. */
export const whatsAppMediaUrl = async ({ config, fetchImpl }: MetaCallContext, input: {
  phoneId: string; token: string; mediaId: string
}) => {
  const media = await graphRequest(fetchImpl, config.graphVersion, { method: 'GET', path: '/' + graphId(input.mediaId),
    token: input.token, query: { phone_number_id: graphId(input.phoneId) } })
  if (!isRecord(media) || media.id !== input.mediaId || typeof media.url !== 'string') throw rejected()
  const url = URL.parse(media.url)
  if (!url || url.origin !== 'https://lookaside.fbsbx.com' || url.username || url.password
    || !/^\/whatsapp_business\/attachments\/?$/.test(url.pathname)) throw rejected()
  return { url: url.href, contentType: stringOf(media.mime_type) }
}

/** A missing provider receipt after dispatch has an unknown outcome. */
export const sendWhatsAppText = async ({ config, fetchImpl }: MetaCallContext, input: {
  phoneId: string; token: string; customerId: string; body: string; sendKey: string
}) => {
  if (!/^\d{1,32}$/.test(input.customerId) || !input.body.trim() || [...input.body].length > 4096) throw rejected()
  const result = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST', path: '/' + graphId(input.phoneId) + '/messages', token: input.token,
    json: { messaging_product: 'whatsapp', recipient_type: 'individual', to: input.customerId, type: 'text',
      text: { body: input.body, preview_url: false }, biz_opaque_callback_data: input.sendKey },
  })
  const message = isRecord(result) && arrayOf(result.messages)[0]
  const id = isRecord(message) && stringOf(message.id)
  if (!id) throw new MetaGraphError({ code: 'DELIVERY_UNKNOWN' })
  return id
}
