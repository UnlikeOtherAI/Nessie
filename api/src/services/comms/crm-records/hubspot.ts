import { safeFetch } from '@nessie/runtime'
import { CrmRecordSchema, type CrmField, type CrmFieldDefinition, type CrmRecordKind } from '@nessie/schemas'
import { z } from 'zod'
import { HUBSPOT_API_VERSION, requestHubSpot } from '../hubspot-request.js'
import { CrmRecordError, schemaFingerprint, type CrmRecordProvider } from './provider.js'

const Property = z.object({ name: z.string(), label: z.string(), description: z.string().default(''),
  type: z.string(), fieldType: z.string(), groupName: z.string(), hubspotDefined: z.boolean().optional(),
  calculated: z.boolean().optional(), archived: z.boolean().optional(),
  modificationMetadata: z.object({ readOnlyValue: z.boolean().optional(),
    readOnlyDefinition: z.boolean().optional() }).optional(),
  options: z.array(z.object({ value: z.string(), label: z.string(),
    hidden: z.boolean().optional() }).passthrough()).default([]),
}).passthrough()
const Record = z.object({ id: z.string(), properties: z.record(z.string().nullable()),
  updatedAt: z.string().optional(), archived: z.boolean().optional() })
const KIND = { contacts: 'contacts', businesses: 'companies' } as const
const TYPES: Readonly<Record<string, CrmField['type']>> = {
  string: 'text', number: 'number', bool: 'boolean', date: 'date', datetime: 'datetime', enumeration: 'select',
}
const PROTECTED = ['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'name', 'domain']

export const createHubSpotRecordProvider = (input: {
  kind: CrmRecordKind; accessToken: string; fetchImpl?: typeof safeFetch
}): CrmRecordProvider => {
  const objectType = KIND[input.kind]
  const objectUrl = `https://api.hubapi.com/crm/objects/${HUBSPOT_API_VERSION}/${objectType}`
  const propertyUrl = `https://api.hubapi.com/crm/properties/${HUBSPOT_API_VERSION}/${objectType}`
  const request = (url: URL, method = 'GET', body?: unknown) => requestHubSpot({
    url, method, body, accessToken: input.accessToken, fetchImpl: input.fetchImpl ?? safeFetch,
  })
  const schema = async () => {
    const response = z.object({ results: z.array(Property) }).parse(await request(new URL(propertyUrl)))
    const properties = response.results.filter((property) => !property.archived)
    const fields: CrmField[] = properties.map((property) => {
      const type = ['file', 'html'].includes(property.fieldType) ? 'unsupported' : property.name === 'email' ? 'email'
        : property.fieldType === 'phonenumber' || ['phone', 'mobilephone'].includes(property.name) ? 'phone'
          : property.fieldType === 'textarea' ? 'textarea' : TYPES[property.type] ?? 'unsupported'
      return { key: property.name, label: property.label, description: property.description, type,
        multiple: property.fieldType === 'checkbox',
          required: property.name === (input.kind === 'contacts' ? 'firstname' : 'name'),
        readOnly: property.calculated === true || property.fieldType === 'calculation_equation'
          || property.modificationMetadata?.readOnlyValue === true
          || type === 'unsupported',
        custom: property.hubspotDefined !== true,
        archivable: property.hubspotDefined !== true && property.modificationMetadata?.readOnlyDefinition !== true
          && !PROTECTED.includes(property.name),
        options: property.options.filter((option) => !option.hidden)
          .map((option) => ({ value: option.value, label: option.label })), hasDefault: false }
    })
    return { objectType, nameField: input.kind === 'contacts' ? 'firstname' : 'name',
      schemaVersion: schemaFingerprint(properties), fields, properties }
  }
  const record = (raw: unknown) => {
    const parsed = Record.parse(raw)
    if (parsed.archived) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
    const displayName = input.kind === 'contacts'
      ? [parsed.properties.firstname, parsed.properties.lastname].filter(Boolean).join(' ') : parsed.properties.name
    return CrmRecordSchema.parse({ id: parsed.id, displayName: displayName || parsed.id,
      version: parsed.updatedAt ?? null, values: parsed.properties, redactedKeys: [] })
  }
  const propertyValues = (values: Record<string, unknown>) => Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value === null ? ''
      : Array.isArray(value) ? value.join(';') : String(value)]),
  )
  const fieldShape = (field: CrmFieldDefinition, optionsChanged = true) => ({
    label: field.label, description: field.description,
    ...(field.type === 'select' && optionsChanged ? { options: field.options.map((option, index) => ({
      value: option.value, label: option.label, displayOrder: index, hidden: false,
    })) } : {}),
  })
  return {
    schema,
    async list({ query, cursor, limit }) {
      const url = new URL(query ? `${objectUrl}/search` : objectUrl)
      const properties = input.kind === 'contacts' ? ['firstname', 'lastname'] : ['name', 'domain']
      let response: unknown
      if (query) response = await request(url, 'POST', { query, limit, properties,
        ...(cursor ? { after: cursor } : {}) })
      else {
        url.searchParams.set('limit', String(limit)); url.searchParams.set('properties', properties.join(','))
        if (cursor) url.searchParams.set('after', cursor)
        response = await request(url)
      }
      const page = z.object({ results: z.array(Record), paging: z.object({
        next: z.object({ after: z.union([z.string(), z.number()]) }).optional(),
      }).optional() }).parse(response)
      return { records: page.results.filter((item) => !item.archived).map(record),
        nextCursor: page.paging?.next ? String(page.paging.next.after) : null }
    },
    async get(id) {
      const current = await schema()
      // A portal can have hundreds of properties; keep them out of the URL.
      const response = await request(new URL(`${objectUrl}/batch/read`), 'POST', {
        inputs: [{ id }], properties: current.fields.map((field) => field.key),
      })
      const value = z.object({ results: z.array(Record) }).parse(response).results.find((item) => item.id === id)
      if (!value) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
      const found = record(value)
      for (const field of current.fields) {
        const value = found.values[field.key]
        if (value === '' || value === null || value === undefined) { found.values[field.key] = null; continue }
        if (field.multiple && typeof value === 'string') found.values[field.key] = value.split(';')
        else if (field.type === 'number') found.values[field.key] = Number(value)
        else if (field.type === 'boolean') found.values[field.key] = value === 'true'
        else if (['date', 'datetime'].includes(field.type) && typeof value === 'string' && /^\d+$/.test(value)) {
          const date = new Date(Number(value))
          if (!Number.isFinite(date.getTime())) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
          found.values[field.key] = date.toISOString()
        }
      }
      return found
    },
    async create(values) {
      const created = record(await request(new URL(objectUrl), 'POST', { properties: propertyValues(values) }))
      return { state: 'done', recordId: created.id }
    },
    async update(id, values) {
      await request(new URL(`${objectUrl}/${encodeURIComponent(id)}`), 'PATCH', { properties: propertyValues(values) })
      return { state: 'done' }
    },
    async defineField(field) {
      if (['email', 'url'].includes(field.type) || (field.multiple && field.type !== 'select')) {
        throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
      }
      const groups = z.object({ results: z.array(z.object({ name: z.string() })) })
        .parse(await request(new URL(`${propertyUrl}/groups`)))
      const groupName = groups.results.find((group) => group.name === `${objectType === 'contacts' ? 'contact' : 'company'}information`)
        ?.name ?? groups.results[0]?.name
      if (!groupName) throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE')
      const type = field.type === 'select' ? 'enumeration' : field.type === 'boolean' ? 'bool'
        : ['number', 'date', 'datetime'].includes(field.type) ? field.type : 'string'
      const fieldType = field.type === 'select' ? field.multiple ? 'checkbox' : 'select'
        : field.type === 'boolean' ? 'booleancheckbox' : field.type === 'textarea' ? 'textarea'
          : ['date', 'datetime'].includes(field.type) ? 'date' : field.type === 'number' ? 'number'
            : field.type === 'phone' ? 'phonenumber' : 'text'
      await request(new URL(propertyUrl), 'POST', { name: field.key, groupName, type, fieldType, ...fieldShape(field) })
      return { state: 'done' }
    },
    async updateField(field, optionsChanged = true) {
      const current = await schema()
      const property = current.properties.find((item) => item.name === field.key)
      if (!property) throw new CrmRecordError(404, 'CRM_FIELD_NOT_FOUND')
      const shape: Record<string, unknown> = fieldShape(field, optionsChanged)
      if (field.type === 'select' && optionsChanged) {
        const options = property.options.map((option) => ({ ...option,
          label: field.options.find((item) => item.value === option.value)?.label ?? option.label,
          hidden: option.hidden === true,
        }))
        shape.options = [...options, ...field.options.map((option, index) => ({ ...option, displayOrder: index,
          hidden: false })).filter((option) =>
          !options.some((item) => item.value === option.value))]
      }
      await request(new URL(`${propertyUrl}/${encodeURIComponent(field.key)}`), 'PATCH', shape)
      return { state: 'done' }
    },
    async archiveField(key) {
      await request(new URL(`${propertyUrl}/${encodeURIComponent(key)}`), 'DELETE')
      return { state: 'done' }
    },
  }
}
