import { safeFetch } from '@nessie/runtime'
import { MetaGraphError } from './errors.js'
import { graphId, graphRequest, META_GRAPH_ORIGIN, type MetaFetch } from './graph-request.js'
import { isRecord, stringOf } from './json.js'

export type WhatsAppSignupVerifier = {
  appId: string
  verify(input: { code: string; wabaId: string; phoneNumberId: string; phoneNumber: string }):
    Promise<{ displayName: string }>
}
const refused = () => new MetaGraphError({ code: 'PROVIDER_REJECTED' })

/** Accept only the number's documented international display format, never infer a country. */
const internationalNumber = (value: unknown) => {
  if (typeof value !== 'string' || !/^\+?[1-9][\d ()-]{5,30}$/.test(value)) return null
  const digits = value.replace(/[ ()+-]/g, '')
  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null
}

/**
 * An ephemeral Meta business token proves the app, WABA and exact verified number.
 * Twilio owns registration and delivery; this token is discarded after the read-only proof.
 */
export const createWhatsAppSignupVerifier = (config: {
  appId: string; appSecret: string; graphVersion: string; fetchImpl?: MetaFetch
}): WhatsAppSignupVerifier => ({
  appId: config.appId,
  async verify(input) {
    const fetchImpl = config.fetchImpl ?? safeFetch
    const wabaId = graphId(input.wabaId), phoneNumberId = graphId(input.phoneNumberId)
    // Embedded Signup documents GET without redirect_uri. The transport drops URLs and provider text on errors.
    const exchanged = await graphRequest(fetchImpl, config.graphVersion, {
      method: 'GET', path: '/oauth/access_token', query: {
        client_id: config.appId, client_secret: config.appSecret, code: input.code,
      },
    })
    const token = isRecord(exchanged) ? stringOf(exchanged.access_token) : null
    if (!token || !isRecord(exchanged) || exchanged.token_type !== 'bearer') throw refused()
    let after: string | null = null
    const visited = new Set<string>()
    for (let page = 0; page < 20; page += 1) {
      const body = await graphRequest(fetchImpl, config.graphVersion, {
        method: 'GET', path: `/${wabaId}/phone_numbers`, token,
        query: { fields: 'id,display_phone_number', limit: '100', ...(after ? { after } : {}) },
      })
      if (!isRecord(body) || !Array.isArray(body.data)) throw refused()
      const found = body.data.find(item => isRecord(item) && item.id === phoneNumberId)
      if (found) {
        if (!isRecord(found) || internationalNumber(found.display_phone_number) !== input.phoneNumber) throw refused()
        const phone = await graphRequest(fetchImpl, config.graphVersion, {
          method: 'GET', path: `/${phoneNumberId}`, token,
          query: { fields: 'id,display_phone_number,code_verification_status,verified_name' },
        })
        if (!isRecord(phone) || phone.id !== phoneNumberId || phone.code_verification_status !== 'VERIFIED'
          || internationalNumber(phone.display_phone_number) !== input.phoneNumber) throw refused()
        const displayName = stringOf(phone.verified_name)
        if (!displayName || displayName.length > 256 || !displayName.trim()) throw refused()
        return { displayName }
      }
      const paging = isRecord(body.paging) ? body.paging : null
      if (!paging?.next) throw refused()
      const next = typeof paging.next === 'string' ? URL.parse(paging.next) : null
      const cursors = isRecord(paging.cursors) ? paging.cursors : null
      after = cursors ? stringOf(cursors.after) : null
      if (!next || next.origin !== META_GRAPH_ORIGIN
        || next.pathname !== `/${config.graphVersion}/${wabaId}/phone_numbers` || !after || visited.has(after)) throw refused()
      visited.add(after)
    }
    throw refused()
  },
})
