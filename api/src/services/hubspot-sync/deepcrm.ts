import type { McpToolResult } from '@nessie/mcp-client'
import { HUBSPOT_SYNC_GROUPS, type HubSpotSyncGroup } from '@nessie/schemas'
import { z } from 'zod'

import { associationTargets, deepCrmRelation } from './relationships.js'
import {
  ACTIVITY_KINDS,
  DeepCrmRecordSchema,
  HubSpotSyncError,
  OBJECT_TYPES,
  REFERENCE_ATTRIBUTE,
  isActivity,
  type SchemaField,
  type SyncProvider,
  type SyncRecord,
} from './protocol.js'

const Attribute = z
  .object({
    slug: z.string(),
    name: z.string(),
    type: z.string(),
    is_multi: z.boolean(),
    is_required: z.boolean(),
    is_unique: z.boolean(),
    value_source: z.string(),
    archived_at: z.string().nullable(),
    config: z.record(z.unknown()).optional(),
  })
  .passthrough()
const Schema = z
  .object({
    attributes: z.array(Attribute),
    relation_types: z.array(
      z.object({
        slug: z.string(),
        direction: z.enum(['from', 'to']),
        other_object_type: z.string().nullable(),
        cardinality: z.string(),
      }),
    ),
  })
  .passthrough()
const Page = z.object({ records: z.array(DeepCrmRecordSchema), next_cursor: z.string().nullable() })
const Links = z.object({
  links: z.array(
    z.object({
      link: z
        .object({ relation_type: z.string(), from_record_id: z.string(), to_record_id: z.string() })
        .passthrough(),
      related: z.object({ id: z.string(), object_type: z.string() }).passthrough(),
    }),
  ),
  next_cursor: z.string().nullable(),
})
const REASON = 'HubSpot sync requested and reviewed in Nessie settings'

export const createDeepCrmSyncProvider = (
  call: (tool: string, args: Record<string, unknown>) => Promise<McpToolResult>,
): SyncProvider => {
  const invoke = async (
    tool: string,
    args: Record<string, unknown>,
    identifierQuery = false,
  ): Promise<unknown> => {
    const result = await call(tool, args)
    if (result.isError) {
      if (
        identifierQuery &&
        z.object({ code: z.literal('VALIDATION_FAILED'), detail: z.literal('invalid_value') })
          .safeParse(result.structuredContent).success
      ) {
        throw new HubSpotSyncError('DEEPCRM_IDENTIFIER_INVALID')
      }
      const code = z.object({ code: z.string().regex(/^[A-Z_]+$/) }).safeParse(result.structuredContent)
      throw new HubSpotSyncError(`DEEPCRM_${code.success ? code.data.code : 'REFUSED'}`)
    }
    return result.structuredContent
  }
  const objectSchema = async (group: HubSpotSyncGroup) =>
    Schema.parse(
      await invoke('crm_schema_get', {
        object_type: OBJECT_TYPES[group],
      }),
    )
  const record = (value: unknown, group: HubSpotSyncGroup): SyncRecord => {
    const parsed = DeepCrmRecordSchema.parse(value)
    if (parsed.object_type !== OBJECT_TYPES[group]) throw new HubSpotSyncError('RECORD_KIND_MISMATCH')
    if (isActivity(group) && parsed.data.kind !== ACTIVITY_KINDS[group])
      throw new HubSpotSyncError('RECORD_KIND_MISMATCH')
    return {
      side: 'deepcrm',
      id: parsed.id,
      label: parsed.display_name,
      values: parsed.data,
      stamp: String(parsed.version),
      visibility: parsed.visibility,
      redacted: parsed.redacted_attributes,
      raw: parsed,
    }
  }
  const query = async (
    group: HubSpotSyncGroup,
    cursor?: string,
    filter?: unknown,
    attributes?: string[],
    identifierQuery = false,
  ) => {
    const kind = isActivity(group) ? { attribute: 'kind', op: 'eq', value: ACTIVITY_KINDS[group] } : null
    const page = Page.parse(
      await invoke(
        'crm_records_query',
        {
          object_type: OBJECT_TYPES[group],
          limit: 25,
          ...(attributes
            ? { attributes: [...new Set([...attributes, ...(isActivity(group) ? ['kind'] : [])])] }
            : {}),
          ...(cursor ? { cursor } : {}),
          ...(filter || kind ? { filter: filter && kind ? { and: [filter, kind] } : (filter ?? kind) } : {}),
        },
        identifierQuery,
      ),
    )
    return { records: page.records.map((raw) => record(raw, group)), nextCursor: page.next_cursor }
  }
  const readLinks = async (id: string) => {
    const entries: z.infer<typeof Links>['links'] = []
    let cursor: string | undefined
    for (let count = 0; count < 20; count += 1) {
      const page = Links.parse(
        await invoke('crm_links_list', {
          record_id: id,
          limit: 100,
          direction: 'both',
          ...(cursor ? { cursor } : {}),
        }),
      )
      entries.push(...page.links)
      if (!page.next_cursor) return entries
      cursor = page.next_cursor
    }
    throw new HubSpotSyncError('ASSOCIATIONS_INCOMPLETE')
  }
  return {
    side: 'deepcrm',
    async schema(group): Promise<SchemaField[]> {
      return (await objectSchema(group)).attributes
        .filter((attr) => !attr.archived_at)
        .map((attr) => ({
          key: attr.slug,
          label: attr.name,
          type: attr.type,
          multi: attr.is_multi,
          required: attr.is_required && attr.default_value === undefined,
          unique: attr.is_unique,
          writable:
            attr.value_source === 'stored' &&
            !['actor_reference', 'record_reference', 'timestamp_system'].includes(attr.type),
          options:
            z
              .array(z.object({ id: z.string(), label: z.string(), archived: z.boolean().optional() }))
              .safeParse(attr.config?.options)
              .data?.filter((option) => !option.archived)
              .map(({ id, label }) => ({ id, label })) ?? [],
        }))
    },
    list: (group, _fields, cursor) => query(group, cursor, undefined, []),
    search: (group, text, fields) => query(group, undefined, { text: text.slice(0, 200) }, fields),
    async find(group, property, value, fields) {
      const schema = await objectSchema(group)
      const attribute = schema.attributes.find((attr) => attr.slug === property && !attr.archived_at)
      if (!attribute) {
        throw new HubSpotSyncError(
          schema.attributes.some((attr) => attr.slug === property)
            ? 'DEEPCRM_ATTRIBUTE_ARCHIVED'
            : 'DEEPCRM_UNKNOWN_ATTRIBUTE',
        )
      }
      const identifier = ['email', 'domain'].includes(attribute.type)
      return query(
        group,
        undefined,
        { attribute: property, op: identifier && attribute.is_multi ? 'contains' : 'eq', value },
        fields,
        identifier,
      )
    },
    async get(group, id) {
      const result = await call('crm_record_get', { id })
      if (
        result.isError &&
        z.object({ code: z.literal('NOT_FOUND') }).safeParse(result.structuredContent).success
      )
        return null
      if (result.isError) throw new HubSpotSyncError('DEEPCRM_REFUSED')
      return record(z.object({ record: DeepCrmRecordSchema }).parse(result.structuredContent).record, group)
    },
    async prepareReference(group) {
      const schema = await objectSchema(group)
      const slug = isActivity(group) ? 'external_ref' : REFERENCE_ATTRIBUTE
      const current = schema.attributes.find((attr) => attr.slug === slug && !attr.archived_at)
      if (
        current &&
        (current.type !== 'text' ||
          !current.is_unique ||
          current.is_multi ||
          current.value_source !== 'stored')
      ) {
        throw new HubSpotSyncError('DEEPCRM_REFERENCE_INCOMPATIBLE')
      }
      if (!current) {
        if (isActivity(group)) throw new HubSpotSyncError('DEEPCRM_ACTIVITY_TEMPLATE_REQUIRED')
        await invoke('crm_attribute_define', {
          object_type: OBJECT_TYPES[group],
          slug,
          name: 'HubSpot sync reference',
          description: 'Portal and object ID for replay-safe HubSpot sync',
          type: 'text',
          is_unique: true,
          is_indexed: true,
          config: { type: 'text', maxLength: 300 },
        })
      }
      if (group === 'notes') {
        const date = schema.attributes.find(
          (attr) => attr.slug === 'hubspot_occurred_at' && !attr.archived_at,
        )
        if (date && (date.type !== 'datetime' || date.is_multi || date.value_source !== 'stored'))
          throw new HubSpotSyncError('DEEPCRM_REFERENCE_INCOMPATIBLE')
        if (!date)
          await invoke('crm_attribute_define', {
            object_type: 'note',
            slug: 'hubspot_occurred_at',
            name: 'HubSpot historical date',
            type: 'datetime',
            config: { type: 'datetime' },
          })
      }
      if (group === 'emails') {
        const metadata = schema.attributes.find(
          (attr) => attr.slug === 'hubspot_email_metadata' && !attr.archived_at,
        )
        if (
          metadata &&
          (metadata.type !== 'json' || metadata.is_multi || metadata.value_source !== 'stored')
        ) {
          throw new HubSpotSyncError('DEEPCRM_EMAIL_METADATA_INCOMPATIBLE')
        }
        if (!metadata)
          await invoke('crm_attribute_define', {
            object_type: 'activity',
            slug: 'hubspot_email_metadata',
            name: 'HubSpot email metadata',
            description: 'Original headers, HTML and attachment IDs; historical data only',
            type: 'json',
            config: { type: 'json' },
          })
      }
    },
    async create(group, values, reference, operationKey, about) {
      let payload: unknown
      if (isActivity(group)) {
        if (about.length === 0) throw new HubSpotSyncError('ACTIVITY_CUSTOMER_REQUIRED')
        if (about.length > 20) throw new HubSpotSyncError('ASSOCIATIONS_INCOMPLETE')
        payload = await invoke('crm_activity_log', {
          kind: ACTIVITY_KINDS[group],
          occurred_at: values.occurred_at,
          ...(values.subject ? { subject: values.subject } : {}),
          ...(values.body ? { body: values.body } : {}),
          ...(values.direction ? { direction: values.direction } : {}),
          about: about.map((association) => association.id),
          external_ref: reference,
          reason: REASON,
          idempotency_key: operationKey,
        })
        const created = record(z.object({ record: DeepCrmRecordSchema }).parse(payload).record, group)
        const extras = Object.fromEntries(
          Object.entries(values).filter(
            ([key]) => !['subject', 'body', 'direction', 'occurred_at'].includes(key),
          ),
        )
        if (Object.keys(extras).length) {
          const updated = await invoke('crm_record_update', {
            id: created.id,
            data: extras,
            expected_version: Number(created.stamp),
            reason: REASON,
            idempotency_key: `${operationKey}:metadata`,
          })
          return record(z.object({ record: DeepCrmRecordSchema }).parse(updated).record, group)
        }
        return created
      }
      const schema = await objectSchema(group)
      const links = about.map((association) => {
        const relation = deepCrmRelation(group, association.group)
        if (
          !relation ||
          !schema.relation_types.some((entry) => entry.slug === relation && entry.direction === 'from')
        ) {
          throw new HubSpotSyncError('RELATION_MAPPING_REQUIRED')
        }
        return { relation_type: relation, to_record_id: association.id }
      })
      for (const relation of schema.relation_types.filter((entry) => entry.cardinality !== 'many_to_many')) {
        if (links.filter((link) => link.relation_type === relation.slug).length > 1)
          throw new HubSpotSyncError('RELATION_CONFLICT')
      }
      payload = await invoke('crm_record_assert', {
        object_type: OBJECT_TYPES[group],
        match_attribute: REFERENCE_ATTRIBUTE,
        data: { ...values, [REFERENCE_ATTRIBUTE]: reference },
        links,
        reason: REASON,
        idempotency_key: operationKey,
      })
      return record(z.object({ record: DeepCrmRecordSchema }).parse(payload).record, group)
    },
    async update(group, current, values, operationKey) {
      const result = await invoke('crm_record_update', {
        id: current.id,
        data: values,
        expected_version: Number(current.stamp),
        reason: REASON,
        idempotency_key: operationKey,
      })
      return record(z.object({ record: DeepCrmRecordSchema }).parse(result).record, group)
    },
    async associations(sourceGroup, id) {
      return (await readLinks(id)).flatMap(({ related }) => {
        const group = HUBSPOT_SYNC_GROUPS.find(
          (candidate) => OBJECT_TYPES[candidate] === related.object_type && !isActivity(candidate),
        )
        return group && associationTargets(sourceGroup).includes(group) ? [{ group, id: related.id }] : []
      })
    },
    async link(from, to) {
      const schema = await objectSchema(from.group)
      const relation = schema.relation_types.find(
        (rel) => rel.direction === 'from' && rel.slug === deepCrmRelation(from.group, to.group),
      )
      if (!relation) throw new HubSpotSyncError('RELATION_MAPPING_REQUIRED')
      const existing = (await readLinks(from.id)).filter(({ link }) => link.relation_type === relation.slug)
      if (existing.some(({ related }) => related.id === to.id)) return
      // Cardinality replacements are destructive. An existing edge needs review
      // in DeepCRM; sync never invokes a replacement just to add a relationship.
      if (relation.cardinality !== 'many_to_many')
        throw new HubSpotSyncError('RELATION_REVIEW_IN_DEEPCRM_REQUIRED')
      await invoke('crm_link', {
        relation_type: relation.slug,
        from_record_id: from.id,
        to_record_id: to.id,
        reason: REASON,
        idempotency_key: `hubspot-sync:link:${from.id}:${to.id}:${relation.slug}`,
      })
    },
  }
}
