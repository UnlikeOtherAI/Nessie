import { safeFetch } from '@nessie/runtime'
import type {
  CommsCustomerProviderPage as CustomerPage,
  CommsCustomerSummary as CustomerSummary,
  CommsLifecycleSummary as LifecycleSummary,
} from '@nessie/schemas'

import {
  CustomerProviderError,
  MAX_LIFECYCLE_STAGES,
  type CustomerProvider,
} from './customer-provider.js'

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

const HUBSPOT_API_VERSION = '2026-09'
const BASE_URL = `https://api.hubapi.com/crm/objects/${HUBSPOT_API_VERSION}/contacts`
const LIFECYCLE_PROPERTY_URL =
  `https://api.hubapi.com/crm/properties/${HUBSPOT_API_VERSION}/contacts/lifecyclestage`
const PROPERTIES = ['firstname', 'lastname', 'email', 'company', 'lifecyclestage', 'hubspot_owner_id']
const MAX_RESPONSE_BYTES = 1_048_576

const readJson = async (response: Response): Promise<unknown> => {
  const reader = response.body?.getReader()
  if (!reader) throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an empty response.')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel()
        throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot response exceeded the customer page limit.')
      }
      chunks.push(next.value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch (error) {
    if (error instanceof CustomerProviderError) throw error
    throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned invalid JSON.')
  } finally {
    reader.releaseLock()
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const parseRecord = (value: unknown): HubSpotRecord => {
  if (!isRecord(value) || typeof value.id !== 'string' || !isRecord(value.properties)) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid contact.')
  }
  return value as HubSpotRecord
}

const requestHubSpot = async (input: {
  accessToken: string
  url: URL
  method?: string
  body?: unknown
  fetchImpl: typeof safeFetch
}): Promise<unknown> => {
  let response: Response
  try {
    response = await input.fetchImpl(input.url, {
      method: input.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        ...(input.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
      signal: AbortSignal.timeout(10000),
    }, { credentialsPresent: true, maxRedirects: 0 })
  } catch {
    throw new CustomerProviderError('UNAVAILABLE', 'HubSpot is unavailable.')
  }
  if (response.status === 401 || response.status === 403) {
    throw new CustomerProviderError('UNAUTHORIZED', 'HubSpot access needs reconnection or permission.')
  }
  if (response.status === 404) return null
  if (!response.ok) {
    throw new CustomerProviderError('UPSTREAM_ERROR', `HubSpot request failed (${response.status}).`)
  }
  return readJson(response)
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
  const summary = (raw: unknown): CustomerSummary => {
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
    }
  }
  const properties = (): string => PROPERTIES.join(',')
  return {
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
      if (!isRecord(payload) || !Array.isArray(payload.results)) {
        throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid contact page.')
      }
      const page = payload as HubSpotPage
      return {
        records: page.results.filter((record) => !record.archived).map(summary),
        nextCursor: page.paging?.next?.after ?? null,
      }
    },
    async get(recordId): Promise<CustomerSummary | null> {
      const url = new URL(`${BASE_URL}/${encodeURIComponent(recordId)}`)
      url.searchParams.set('properties', properties())
      const raw = await request(url)
      if (raw === null || (isRecord(raw) && raw.archived === true)) return null
      return summary(raw)
    },
    async lifecycleSummary(): Promise<LifecycleSummary> {
      const options = lifecycleOptions(await request(new URL(LIFECYCLE_PROPERTY_URL)))
      const stages: LifecycleSummary['stages'] = []
      // One search per stage, in order: HubSpot's search endpoint allows only a
      // few requests a second per account, so these are never fired at once.
      for (const option of options) {
        const payload = await request(new URL(`${BASE_URL}/search`), 'POST', {
          filterGroups: [{ filters: [{
            propertyName: 'lifecyclestage', operator: 'EQ', value: option.value,
          }] }],
          limit: 1,
          properties: ['lifecyclestage'],
        })
        const total = isRecord(payload) ? payload.total : undefined
        if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) {
          throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid stage count.')
        }
        stages.push({ key: option.value, label: option.label, count: total })
      }
      return { stages, total: stages.reduce((sum, stage) => sum + stage.count, 0) }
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

