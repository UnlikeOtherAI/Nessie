import { safeFetch } from '@nessie/runtime'
import { HUBSPOT_API_VERSION, requestHubSpot } from './comms-hubspot-request.js'
import {
  NEWSLETTER_CONSENT_HUBSPOT_DEFINITIONS,
  NEWSLETTER_CONSENT_HUBSPOT_PROPERTIES as CONSENT,
  newsletterConsentFrom,
  type CommsCustomerProviderPage as CustomerPage,
  type CommsCustomerSummary as CustomerSummary,
  type CommsLifecycleSummary as LifecycleSummary,
} from '@nessie/schemas'

import {
  CustomerProviderError,
  FIND_BY_IDENTITY_LIMIT,
  MAX_LIFECYCLE_STAGES,
  type CustomerProvider,
  type CustomerRecord,
} from './comms-customer-provider.js'
import { createHubSpotImportProvider } from './comms-hubspot-import.js'
import { normaliseCrmEmails, normaliseCrmPhones } from './comms-crm-normalise.js'

type HubSpotRecord = {
  id: string
  archived?: boolean
  updatedAt?: string
  properties?: Record<string, string | null>
}

type HubSpotPage = {
  results: HubSpotRecord[]
  paging?: { next?: { after?: string } }
}

const BASE_URL = `https://api.hubapi.com/crm/objects/${HUBSPOT_API_VERSION}/contacts`
const LIFECYCLE_PROPERTY_URL =
  `https://api.hubapi.com/crm/properties/${HUBSPOT_API_VERSION}/contacts/lifecyclestage`
const CONTACT_PROPERTIES_URL = `https://api.hubapi.com/crm/properties/${HUBSPOT_API_VERSION}/contacts`
// A property the portal does not have yet is left out of HubSpot's answer, so the consent ones are always asked for.
const PROPERTIES = [
  'firstname', 'lastname', 'email', 'phone', 'mobilephone', 'company', 'lifecyclestage', 'hubspot_owner_id',
  CONSENT.state, CONSENT.at, CONSENT.source,
]
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const parseRecord = (value: unknown): HubSpotRecord => {
  if (!isRecord(value) || typeof value.id !== 'string' || !isRecord(value.properties)) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid contact.')
  }
  return value as HubSpotRecord
}

/** The visible options of HubSpot's `lifecyclestage` property, in display order. */
const lifecycleOptions = (property: unknown): Array<{ value: string; label: string }> => {
  if (property === null) {
    throw new CustomerProviderError('UNAVAILABLE', 'HubSpot has no lifecycle stage property.')
  }
  const options = isRecord(property) ? property.options : undefined
  if (!Array.isArray(options)) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid lifecycle property.')
  }
  const parsed = options.map((option, index) => {
    if (!isRecord(option) || typeof option.value !== 'string' || !option.value
      || typeof option.label !== 'string' || !option.label) {
      throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid lifecycle stage.')
    }
    return {
      value: option.value,
      label: option.label,
      hidden: option.hidden === true,
      order: typeof option.displayOrder === 'number' ? option.displayOrder : index,
      index,
    }
  }).filter((option) => !option.hidden)
    .sort((a, b) => a.order - b.order || a.index - b.index)
  if (parsed.length > MAX_LIFECYCLE_STAGES) {
    throw new CustomerProviderError('UNAVAILABLE', 'HubSpot lists more lifecycle stages than can be counted.')
  }
  return parsed.map(({ value, label }) => ({ value, label }))
}

/** HubSpot account identity, used to prevent token rotation into another portal. */
export const probeHubSpotPortalId = async (input: {
  accessToken: string
  fetchImpl?: typeof safeFetch
}): Promise<string> => {
  const response = await requestHubSpot({
    accessToken: input.accessToken,
    url: new URL('https://api.hubapi.com/integrations/v1/me'),
    fetchImpl: input.fetchImpl ?? safeFetch,
  })
  const portalId = isRecord(response) ? response.portalId : undefined
  if (typeof portalId !== 'number' || !Number.isSafeInteger(portalId) || portalId <= 0) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot did not identify the connected portal.')
  }
  return String(portalId)
}

/** HubSpot's contact object remains authoritative; this adapter keeps no copy. */
export const createHubSpotCustomerProvider = (input: {
  orgId: string
  teamId: string
  accessToken: string
  fetchImpl?: typeof safeFetch
  now?: () => Date
}): CustomerProvider => {
  const fetchImpl = input.fetchImpl ?? safeFetch
  const request = (url: URL, method = 'GET', body?: unknown): Promise<unknown> =>
    requestHubSpot({ accessToken: input.accessToken, url, method, body, fetchImpl })
  const summary = (raw: unknown): CustomerRecord => {
    const record = parseRecord(raw)
    if (record.archived) {
      throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an archived contact.')
    }
    const properties = record.properties ?? {}
    const displayName = [properties.firstname, properties.lastname].filter(Boolean).join(' ').trim()
      || properties.email || 'Unnamed contact'
    return {
      key: { provider: 'hubspot', orgId: input.orgId, teamId: input.teamId, recordId: record.id },
      displayName,
      ...(properties.company ? { companyLabel: properties.company } : {}),
      ...(properties.lifecyclestage ? { lifecycle: properties.lifecyclestage } : {}),
      ...(record.updatedAt ? { sourceVersion: record.updatedAt } : {}),
      fetchedAt: (input.now ?? (() => new Date()))().toISOString(),
      emails: normaliseCrmEmails([properties.email]),
      phones: normaliseCrmPhones([properties.phone, properties.mobilephone]),
      marketingConsent: newsletterConsentFrom({
        at: properties[CONSENT.at], source: properties[CONSENT.source], state: properties[CONSENT.state],
      }),
    }
  }
  /** Nessie's three consent properties, made the first time they are needed; one that exists is left as it is. */
  const ensureConsentProperties = async (): Promise<void> => {
    for (const definition of NEWSLETTER_CONSENT_HUBSPOT_DEFINITIONS) {
      const existing = await request(new URL(`${CONTACT_PROPERTIES_URL}/${definition.name}`))
      if (existing === null) await request(new URL(CONTACT_PROPERTIES_URL), 'POST', definition)
    }
  }
  const properties = (): string => PROPERTIES.join(',')
  const readStages = async () => ({ stages: lifecycleOptions(await request(new URL(LIFECYCLE_PROPERTY_URL)))
    .map((option) => ({ key: option.value, label: option.label })) })
  type ReadPage = { records: CustomerSummary[]; nextCursor: string | null; total: number | null }
  const readPage = (payload: unknown): ReadPage => {
    if (!isRecord(payload) || !Array.isArray(payload.results)) {
      throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid contact page.')
    }
    const results = payload as HubSpotPage & { total?: unknown }
    return {
      records: results.results.filter((record) => !record.archived).map(summary),
      nextCursor: results.paging?.next?.after ?? null,
      total: typeof results.total === 'number' && Number.isSafeInteger(results.total) ? results.total : null,
    }
  }
  return {
    import: createHubSpotImportProvider({ orgId: input.orgId, teamId: input.teamId, request }),
    lifecycleStages: readStages,
    async list({ query, cursor, limit }): Promise<CustomerPage> {
      const url = new URL(query ? `${BASE_URL}/search` : BASE_URL)
      let payload: unknown
      if (query) {
        payload = await request(url, 'POST', {
          query, limit, properties: PROPERTIES,
          ...(cursor ? { after: cursor } : {}),
        })
      } else {
        url.searchParams.set('limit', String(limit))
        url.searchParams.set('properties', properties())
        if (cursor) url.searchParams.set('after', cursor)
        payload = await request(url)
      }
      const found = readPage(payload)
      return { records: found.records, nextCursor: found.nextCursor }
    },
    async get(recordId): Promise<CustomerRecord | null> {
      const url = new URL(`${BASE_URL}/${encodeURIComponent(recordId)}`)
      url.searchParams.set('properties', properties())
      const raw = await request(url)
      if (raw === null || (isRecord(raw) && raw.archived === true)) return null
      return summary(raw)
    },
    async lifecycleSummary(): Promise<LifecycleSummary> {
      const options = (await readStages()).stages
      const stages: LifecycleSummary['stages'] = []
      // One search per stage, in order: HubSpot's search endpoint allows only a
      // few requests a second per account, so these are never fired at once.
      for (const option of options) {
        const payload = await request(new URL(`${BASE_URL}/search`), 'POST', {
          filterGroups: [{ filters: [{
            propertyName: 'lifecyclestage', operator: 'EQ', value: option.key,
          }] }],
          limit: 1,
          properties: ['lifecyclestage'],
        })
        const total = isRecord(payload) ? payload.total : undefined
        if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) {
          throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid stage count.')
        }
        stages.push({ key: option.key, label: option.label, count: total })
      }
      return { stages, total: stages.reduce((sum, stage) => sum + stage.count, 0) }
    },
    async findByIdentity({ email, phone }): Promise<CustomerSummary[]> {
      // Exact equality on HubSpot's own properties; a phone is asked for in
      // its E.164 form under both phone properties.
      const filterGroups = email
        ? [{ filters: [{ propertyName: 'email', operator: 'EQ', value: email }] }]
        : phone
          ? ['phone', 'mobilephone'].map((propertyName) => ({
            filters: [{ propertyName, operator: 'EQ', value: phone }],
          }))
          : []
      if (filterGroups.length === 0) return []
      const found = readPage(await request(new URL(`${BASE_URL}/search`), 'POST', {
        filterGroups, limit: FIND_BY_IDENTITY_LIMIT, properties: PROPERTIES,
      })).records
      const verified = found.filter((record) =>
        (email ? record.emails.includes(email) : record.phones.includes(phone!)))
      if (email && found.length > 0 && verified.length === 0) {
        throw new CustomerProviderError('UNAVAILABLE', 'CRM email search result could not be verified.')
      }
      return verified
    },
    async listByLifecycle({ stage, cursor, limit }) {
      const found = readPage(await request(new URL(`${BASE_URL}/search`), 'POST', {
        filterGroups: [{ filters: [{ propertyName: 'lifecyclestage', operator: 'EQ', value: stage }] }],
        limit,
        properties: PROPERTIES,
        ...(cursor ? { after: cursor } : {}),
      }))
      return { records: found.records, nextCursor: found.nextCursor, total: found.total }
    },
    async mergeRecords({ survivorId, mergedId }) {
      // HubSpot's merge is irreversible; the caller asked for it knowingly
      // (contact-identities/merge.md §4). The survivor keeps its id.
      const raw = await request(new URL(`${BASE_URL}/merge`), 'POST', {
        primaryObjectId: survivorId, objectIdToMerge: mergedId,
      })
      if (raw === null) {
        throw new CustomerProviderError('UPSTREAM_ERROR', 'HubSpot could not find one of the contacts to merge.')
      }
      return { state: 'done', ref: parseRecord(raw).id }
    },
    async unmergeRecords() {
      return null
    },
    async setConsent({ at, recordId, state }) {
      await ensureConsentProperties()
      const written = await request(new URL(`${BASE_URL}/${encodeURIComponent(recordId)}`), 'PATCH', {
        properties: { [CONSENT.at]: at, [CONSENT.source]: 'manual', [CONSENT.state]: state },
      })
      if (written === null) throw new CustomerProviderError('UNAUTHORIZED', 'This HubSpot contact is unavailable.')
    },
    async create({ displayName, email }): Promise<CustomerSummary> {
      const names = displayName.trim().split(/\s+/)

      const firstName = names.shift() ?? ''
      const raw = await request(new URL(BASE_URL), 'POST', {
        associations: [],
        properties: {
          firstname: firstName,
          lastname: names.join(' '),
          ...(email ? { email } : {}),
        },
      })
      return summary(raw)
    },
  }
}
