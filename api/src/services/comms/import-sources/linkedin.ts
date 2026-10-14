import type { RemoteContactSource } from '../customer-import/remote.js'
import { jsonObject, refuseImportSource, requestImportSource, scalar, type ImportSourceFetch } from './http.js'

/**
 * LinkedIn's Member Data Portability API, as far as an import needs it: a
 * member's consent, and their own first-degree connections a page at a time
 * (docs/plans/2026-10-13-add-contacts-source-apis.md). LinkedIn offers it to
 * members in the EEA and Switzerland, to an app it has approved; everyone
 * else brings the export file instead, which carries the same columns.
 */
const AUTH_HOST = 'www.linkedin.com'
const API_HOST = 'api.linkedin.com'
/** The only version the snapshot endpoint accepts. */
const API_VERSION = '202312'
export const LINKEDIN_PORTABILITY_SCOPE = 'r_dma_portability_3rd_party'

/**
 * A connection's fields, named as LinkedIn's own export file heads them, so a
 * person who has seen that file sees the same columns here.
 */
export const LINKEDIN_CONNECTION_FIELDS = [
  'First Name', 'Last Name', 'URL', 'Email Address', 'Company', 'Position', 'Connected On',
] as const

export const linkedinAuthorizeUrl = (input: { clientId: string; redirectUri: string; state: string }): string => {
  const url = new URL(`https://${AUTH_HOST}/oauth/v2/authorization`)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', input.clientId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('state', input.state)
  url.searchParams.set('scope', LINKEDIN_PORTABILITY_SCOPE)
  return url.toString()
}

export const exchangeLinkedinCode = async (input: {
  clientId: string; clientSecret: string; redirectUri: string; code: string; fetchImpl?: ImportSourceFetch
}): Promise<{ accessToken: string }> => {
  const token = await requestImportSource({
    url: new URL(`https://${AUTH_HOST}/oauth/v2/accessToken`), hosts: [AUTH_HOST], method: 'POST', fetchImpl: input.fetchImpl,
    form: { grant_type: 'authorization_code', code: input.code, client_id: input.clientId,
      client_secret: input.clientSecret, redirect_uri: input.redirectUri },
  })
  const accessToken = jsonObject(token.json)?.access_token
  if (token.status !== 200 || typeof accessToken !== 'string' || !accessToken) {
    return refuseImportSource(token.status === 200 ? 502 : token.status)
  }
  return { accessToken }
}

/** A record's key as its letters only, so `First Name`, `firstName` and `first_name` are one field. */
const letters = (key: string): string => key.toLowerCase().replace(/[^a-z]/g, '')

export const createLinkedinSource = (input: {
  accessToken: string; fetchImpl?: ImportSourceFetch | undefined; close: () => Promise<void>
}): RemoteContactSource => ({
  async open() {
    return { label: null, headers: [...LINKEDIN_CONNECTION_FIELDS], fields: [...LINKEDIN_CONNECTION_FIELDS], cursor: '0' }
  },
  async page({ cursor, fields }) {
    const start = Number(cursor)
    if (!Number.isInteger(start) || start < 0) return refuseImportSource(502)
    const url = new URL(`https://${API_HOST}/rest/memberSnapshotData`)
    url.searchParams.set('q', 'criteria')
    url.searchParams.set('domain', 'CONNECTIONS')
    url.searchParams.set('start', String(start))
    const response = await requestImportSource({
      url, hosts: [API_HOST], fetchImpl: input.fetchImpl,
      headers: { Authorization: `Bearer ${input.accessToken}`, 'Linkedin-Version': API_VERSION },
    })
    // LinkedIn ends a snapshot by answering that there is no more data for the member.
    if (response.status === 404) return { rows: [], cursor: null }
    const body = jsonObject(response.json)
    if (response.status !== 200 || !body) return refuseImportSource(response.status === 200 ? 502 : response.status)
    const element = jsonObject(Array.isArray(body.elements) ? body.elements[0] : null)
    const records = Array.isArray(element?.snapshotData) ? element.snapshotData : []
    const wanted = fields.map(letters)
    const rows = records.flatMap((entry) => {
      const record = jsonObject(entry)
      if (!record) return []
      const byLetters = new Map(Object.entries(record).map(([key, value]) => [letters(key), value]))
      return [wanted.map((field) => scalar(byLetters.get(field)))]
    })
    const links = jsonObject(body.paging)?.links
    const more = Array.isArray(links) && links.some((link) => jsonObject(link)?.rel === 'next')
    return { rows, cursor: more && records.length > 0 ? String(start + 1) : null }
  },
  close: input.close,
})
