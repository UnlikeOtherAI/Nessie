import { z } from 'zod'
import type { ClientProfileMapping } from '@nessie/schemas'
import type { DeepCrmHumanCall } from '../deepcrm-human-call.js'
import { createDeepCrmRecordProvider } from './deepcrm.js'
import { deepCrmPayload, deepCrmMutation } from './deepcrm-transport.js'
import { CrmRecordError, schemaFingerprint } from './provider.js'
import type { CrmAuthorityProvider, CrmAuthorityCatalog } from './authority-provider.js'
import { clientOpeningHoursJsonSchema, profileRelationKey } from './profile-definitions.js'
import { createDeepCrmJournal } from './deepcrm-journal.js'
import { CrmWatchFeedSchema } from '@nessie/schemas'

const Snapshot = z.object({
  schema_version: z.number().int(),
  object_types: z
    .array(
      z.object({
        id: z.string(),
        slug: z.string(),
        plural_name: z.string(),
        primary_attribute: z.string().nullable(),
      }),
    )
    .max(500),
  relation_types: z
    .array(
      z.object({
        id: z.string(),
        slug: z.string(),
        forward_name: z.string(),
        inverse_name: z.string().optional(),
        from_object_type: z.string().nullable(),
        to_object_type: z.string().nullable(),
        cardinality: z.enum(['one_to_one', 'one_to_many', 'many_to_one', 'many_to_many']),
        archived_at: z.string().nullable(),
      }),
    )
    .max(1000),
})
const Links = z.object({
  links: z.array(
    z.object({
      link: z.object({
        id: z.string(),
        relation_type: z.string(),
        from_record_id: z.string(),
        to_record_id: z.string(),
        active_until: z.string().nullable(),
      }),
      related: z.object({ id: z.string(), object_type: z.string(), display_name: z.string() }),
    }),
  ),
  next_cursor: z.string().nullable(),
})

export const createDeepCrmAuthorityProvider = (input: {
  call: DeepCrmHumanCall
  mapping: ClientProfileMapping | null
  protectedFields: string[]
}): CrmAuthorityProvider => {
  const mutate = deepCrmMutation(input.call)
  const catalog = async (): Promise<CrmAuthorityCatalog> => {
    const value = Snapshot.parse(deepCrmPayload(await input.call('crm_schema_get', {})))
    const objects = value.object_types.map((object) => ({
      id: object.id,
      key: object.slug,
      label: object.plural_name,
      nameField: object.primary_attribute,
    }))
    const id = (key: string | null) => objects.find((object) => object.key === key)?.id ?? null
    const relations = value.relation_types
      .filter((relation) => !relation.archived_at)
      .map((relation) => ({
        id: relation.id,
        key: relation.slug,
        label: relation.forward_name,
        inverseLabel: relation.inverse_name,
        fromObjectId: id(relation.from_object_type),
        toObjectId: id(relation.to_object_type),
        cardinality: relation.cardinality,
      }))
    return {
      objects,
      relations,
      schemaVersion: String(value.schema_version),
      capabilities: {
        records: { state: 'ready' },
        objectDefinition: { state: 'ready' },
        associationMetadata: { state: 'ready' },
        associationWrite: { state: 'ready' },
      },
    }
  }
  const record = async (objectId: string) => {
    const current = await catalog()
    const object = current.objects.find((item) => item.id === objectId)
    if (!object) throw new CrmRecordError(404, 'CRM_OBJECT_NOT_FOUND')
    return createDeepCrmRecordProvider({
      objectType: object.key,
      call: input.call,
      requirePrimary: false,
      protectedFields: input.protectedFields,
      presentations: input.mapping?.presentations,
      protectedRelations: [
        ...(input.mapping?.relations.legal_parent ?? []),
        ...(input.mapping?.relations.physical_parent ?? []),
        ...(input.mapping?.relations.current_turnover ?? []),
      ],
      catalog: async () => current,
    })
  }
  return {
    journal: createDeepCrmJournal(input.call, catalog),
    changes: async (recordId, cursor) => CrmWatchFeedSchema.parse(deepCrmPayload(await input.call(
      'crm_changes_since', { record_ids: [recordId], ...(cursor === undefined ? {} : { cursor }), limit: 50 }))),
    catalog,
    record,
    async defineObject(definition, idempotencyKey) {
      return mutate('crm_object_type_define', {
        slug: definition.key,
        singular_name: definition.singular,
        plural_name: definition.plural,
        description: definition.description,
        primary_attribute: 'name',
        attributes: [
          {
            slug: 'name',
            name: 'Name',
            description: 'The name shown for this record.',
            type: 'text',
            is_required: true,
          },
        ],
        idempotency_key: idempotencyKey,
      })
    },
    async defineProfileField(objectId, field, mapping, idempotencyKey) {
      const current = await catalog()
      const object = current.objects.find((item) => item.id === objectId)
      if (!object) throw new CrmRecordError(404, 'CRM_OBJECT_NOT_FOUND')
      const config: Record<string, unknown> = {}
      if (field.type === 'hours') config.schema = clientOpeningHoursJsonSchema()
      if (field.type === 'select')
        config.options = field.options?.map((value) => ({ id: value, label: value }))
      if (field.type === 'reference') {
        const targets = field.targets?.map((role) =>
          current.objects.find((item) => item.id === mapping.objects[role]),
        )
        if (!targets?.length || targets.some((target) => !target))
          throw new CrmRecordError(409, 'CRM_MODEL_INCOMPLETE')
        config.objectTypes = targets.map((target) => target!.key)
        config.relationTypeSlug = profileRelationKey(field.relation!)
      }
      return mutate('crm_attribute_define', {
        object_type: object.key,
        slug: field.key,
        name: field.label,
        description: `${field.label} for this customer record.`,
        type: field.type === 'hours' ? 'json' : field.type === 'reference' ? 'record_reference' : field.type,
        is_multi: field.multiple ?? false,
        is_required: field.required ?? false,
        ...(Object.keys(config).length ? { config } : {}),
        idempotency_key: idempotencyKey,
      })
    },
    async relations(objectId, recordId, query) {
      const current = await catalog()
      const relation = current.relations.find((item) => item.id === query.relationId)
      if (
        !relation ||
        ((query.direction === 'from' ? relation.fromObjectId : relation.toObjectId) !== null &&
          (query.direction === 'from' ? relation.fromObjectId : relation.toObjectId) !== objectId)
      ) {
        throw new CrmRecordError(404, 'CRM_RELATION_NOT_FOUND')
      }
      const source = await (await record(objectId)).get(recordId)
      const page = Links.parse(
        deepCrmPayload(
          await input.call('crm_links_list', {
            record_id: source.id,
            relation_type: relation.key,
            direction: query.direction,
            include_history: query.history ?? false,
            limit: query.limit,
            ...(query.cursor ? { cursor: query.cursor } : {}),
          }),
        ),
      )
      return {
        records: page.links.flatMap((entry) => {
          const target = current.objects.find((item) => item.key === entry.related.object_type)
          const sourceId = query.direction === 'from' ? entry.link.from_record_id : entry.link.to_record_id
          if (sourceId !== source.id || entry.link.relation_type !== relation.key) {
            throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
          }
          return target
            ? [
                {
                  relationId: relation.id,
                  linkId: entry.link.id,
                  direction: query.direction,
                  objectId: target.id,
                  recordId: entry.related.id,
                  displayName: entry.related.display_name,
                  history: entry.link.active_until !== null,
                },
              ]
            : []
        }),
        nextCursor: page.next_cursor,
      }
    },
    async mutateRelation(value) {
      const current = await catalog()
      const relation = current.relations.find((item) => item.id === value.relation.id)
      if (!relation || schemaFingerprint(relation) !== schemaFingerprint(value.relation)) {
        throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
      }
      if (
        (relation.fromObjectId !== null && relation.fromObjectId !== value.fromObjectId) ||
        (relation.toObjectId !== null && relation.toObjectId !== value.toObjectId)
      ) {
        throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
      }
      await (await record(value.fromObjectId)).get(value.fromId)
      await (await record(value.toObjectId)).get(value.toId)
      const args = { relation_type: relation.key, from_record_id: value.fromId, to_record_id: value.toId }
      return value.operation === 'link'
        ? mutate('crm_link', { ...args, idempotency_key: value.idempotencyKey })
        : mutate('crm_unlink', args)
    },
    continue: mutate,
  }
}
