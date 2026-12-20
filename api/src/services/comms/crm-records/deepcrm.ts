import {
  CrmBulkTaskSchema,
  CrmRecordSchema,
  clientJsonForm,
  ClientCurrencySchema,
  ClientRecordReferenceSchema,
  type ClientProfileMapping,
  type CrmObjectIdentity,
  type CrmRelationIdentity,
  type CrmField,
  type CrmFieldDefinition,
} from '@nessie/schemas'
import { z } from 'zod'
import type { DeepCrmHumanCall } from '@nessie/mcp-manage'
import { CrmRecordError, schemaFingerprint, type CrmRecordProvider } from './provider.js'

import { deepCrmPayload as payload, deepCrmMutation, deepCrmCreateAdmission } from './deepcrm-transport.js'
import { clientOpeningHoursJsonSchema, openingHoursJsonSchemaMatches } from './profile-definitions.js'
import { CustomerProviderError } from '@nessie/team-admin'

const Attribute = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string().default(''),
  type: z.string(),
  config: z.record(z.unknown()).default({}),
  is_multi: z.boolean().default(false),
  is_required: z.boolean().default(false),
  is_unique: z.boolean().default(false),
  is_system: z.boolean().default(false),
  group: z.string().nullable().optional(),
  value_source: z.string(),
  archived_at: z.string().nullable(),
  default_value: z.unknown().optional(),
})
const ObjectSchema = z.object({
  id: z.string(),
  slug: z.string(),
  primary_attribute: z.string().nullable(),
  attribute_groups: z.array(z.object({ slug: z.string(), name: z.string() })).default([]),
  archived_at: z.string().nullable(),
  attributes: z.array(Attribute),
})
const Record = z.object({
  id: z.string(),
  object_type: z.string(),
  display_name: z.string(),
  version: z.number().int().positive(),
  data: z.record(z.unknown()),
  redacted_attributes: z.array(z.string()),
  deleted_at: z.string().datetime({ offset: true }).nullable().optional(),
})
const Page = z.object({ records: z.array(Record), next_cursor: z.string().nullable() })
const Options = z.array(
  z.object({ id: z.string(), label: z.string(), archived: z.boolean().optional() }).passthrough(),
)
const TYPES: Readonly<Record<string, CrmField['type']>> = {
  text: 'text',
  rich_text: 'unsupported',
  personal_name: 'personal_name',
  location: 'location',
  currency: 'currency',
  json: 'json',
  record_reference: 'reference',
  registry_id: 'text',
  number: 'number',
  percent: 'number',
  rating: 'number',
  boolean: 'boolean',
  date: 'date',
  datetime: 'datetime',
  email: 'email',
  phone: 'phone',
  url: 'url',
  domain: 'text',
  select: 'select',
  status: 'select',
}
const primaryNameText = (value: unknown): string => {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
  const name = value as { first?: unknown; full?: unknown; last?: unknown }
  if (typeof name.full === 'string' && name.full.trim()) return name.full.trim()
  return [name.first, name.last]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map(part => part.trim()).join(' ')
}
const displayNameFor = (id: string, upstream: string, nameField: string,
  values: Record<string, unknown>, redactedKeys: readonly string[]): string => {
  if (redactedKeys.includes(nameField)) return id
  const primary = nameField ? primaryNameText(values[nameField]) : ''
  return primary && (!upstream.trim() || primary.toLocaleLowerCase() === upstream.trim().toLocaleLowerCase())
    ? primary : upstream
}
const NativeTask = z.object({
  taskId: z.string(),
  status: CrmBulkTaskSchema.shape.status,
  createdAt: z.string(),
  lastUpdatedAt: z.string(),
  pollInterval: z.number().int().positive().optional(),
  statusMessage: z.string().optional(),
}).passthrough()
const BulkTaskCreated = z.object({ task: NativeTask })
/** DeepCRM's SDK Task, as the Clients contract names it. */
export const deepCrmBulkTask = (raw: unknown) => {
  const task = NativeTask.parse(raw)
  return CrmBulkTaskSchema.parse({ taskId: task.taskId, status: task.status, createdAt: task.createdAt,
    lastUpdatedAt: task.lastUpdatedAt, ...(task.pollInterval ? { pollIntervalMs: task.pollInterval } : {}),
    ...(task.statusMessage ? { statusMessage: task.statusMessage } : {}) })
}
export const createDeepCrmRecordProvider = (input: {
  objectType: string
  call: DeepCrmHumanCall
  protectedFields: string[]
  requirePrimary?: boolean
  presentations?: ClientProfileMapping['presentations']
  protectedRelations?: string[]
  catalog?: () => Promise<{ objects: CrmObjectIdentity[]; relations: CrmRelationIdentity[] }>
}): CrmRecordProvider => {
  const mutate = deepCrmMutation(input.call)
  const loadSchema = async () => {
    const result = await input.call('crm_schema_get', { object_type: input.objectType })
    const object = ObjectSchema.parse(payload(result))
    if (
      object.slug !== input.objectType ||
      object.archived_at ||
      ((input.requirePrimary ?? true) && !object.primary_attribute)
    ) {
      throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE')
    }
    const catalog = input.catalog ? await input.catalog() : { objects: [], relations: [] }
    const attributes = object.attributes.filter((attribute) => !attribute.archived_at)
    const fields: CrmField[] = attributes.map((attribute) => {
      const presentation = input.presentations?.find(
        (item) => item.objectId === object.id && item.fieldKey === attribute.slug,
      )
      const type =
        attribute.type === 'json' &&
        presentation?.type === 'hours' &&
        openingHoursJsonSchemaMatches(attribute.config.schema)
          ? 'hours'
          : (TYPES[attribute.type] ?? 'unsupported')
      const targets = Array.isArray(attribute.config.objectTypes)
        ? catalog.objects.filter((item) =>
            (attribute.config.objectTypes as unknown[]).includes(item.key),
          )
        : []
      const relation = catalog.relations.find(
        (item) =>
          item.key === (attribute.config.relationTypeSlug ?? `${object.slug}_${attribute.slug}`),
      )
      const options = ['select', 'status'].includes(attribute.type)
        ? Options.parse(attribute.config.options ?? [])
            .filter((option) => !option.archived)
            .map((option) => ({ value: option.id, label: option.label,
              ...(typeof option.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(option.color)
                ? { color: option.color } : {}) }))
        : []
      return {
        key: attribute.slug,
        label: attribute.name,
        description: attribute.description,
        type,
        multiple: attribute.is_multi,
        required: attribute.is_required,
        readOnly:
          attribute.value_source !== 'stored' ||
          type === 'unsupported' ||
          (type === 'json' && !clientJsonForm(attribute.config.schema)) ||
          (type === 'reference' &&
            (!targets.length ||
              input.protectedRelations?.includes(relation?.id ?? '') ||
              relation?.key === 'person_works_at')),
        custom: !attribute.is_system,
        archivable:
          !attribute.is_system &&
          !input.protectedFields.includes(attribute.slug) &&
          attribute.slug !== object.primary_attribute,
        options,
        hasDefault: attribute.default_value !== undefined,
        config: {
          ...attribute.config,
          nativeType: attribute.type,
          nativeWritable: attribute.value_source === 'stored',
          // The Company field stays protected; explicit native employment links are editable.
          nativeRelationWritable: type === 'reference' && attribute.value_source === 'stored'
            && targets.length > 0 && relation !== undefined && !input.protectedRelations?.includes(relation.id),
          nativeUnique: attribute.is_unique,
        },
        ...(attribute.group
          ? {
              group: attribute.group,
              groupLabel: object.attribute_groups.find((group) => group.slug === attribute.group)
                ?.name,
            }
          : {}),
        ...(type === 'reference'
          ? { targetObjectIds: targets.map((item) => item.id), relationId: relation?.id }
          : {}),
      }
    })
    if (
      object.primary_attribute &&
      !fields.some((field) => field.key === object.primary_attribute)
    ) {
      throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE')
    }
    return {
      objectId: object.id,
      objectType: object.slug,
      nameField: object.primary_attribute ?? '',
      schemaVersion: schemaFingerprint(object),
      fields,
      attributes,
    }
  }
  let pendingSchema: ReturnType<typeof loadSchema> | null = null
  const schema = () => (pendingSchema ??= loadSchema())
  const Linked = z.object({
    related: z.object({ id: z.string(), object_type: z.string(), display_name: z.string() }),
  })
  const Links = z.record(z.array(Linked))
  const record = async (raw: unknown, links?: z.infer<typeof Links>) => {
    const parsed = Record.parse(raw)
    if (parsed.object_type !== input.objectType)
      throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
    const values = { ...parsed.data }
    const redactedKeys = [...parsed.redacted_attributes]
    const current = await schema()
    const catalog = await input.catalog?.()
    for (const attribute of current.attributes.filter((item) => item.type === 'record_reference')) {
      const original = values[attribute.slug]
      if (original == null || redactedKeys.includes(attribute.slug)) continue
      const ids = attribute.is_multi ? original : [original]
      const relationKey = String(
        attribute.config.relationTypeSlug ?? `${input.objectType}_${attribute.slug}`,
      )
      const visible = links?.[relationKey] ?? []
      const references = Array.isArray(ids)
        ? ids.map((id) => {
            const related = visible.find((entry) => entry.related.id === id)?.related
            const object = catalog?.objects.find((item) => item.key === related?.object_type)
            return related && object
              ? { objectId: object.id, recordId: related.id, displayName: related.display_name }
              : null
          })
        : [null]
      if (references.some((item) => !item)) redactedKeys.push(attribute.slug)
      else values[attribute.slug] = attribute.is_multi ? references : references[0]
    }
    for (const key of redactedKeys) delete values[key]
    return CrmRecordSchema.parse({
      id: parsed.id,
      displayName: displayNameFor(parsed.id, parsed.display_name, current.nameField, values, redactedKeys),
      version: String(parsed.version),
      values,
      redactedKeys,
      deletedAt: parsed.deleted_at,
    })
  }
  const data = async (values: Record<string, unknown>) => {
    const current = await schema()
    const catalog = await input.catalog?.()
    const entries: [string, unknown][] = []
    for (const [key, value] of Object.entries(values)) {
      const attribute = current.attributes.find((item) => item.slug === key)
      if (attribute?.type !== 'record_reference' || value === null) {
        entries.push([key, value])
        continue
      }
      const references = (attribute.is_multi ? (value as unknown[]) : [value]).map((item) =>
        ClientRecordReferenceSchema.parse(item),
      )
      for (const reference of references) {
        const target = catalog?.objects.find((item) => item.id === reference.objectId)
        const visible = z.object({ record: Record }).parse(
          payload(
            await input.call('crm_record_get', {
              id: reference.recordId,
            }),
          ),
        ).record
        if (!target || visible.object_type !== target.key || visible.id !== reference.recordId) {
          throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
        }
      }
      entries.push([
        key,
        attribute.is_multi ? references.map((item) => item.recordId) : references[0]?.recordId,
      ])
    }
    return Object.fromEntries(entries)
  }
  const definition = async (field: CrmFieldDefinition) => {
    const config: Record<string, unknown> = {}
    if (field.type === 'select')
      config.options = field.options.map((option) => ({ id: option.value, label: option.label }))
    if (field.type === 'currency') {
      for (const key of ['defaultCurrency', 'fixedCurrency'])
        if (field.config?.[key] !== undefined) {
          config[key] = ClientCurrencySchema.parse(field.config[key])
        }
    }
    if (field.type === 'json') {
      if (!clientJsonForm(field.config?.schema))
        throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
      config.schema = field.config?.schema
    }
    if (field.type === 'hours') config.schema = clientOpeningHoursJsonSchema()
    if (field.type === 'reference') {
      const catalog = await input.catalog?.()
      const targets =
        catalog?.objects.filter((item) => field.targetObjectIds?.includes(item.id)) ?? []
      if (!targets.length || targets.length !== field.targetObjectIds?.length) {
        throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
      }
      config.objectTypes = targets.map((item) => item.key)
    }
    return {
      object_type: input.objectType,
      slug: field.key,
      name: field.label,
      description: field.description,
      type:
        field.type === 'hours'
          ? 'json'
          : field.type === 'reference'
            ? 'record_reference'
            : field.type,
      is_multi: field.multiple,
      ...(Object.keys(config).length ? { config } : {}),
    }
  }
  const assertDefinition = (field: CrmFieldDefinition) => {
    if (
      field.label.length > 120 ||
      field.description.length > 500 ||
      field.options.some(
        (option) => !/^[a-z][a-z0-9_]{1,62}$/.test(option.value) || option.label.length > 120,
      )
    ) {
      throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
    }
  }
  return {
    schema,
    createAdmission: () => deepCrmCreateAdmission(input.call, input.objectType),
    async list({ query, cursor, limit, recordState }) {
      const current = await schema()
      const primary = current.attributes.find((attribute) => attribute.slug === current.nameField)
      if (query && (!primary || primary.is_multi || !['text', 'personal_name'].includes(primary.type)))
        throw new CrmRecordError(409, 'CRM_SEARCH_UNSUPPORTED')
      // Explicit attributes participate in native policy admission and row membership.
      // The global text index can contain names that this viewer cannot read.
      const filter = query ? { attribute: current.nameField, op: 'contains',
        value: primary?.type === 'personal_name' ? { full: query } : query } : undefined
      const page = Page.parse(
        payload(
          await input.call('crm_records_query', {
            object_type: input.objectType,
            record_state: recordState ?? 'active',
            limit,
            ...(cursor ? { cursor } : {}),
            ...(filter ? { filter } : {}),
          }),
        ),
      )
      return {
        records: await Promise.all(page.records.map((item) => {
          if (Boolean(item.deleted_at) !== (recordState === 'deleted'))
            throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
          return record(item)
        })),
        nextCursor: page.next_cursor,
      }
    },
    async get(id, options) {
      const get = async (key: string) =>
        z
          .object({ record: Record, links: Links.optional() })
          .parse(payload(await input.call('crm_record_get', { id: key, include_links: true,
            ...(options?.includeDeleted ? { include_deleted: true } : {}) })))
      let response = await get(id)
      let raw = response.record
      if (raw.id !== id) {
        const actualId = raw.id
        response = await get(actualId)
        raw = response.record
        if (raw.id !== actualId) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
      }
      if (raw.object_type !== input.objectType)
        throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
      if (raw.deleted_at && !options?.includeDeleted) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      await schema()
      return record(raw, response.links)
    },
    async create(values, idempotencyKey) {
      const args = {
        object_type: input.objectType,
        data: await data(values),
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      }
      try { return await mutate('crm_record_create', args) }
      catch (error) {
        if (!idempotencyKey || !(error instanceof CustomerProviderError) || error.code !== 'UNAVAILABLE') throw error
        // Supported native replay reconciles the exact accepted create; it never uses a second key.
        return mutate('crm_record_create', args)
      }
    },
    async update(id, values, version) {
      if (!version || !/^\d+$/.test(version)) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
      return mutate('crm_record_update', {
        id,
        data: await data(values),
        expected_version: Number(version),
      })
    },
    async delete(id, version) {
      if (!/^\d+$/.test(version)) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
      return mutate('crm_record_delete', { id, expected_version: Number(version) })
    },
    async restore(id) { return mutate('crm_record_restore', { id }) },
    async defineField(field) {
      assertDefinition(field)
      if (['textarea', 'decimal'].includes(field.type))
        throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
      return mutate('crm_attribute_define', await definition(field))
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
          ...options.map((option) => ({
            ...option,
            label: field.options.find((item) => item.value === option.id)?.label ?? option.label,
            archived: option.archived === true || !field.options.some((item) => item.value === option.id),
          })),
          ...field.options
            .filter((option) => !options.some((item) => item.id === option.value))
            .map((option, index) => ({
              id: option.value,
              label: option.label,
              ...(existing.type === 'status'
                ? { category: 'neutral', position: options.length + index }
                : {}),
            })),
        ]
      }
      return mutate('crm_attribute_update', {
        object_type: input.objectType,
        attribute: field.key,
        name: field.label,
        description: field.description,
        // A changed active choice set on an attribute whose records hold choices needs DeepCRM's
        // key-recompute backfill; without this opt-in it refuses with SCHEMA_CONFLICT. DeepCRM
        // only queues the backfill when the active set changed and records reference choices.
        ...(optionsChanged ? { config, recompute_keys: true } : {}),
      })
    },
    async archiveField(key) {
      return mutate('crm_attribute_archive', { object_type: input.objectType, attribute: key })
    },
    async bulkUpsert({ matchField, rows, idempotencyKey, reason }) {
      // Rows carry no references (the service refuses them), so values go to DeepCRM as they are.
      const result = await input.call('crm_records_bulk_assert', {
        object_type: input.objectType,
        match_attribute: matchField,
        rows: rows.map((values) => ({ data: values })),
        idempotency_key: idempotencyKey,
        ...(reason ? { reason } : {}),
      })
      if (result.resultType === 'input_required') throw new CrmRecordError(409, 'CRM_BULK_APPROVAL_REQUIRED')
      const refused = z.object({ code: z.string() }).safeParse(result.isError ? result.structuredContent : null)
      if (refused.success && refused.data.code === 'IDEMPOTENCY_MISMATCH')
        throw new CrmRecordError(409, 'CRM_BULK_ATTEMPT_CHANGED')
      if (refused.success && refused.data.code === 'LIMIT_EXCEEDED') throw new CrmRecordError(400, 'CRM_BULK_TOO_LARGE')
      const { task } = BulkTaskCreated.parse(payload(result))
      return deepCrmBulkTask(task)
    },
    continue: mutate,
  }
}
