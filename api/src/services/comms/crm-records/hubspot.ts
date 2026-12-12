import { safeFetch } from '@nessie/runtime'
import {
  CrmRecordSchema,
  isLifecycleField,
  type CrmField,
  type CrmFieldDefinition,
  type ClientProfileMapping,
} from '@nessie/schemas'
import { z } from 'zod'
import { HUBSPOT_API_VERSION, requestHubSpot } from '@nessie/team-admin'
import { CrmRecordError, schemaFingerprint, type CrmRecordProvider } from './provider.js'

const Property = z
  .object({
    name: z.string(),
    label: z.string(),
    description: z.string().default(''),
    type: z.string(),
    fieldType: z.string(),
    groupName: z.string(),
    hubspotDefined: z.boolean().optional(),
    calculated: z.boolean().optional(),
    archived: z.boolean().optional(),
    modificationMetadata: z
      .object({ readOnlyValue: z.boolean().optional(), readOnlyDefinition: z.boolean().optional(),
        readOnlyOptions: z.boolean().optional() })
      .optional(),
    options: z
      .array(z.object({ value: z.string(), label: z.string(), hidden: z.boolean().optional() }).passthrough())
      .default([]),
  })
  .passthrough()
const Record = z.object({
  id: z.string(),
  properties: z.record(z.string().nullable()),
  updatedAt: z.string().optional(),
  archived: z.boolean().optional(),
})
const TYPES: Readonly<Record<string, CrmField['type']>> = {
  string: 'text',
  number: 'number',
  bool: 'boolean',
  date: 'date',
  datetime: 'datetime',
  enumeration: 'select',
}
const PROTECTED = ['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'name', 'domain']

export const createHubSpotRecordProvider = (input: {
  objectId: string
  objectType: string
  nameField: string
  requiredProperties?: string[]
  accessToken: string
  fetchImpl?: typeof safeFetch
  mapping?: ClientProfileMapping | null
  referenceFields?: CrmField[]
  profileRequired?: string[]
  readReferences?: (id: string, field: CrmField) => Promise<unknown>
  updateAssociations?: (id: string, values: Record<string, unknown>) => Promise<void>
  createAssociations?: (values: Record<string, unknown>) => Promise<unknown[]>
}): CrmRecordProvider & { summary(id: string): Promise<ReturnType<typeof CrmRecordSchema.parse>> } => {
  const objectType = input.objectType
  const objectUrl = `https://api.hubapi.com/crm/objects/${HUBSPOT_API_VERSION}/${encodeURIComponent(input.objectId)}`
  const propertyUrl = `https://api.hubapi.com/crm/properties/${HUBSPOT_API_VERSION}/${encodeURIComponent(input.objectId)}`
  const request = (url: URL, method = 'GET', body?: unknown) =>
    requestHubSpot({
      url,
      method,
      body,
      accessToken: input.accessToken,
      fetchImpl: input.fetchImpl ?? safeFetch,
    })
  const schema = async () => {
    const response = z.object({ results: z.array(Property) }).parse(await request(new URL(propertyUrl)))
    const properties = response.results.filter((property) => !property.archived)
    const fields: CrmField[] = properties.map((property) => {
      const presentation = input.mapping?.presentations.find(
        (item) =>
          item.objectId === input.objectId && item.fieldKey === property.name && property.type === 'string',
      )
      const type = ['file', 'html'].includes(property.fieldType)
        ? 'unsupported'
        : (presentation?.type ??
          (property.name === 'email'
            ? 'email'
            : property.fieldType === 'phonenumber' || ['phone', 'mobilephone'].includes(property.name)
              ? 'phone'
              : property.fieldType === 'textarea'
                ? 'textarea'
                : (TYPES[property.type] ?? 'unsupported')))
      return {
        key: property.name,
        label: property.label,
        description: property.description,
        type,
        multiple: presentation?.multiple ?? property.fieldType === 'checkbox',
        group: property.groupName,
        profileRequired: input.profileRequired?.includes(property.name) === true,
        required:
          property.name === input.nameField || input.requiredProperties?.includes(property.name) === true,
        readOnly:
          property.calculated === true ||
          property.fieldType === 'calculation_equation' ||
          property.modificationMetadata?.readOnlyValue === true ||
          type === 'unsupported',
        custom: property.hubspotDefined !== true,
        archivable:
          property.hubspotDefined !== true &&
          property.modificationMetadata?.readOnlyDefinition !== true &&
          !PROTECTED.includes(property.name),
        config: { optionsEditable: (property.modificationMetadata?.readOnlyOptions
          ?? property.modificationMetadata?.readOnlyDefinition) !== true },
        options: property.options
          .filter((option) => !option.hidden)
          .map((option) => ({ value: option.value, label: option.label })),
        hasDefault: false,
      }
    })
    fields.push(...(input.referenceFields ?? []))
    return {
      objectId: input.objectId,
      objectType,
      nameField: input.nameField,
      schemaVersion: schemaFingerprint({ properties, fields }),
      fields,
      properties,
    }
  }
  const record = (raw: unknown) => {
    const parsed = Record.parse(raw)
    if (parsed.archived) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
    const displayName =
      input.objectId === '0-1'
        ? [parsed.properties.firstname, parsed.properties.lastname].filter(Boolean).join(' ')
        : parsed.properties[input.nameField]
    return CrmRecordSchema.parse({
      id: parsed.id,
      displayName: displayName || parsed.id,
      version: parsed.updatedAt ?? null,
      values: parsed.properties,
      redactedKeys: [],
    })
  }
  const propertyValues = async (values: Record<string, unknown>) => {
    const current = await schema()
    return Object.fromEntries(
      Object.entries(values)
        .filter(([key]) => !input.referenceFields?.some((field) => field.key === key))
        .map(([key, value]) => {
          const field = current.fields.find((item) => item.key === key)
          const encoded =
            field &&
            (['personal_name', 'location', 'currency', 'hours', 'json'].includes(field.type) ||
              (field.multiple && field.type !== 'select'))
          return [
            key,
            value === null
              ? ''
              : encoded
                ? JSON.stringify(value)
                : Array.isArray(value)
                  ? value.join(';')
                  : String(value),
          ]
        }),
    )
  }
  const summary = async (id: string) => {
    const url = new URL(`${objectUrl}/${encodeURIComponent(id)}`)
    url.searchParams.set('properties', input.objectId === '0-1' ? 'firstname,lastname' : input.nameField)
    const raw = await request(url)
    if (!raw) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
    return record(raw)
  }
  const fieldShape = (field: CrmFieldDefinition, optionsChanged = true) => ({
    label: field.label,
    description: field.description,
    ...(field.type === 'select' && optionsChanged
      ? {
          options: field.options.map((option, index) => ({
            value: option.value,
            label: option.label,
            displayOrder: index,
            hidden: false,
          })),
        }
      : {}),
  })
  return {
    schema,
    summary,
    async list({ query, cursor, limit }) {
      const url = new URL(query ? `${objectUrl}/search` : objectUrl)
      const properties =
        input.objectId === '0-1' ? ['firstname', 'lastname'] : [input.nameField].filter(Boolean)
      let response: unknown
      if (query)
        response = await request(url, 'POST', {
          query,
          limit,
          properties,
          ...(cursor ? { after: cursor } : {}),
        })
      else {
        url.searchParams.set('limit', String(limit))
        url.searchParams.set('properties', properties.join(','))
        if (cursor) url.searchParams.set('after', cursor)
        response = await request(url)
      }
      const page = z
        .object({
          results: z.array(Record),
          paging: z
            .object({
              next: z.object({ after: z.union([z.string(), z.number()]) }).optional(),
            })
            .optional(),
        })
        .parse(response)
      return {
        records: page.results.filter((item) => !item.archived).map(record),
        nextCursor: page.paging?.next ? String(page.paging.next.after) : null,
      }
    },
    async get(id) {
      const current = await schema()
      // A portal can have hundreds of properties; keep them out of the URL.
      const response = await request(new URL(`${objectUrl}/batch/read`), 'POST', {
        inputs: [{ id }],
        properties: current.properties.map((property) => property.name),
      })
      const value = z
        .object({ results: z.array(Record) })
        .parse(response)
        .results.find((item) => item.id === id)
      if (!value) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
      const found = record(value)
      for (const field of current.fields) {
        if (field.type === 'reference' && input.readReferences) {
          try {
            found.values[field.key] = await input.readReferences(id, field)
          } catch {
            delete found.values[field.key]
            found.redactedKeys.push(field.key)
          }
          continue
        }
        const value = found.values[field.key]
        if (value === '' || value === null || value === undefined) {
          found.values[field.key] = null
          continue
        }
        if (
          ['personal_name', 'location', 'currency', 'hours', 'json'].includes(field.type) ||
          (field.multiple && field.type !== 'select')
        ) {
          try {
            found.values[field.key] = JSON.parse(String(value)) as unknown
          } catch {
            /* Preserve malformed native values for the read-only renderer. */
          }
        } else if (field.multiple && typeof value === 'string') found.values[field.key] = value.split(';')
        else if (field.type === 'number') {
          const numeric = Number(value)
          if (Number.isFinite(numeric) && String(numeric) === String(value)) found.values[field.key] = numeric
        } else if (field.type === 'boolean') found.values[field.key] = value === 'true'
        else if (
          ['date', 'datetime'].includes(field.type) &&
          typeof value === 'string' &&
          /^\d+$/.test(value)
        ) {
          const date = new Date(Number(value))
          if (!Number.isFinite(date.getTime())) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
          found.values[field.key] =
            field.type === 'date' ? date.toISOString().slice(0, 10) : date.toISOString()
        }
      }
      return found
    },
    async create(values) {
      const created = record(
        await request(new URL(objectUrl), 'POST', {
          properties: await propertyValues(values),
          ...(input.createAssociations ? { associations: await input.createAssociations(values) } : {}),
        }),
      )
      return { state: 'done', recordId: created.id }
    },
    async update(id, values) {
      if (input.updateAssociations) await input.updateAssociations(id, values)
      const properties = await propertyValues(values)
      if (Object.keys(properties).length)
        await request(new URL(`${objectUrl}/${encodeURIComponent(id)}`), 'PATCH', { properties })
      return { state: 'done' }
    },
    async defineField(field) {
      if (
        field.type === 'reference' ||
        field.type === 'json' ||
        (field.multiple && ['number', 'boolean', 'date', 'datetime', 'hours'].includes(field.type))
      ) {
        throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
      }
      const groups = z
        .object({ results: z.array(z.object({ name: z.string() })) })
        .parse(await request(new URL(`${propertyUrl}/groups`)))
      const groupName =
        groups.results.find(
          (group) =>
            group.name ===
            `${input.objectId === '0-1' ? 'contact' : input.objectId === '0-2' ? 'company' : objectType}information`,
        )?.name ?? groups.results[0]?.name
      if (!groupName) throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE')
      const type =
        field.type === 'select'
          ? 'enumeration'
          : field.type === 'boolean'
            ? 'bool'
            : ['number', 'date', 'datetime'].includes(field.type)
              ? field.type
              : 'string'
      const fieldType =
        field.type === 'select'
          ? field.multiple
            ? 'checkbox'
            : 'select'
          : field.type === 'boolean'
            ? 'booleancheckbox'
            : field.type === 'textarea'
              ? 'textarea'
              : ['date', 'datetime'].includes(field.type)
                ? 'date'
                : field.type === 'number'
                  ? 'number'
                  : field.type === 'phone'
                    ? 'phonenumber'
                    : 'text'
      await request(new URL(propertyUrl), 'POST', {
        name: field.key,
        groupName,
        type,
        fieldType,
        ...fieldShape(field),
      })
      return { state: 'done' }
    },
    async updateField(field, optionsChanged = true) {
      // Lifecycle edits change choices, never the protected property's definition.
      if (isLifecycleField(field.key) && !optionsChanged) return { state: 'done' }
      const current = await schema()
      const property = current.properties.find((item) => item.name === field.key)
      if (!property) throw new CrmRecordError(404, 'CRM_FIELD_NOT_FOUND')
      const shape: Record<string, unknown> = isLifecycleField(field.key) ? {} : fieldShape(field, optionsChanged)
      if (field.type === 'select' && optionsChanged) {
        const options = property.options.map((option) => ({
          ...option,
          label: field.options.find((item) => item.value === option.value)?.label ?? option.label,
          hidden: option.hidden === true || !field.options.some((item) => item.value === option.value),
        }))
        shape.options = [
          ...options,
          ...field.options
            .map((option, index) => ({ value: option.value, label: option.label, displayOrder: index, hidden: false }))
            .filter((option) => !options.some((item) => item.value === option.value)),
        ]
      }
      await request(new URL(`${propertyUrl}/${encodeURIComponent(field.key)}`), 'PATCH', shape)
      return { state: 'done' }
    },
    async delete() { throw new CrmRecordError(403, 'CRM_PROVIDER_UNSUPPORTED') },
    async restore() { throw new CrmRecordError(403, 'CRM_PROVIDER_UNSUPPORTED') },
    async archiveField(key) {
      await request(new URL(`${propertyUrl}/${encodeURIComponent(key)}`), 'DELETE')
      return { state: 'done' }
    },
  }
}
