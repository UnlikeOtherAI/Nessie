import { createHash } from 'node:crypto'
import { CommsCustomerImportPropertySchema, type CommsCustomerImportProperty } from '@nessie/schemas'
import { projectCustomerFields } from './customer-fields.js'
import { CustomerProviderError } from './customer-provider.js'
import type { CustomerImportProvider } from './customer-import/provider.js'
import { CustomerImportWriteError } from './customer-import/write-errors.js'

const PROPERTIES_URL = 'https://api.hubapi.com/crm/properties/2026-09/contacts'
const RECORDS_URL = 'https://api.hubapi.com/crm/objects/2026-09/contacts'
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

export const hubSpotImportProperties = (raw: unknown) => {
  const results = object(raw)?.results
  if (!Array.isArray(results) || results.length > 1000) {
    throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an invalid property list.')
  }
  const properties = results.filter((raw) => object(raw)?.archived !== true).map((raw): CommsCustomerImportProperty => {
    const property = object(raw)
    const metadata = object(property?.modificationMetadata)
    const key = property?.name
    const providerType = typeof property?.type === 'string' ? property.type : 'unsupported'
    const type = key === 'email' ? 'email' : key === 'phone' || key === 'mobilephone' ? 'phone'
      : providerType === 'string' ? 'text' : providerType === 'enumeration' ? 'enum'
        : ['number', 'date', 'datetime', 'bool'].includes(providerType) ? providerType === 'bool' ? 'boolean' : providerType
          : 'unsupported'
    const parsed = CommsCustomerImportPropertySchema.safeParse({
      key, label: property?.label, providerType, type,
      fingerprint: createHash('sha256').update(JSON.stringify({ type, fieldType: property?.fieldType,
        options: property?.options, calculated: property?.calculated, external: property?.externalOptions, metadata,
        validation: property?.validation })).digest('hex'),
      writable: metadata?.readOnlyValue !== true && property?.calculated !== true
        && property?.externalOptions !== true && type !== 'unsupported',
      required: key === 'firstname', hasDefault: false,
      multi: property?.fieldType === 'checkbox',
      identity: key === 'email' ? 'email' : key === 'phone' || key === 'mobilephone' ? 'phone' : null,
      isName: key === 'firstname',
      options: Array.isArray(property?.options) ? property.options.filter((entry) => object(entry)?.hidden !== true)
        .map((entry) => ({ value: object(entry)?.value, label: object(entry)?.label })) : [],
    })
    if (!parsed.success) throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned unsupported property metadata.')
    return parsed.data
  })
  if (!properties.some((property) => property.isName && property.writable)) {
    throw new CustomerProviderError('UNAVAILABLE', 'HubSpot has no writable contact name property.')
  }
  return { properties, schemaHash: createHash('sha256').update(JSON.stringify(properties)).digest('hex') }
}

export const createHubSpotImportProvider = (input: {
  orgId: string; teamId: string;
  request: (url: URL, method?: string, body?: unknown) => Promise<unknown>
}): CustomerImportProvider => ({
  async readFields(recordId) {
    const live = hubSpotImportProperties(await input.request(new URL(PROPERTIES_URL)))
    const data: Record<string, unknown> = {}
    for (let start = 0; start < live.properties.length; start += 50) {
      const url = new URL(`${RECORDS_URL}/${encodeURIComponent(recordId)}`)
      url.searchParams.set('properties', live.properties.slice(start, start + 50).map((property) => property.key).join(','))
      const record = object(await input.request(url))
      if (!record || record.archived === true) throw new CustomerProviderError('UNAUTHORIZED', 'This CRM record is unavailable.')
      Object.assign(data, object(record.properties) ?? {})
    }
    return projectCustomerFields(live.properties, data)
  },
  async properties() { return hubSpotImportProperties(await input.request(new URL(PROPERTIES_URL))) },
  async defineTextProperty({ key, label }) {
    let groups: unknown
    try { groups = object(await input.request(new URL(`${PROPERTIES_URL}/groups`)))?.results } catch (error) {
      return error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED'
        ? { state: 'denied', code: 'CRM_PROPERTY_DENIED' }
        : { state: 'blocked', code: 'CRM_PROPERTY_UNAVAILABLE' }
    }
    const group = Array.isArray(groups) ? groups.map(object).find((entry) =>
      typeof entry?.name === 'string' && entry.archived !== true)?.name : undefined
    if (typeof group !== 'string') return { state: 'blocked', code: 'CRM_PROPERTY_UNAVAILABLE' }
    try {
      const property = object(await input.request(new URL(PROPERTIES_URL), 'POST', {
        name: key, label, type: 'string', fieldType: 'text', groupName: group,
        description: 'Text property explicitly created by a person importing Clients in Nessie.',
      }))
      if (property?.name !== key || property?.type !== 'string') {
        throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot did not confirm the new text property.')
      }
      return { state: 'done' }
    } catch (error) {
      if (error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED') {
        return { state: 'denied', code: 'CRM_PROPERTY_DENIED' }
      }
      throw error
    }
  },
  async createRecord({ values }) {
    try {
      const properties = Object.fromEntries(Object.entries(values).map(([key, value]) =>
        [key, Array.isArray(value) ? value.join(';') : String(value)]))
      const result = object(await input.request(new URL(RECORDS_URL), 'POST', { associations: [], properties }))
      if (typeof result?.id !== 'string' || !result.id) {
        throw new CustomerImportWriteError(false, 'WRITE_UNCERTAIN')
      }
      return { provider: 'hubspot', orgId: input.orgId, teamId: input.teamId, recordId: result.id }
    } catch (error) {
      if (error instanceof CustomerImportWriteError) throw error
      const status = object(error)?.upstreamStatus
      const definite = typeof status === 'number' && status >= 400 && status < 500
      // A 429 is HubSpot's "not now": definite, but nothing about the person.
      const refusal = !definite ? null : status === 401 || status === 403 ? 'denied'
        : status === 400 || status === 422 ? 'invalid' : null
      throw new CustomerImportWriteError(definite,
        definite ? status === 409 ? 'CRM_DUPLICATE' : 'CRM_CREATE_REFUSED' : 'WRITE_UNCERTAIN', refusal)
    }
  },
})
