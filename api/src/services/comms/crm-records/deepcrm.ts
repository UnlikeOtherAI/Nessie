import type { McpToolResult } from '@nessie/mcp-client'
import { CrmRecordSchema, type CrmField, type CrmFieldDefinition } from '@nessie/schemas'
import { z } from 'zod'
import type { DeepCrmHumanCall } from '../deepcrm-human-call.js'
import { CrmRecordError, schemaFingerprint, type CrmProviderMutation, type CrmRecordProvider } from './provider.js'

const Attribute = z.object({
  slug: z.string(), name: z.string(), description: z.string().default(''), type: z.string(),
  config: z.record(z.unknown()).default({}), is_multi: z.boolean().default(false),
  is_required: z.boolean().default(false), is_system: z.boolean().default(false),
  value_source: z.string(), archived_at: z.string().nullable(), default_value: z.unknown().optional(),
})
const ObjectSchema = z.object({ slug: z.string(), primary_attribute: z.string().nullable(),
  archived_at: z.string().nullable(), attributes: z.array(Attribute) })
const Record = z.object({ id: z.string(), object_type: z.string(), display_name: z.string(),
  version: z.number().int().positive(), data: z.record(z.unknown()), redacted_attributes: z.array(z.string()) })
const Page = z.object({ records: z.array(Record), next_cursor: z.string().nullable() })
const Options = z.array(z.object({ id: z.string(), label: z.string(), archived: z.boolean().optional() }).passthrough())
const TYPES: Readonly<Record<string, CrmField['type']>> = {
  text: 'text', rich_text: 'unsupported', personal_name: 'text', number: 'number', percent: 'number',
  rating: 'number', boolean: 'boolean', date: 'date', datetime: 'datetime', email: 'email',
  phone: 'phone', url: 'url', domain: 'text', select: 'select', status: 'select',
}
const payload = (result: McpToolResult): unknown => {
  if (result.isError) {
    const code = z.object({ code: z.string() }).safeParse(result.structuredContent)
    const value = code.success ? code.data.code : ''
    const status = ['NOT_FOUND', 'MERGED'].includes(value) ? 404
      : ['POLICY_DENIED', 'ACCESS_DENIED', 'ROLE_REQUIRED'].includes(value) ? 403
        : ['VERSION_CONFLICT', 'SCHEMA_CONFLICT'].includes(value) ? 409 : 502
    throw new CrmRecordError(status, status === 404 ? 'CRM_RECORD_NOT_FOUND'
      : status === 403 ? 'CRM_UNAUTHORIZED' : status === 409 ? 'CRM_RECORD_CHANGED' : 'CRM_UPSTREAM_ERROR')
  }
  return result.structuredContent
}

export const createDeepCrmRecordProvider = (input: {
  objectType: string; call: DeepCrmHumanCall; protectedFields: string[]
}): CrmRecordProvider => {
  const schema = async () => {
    const result = await input.call('crm_schema_get', { object_type: input.objectType })
    if (result.isError) throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE')
    const object = ObjectSchema.parse(payload(result))
    if (object.slug !== input.objectType || object.archived_at || !object.primary_attribute) {
      throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE')
    }
    const attributes = object.attributes.filter((attribute) => !attribute.archived_at)
    const fields: CrmField[] = attributes.map((attribute) => {
      const type = TYPES[attribute.type] ?? 'unsupported'
      const options = ['select', 'status'].includes(attribute.type)
        ? Options.parse(attribute.config.options ?? []).filter((option) => !option.archived)
          .map((option) => ({ value: option.id, label: option.label })) : []
      return { key: attribute.slug, label: attribute.name, description: attribute.description,
        type, multiple: attribute.is_multi, required: attribute.is_required,
        readOnly: attribute.value_source !== 'stored' || type === 'unsupported', custom: !attribute.is_system,
        archivable: !attribute.is_system && !input.protectedFields.includes(attribute.slug)
          && attribute.slug !== object.primary_attribute,
        options, hasDefault: attribute.default_value !== undefined }
    })
    if (!fields.some((field) => field.key === object.primary_attribute)) {
      throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE')
    }
    return { objectType: object.slug, nameField: object.primary_attribute,
      schemaVersion: schemaFingerprint(object), fields, attributes }
  }
  const record = (raw: unknown, attributes: z.infer<typeof Attribute>[] = []) => {
    const parsed = Record.parse(raw)
    if (parsed.object_type !== input.objectType) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
    const values = Object.fromEntries(Object.entries(parsed.data).map(([key, value]) => {
      if (attributes.find((attribute) => attribute.slug === key)?.type !== 'personal_name') return [key, value]
      const name = (entry: unknown) => {
        const parsed = z.object({ full: z.string().optional(), first: z.string().optional(),
          last: z.string().optional() }).parse(entry)
        return parsed.full ?? [parsed.first, parsed.last].filter(Boolean).join(' ')
      }
      return [key, value === null ? null : Array.isArray(value) ? value.map(name) : name(value)]
    }))
    for (const key of parsed.redacted_attributes) delete values[key]
    return CrmRecordSchema.parse({ id: parsed.id, displayName: parsed.display_name,
      version: String(parsed.version), values, redactedKeys: parsed.redacted_attributes })
  }
  const mutate = async (tool: string, args: Record<string, unknown>, continuation?: Parameters<DeepCrmHumanCall>[2])
    : Promise<CrmProviderMutation> => {
    const result = await input.call(tool, args, continuation)
    if (result.resultType === 'input_required') {
      const request = result.inputRequests?.confirm
      if (!request || Object.keys(result.inputRequests ?? {}).length !== 1) return { state: 'approval_required' }
      const parsed = z.object({ message: z.string(), requestedSchema: z.object({
        type: z.literal('object'), properties: z.object({ confirmed: z.object({ type: z.literal('boolean') }) }).strict(),
        required: z.tuple([z.literal('confirmed')]),
      }) }).safeParse(request.params)
      if (!parsed.success || !result.requestState) {
        return { state: 'approval_required' }
      }
      return { state: 'confirmation', message: parsed.data.message, tool, args, requestState: result.requestState }
    }
    const refused = z.object({ code: z.literal('APPROVAL_REQUIRED') }).safeParse(result.structuredContent)
    if (result.isError && refused.success) return { state: 'approval_required' }
    const value = payload(result)
    if (tool === 'crm_record_create') {
      const created = z.object({ record: Record }).parse(value)
      return { state: 'done', recordId: record(created.record).id }
    }
    return { state: 'done' }
  }
  const data = async (values: Record<string, unknown>) => {
    const current = await schema()
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key,
      current.attributes.find((attribute) => attribute.slug === key)?.type === 'personal_name' && value !== null
        ? Array.isArray(value) ? value.map((entry) => ({ full: entry })) : { full: value } : value]))
  }
  const definition = (field: CrmFieldDefinition) => ({
    object_type: input.objectType, slug: field.key, name: field.label, description: field.description,
    type: field.type === 'textarea' ? 'text' : field.type,
    is_multi: field.multiple, ...(field.type === 'select'
      ? { config: { type: 'select', options: field.options.map((option) => ({ id: option.value,
        label: option.label })) } } : {}),
  })
  const assertDefinition = (field: CrmFieldDefinition) => {
    if (field.label.length > 120 || field.description.length > 500
      || field.options.some((option) => !/^[a-z][a-z0-9_]{1,62}$/.test(option.value) || option.label.length > 120)) {
      throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
    }
  }
  return {
    schema,
    async list({ query, cursor, limit }) {
      const current = await schema()
      const page = Page.parse(payload(await input.call('crm_records_query', {
        object_type: input.objectType, limit, ...(cursor ? { cursor } : {}),
        ...(query ? { filter: { text: query } } : {}),
      })))
      return { records: page.records.map((item) => record(item, current.attributes)), nextCursor: page.next_cursor }
    },
    async get(id) {
      const raw = z.object({ record: Record }).parse(payload(await input.call('crm_record_get', { id }))).record
      if (raw.object_type !== input.objectType) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
      return record(raw, (await schema()).attributes)
    },
    async create(values) { return mutate('crm_record_create', { object_type: input.objectType,
      data: await data(values) }) },
    async update(id, values, version) {
      if (!version || !/^\d+$/.test(version)) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
      return mutate('crm_record_update', { id, data: await data(values), expected_version: Number(version) })
    },
    async defineField(field) {
      assertDefinition(field)
      if (field.type === 'textarea') throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
      return mutate('crm_attribute_define', definition(field))
    },
    async updateField(field, optionsChanged = true) {
      assertDefinition(field)
      const current = await schema()
      const existing = current.attributes.find((attribute) => attribute.slug === field.key)
      if (!existing) throw new CrmRecordError(404, 'CRM_FIELD_NOT_FOUND')
      const config = { ...existing.config }
      if (field.type === 'select' && optionsChanged) {
        const options = Options.parse(config.options ?? [])
        config.options = [
          ...options.map((option) => ({ ...option,
            label: field.options.find((item) => item.value === option.id)?.label ?? option.label,
            archived: option.archived === true })),
          ...field.options.filter((option) => !options.some((item) => item.id === option.value))
            .map((option, index) => ({ id: option.value, label: option.label,
              ...(existing.type === 'status' ? { category: 'neutral', position: options.length + index } : {}) })),
        ]
      }
      return mutate('crm_attribute_update', { object_type: input.objectType, attribute: field.key,
        name: field.label, description: field.description, ...(optionsChanged ? { config } : {}) })
    },
    async archiveField(key) { return mutate('crm_attribute_archive', { object_type: input.objectType,
      attribute: key }) },
    continue: mutate,
  }
}
