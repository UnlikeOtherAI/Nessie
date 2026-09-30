import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'
import type { ClientProfileMapping, CrmField, CrmRelationIdentity } from '@nessie/schemas'
import { HUBSPOT_API_VERSION, requestHubSpot } from '../hubspot-request.js'
import { CustomerProviderError } from '../customer-provider.js'
import type { CrmAuthorityProvider, CrmAuthorityCatalog } from './authority-provider.js'
import { createHubSpotRecordProvider } from './hubspot.js'
import { CrmRecordError, schemaFingerprint } from './provider.js'
import { CLIENT_PROFILE_OBJECTS } from './profile-definitions.js'
import {
  hubSpotAssociationPage,
  hubSpotRelationCatalog,
  hubSpotRelationId,
  hubSpotRelationParts,
  mutateHubSpotRelation,
} from './hubspot-relations.js'

const origin = 'https://api.hubapi.com'
const schemaBase = `${origin}/crm-object-schemas/${HUBSPOT_API_VERSION}/schemas`
const NativeObject = z
  .object({
    objectTypeId: z.string(),
    name: z.string(),
    archived: z.boolean().optional(),
    labels: z.object({ plural: z.string() }),
    primaryDisplayProperty: z.string().optional(),
    requiredProperties: z.array(z.string()).default([]),
    associations: z
      .array(
        z.object({
          fromObjectTypeId: z.string(),
          toObjectTypeId: z.string(),
        }),
      )
      .default([]),
  })
  .passthrough()
const Standard = [
  { id: '0-1', key: 'contacts', label: 'Contacts', nameField: 'firstname' },
  { id: '0-2', key: 'companies', label: 'Businesses', nameField: 'name' },
]
export const createHubSpotAuthorityProvider = (input: {
  accessToken: string
  mapping: ClientProfileMapping | null
  fetchImpl?: typeof safeFetch
}): CrmAuthorityProvider => {
  const request = (url: URL, method = 'GET', body?: unknown) =>
    requestHubSpot({
      url,
      method,
      body,
      accessToken: input.accessToken,
      fetchImpl: input.fetchImpl ?? safeFetch,
    })
  let custom: z.infer<typeof NativeObject>[] = []
  let pending: Promise<CrmAuthorityCatalog> | undefined
  const loadCatalog = async (): Promise<CrmAuthorityCatalog> => {
    let definition: CrmAuthorityCatalog['capabilities']['objectDefinition'] = { state: 'ready' }
    try {
      custom = z
        .object({ results: z.array(NativeObject).max(500) })
        .parse(await request(new URL(schemaBase)))
        .results.filter((object) => !object.archived)
    } catch (error) {
      if (!(error instanceof CustomerProviderError)) throw error
      definition = { state: error.code === 'UNAUTHORIZED' ? 'unauthorized' : 'unavailable', code: error.code }
    }
    const objects = [
      ...Standard,
      ...custom.map((object) => ({
        id: object.objectTypeId,
        key: object.name,
        label: object.labels.plural,
        nameField: object.primaryDisplayProperty ?? null,
      })),
    ]
    const pairs = new Set(['0-1/0-2', '0-2/0-1', '0-2/0-2'])
    const mappedObjects = {
      ...Object.fromEntries(
        CLIENT_PROFILE_OBJECTS.flatMap((spec) => {
          const found = objects.find(
            (object) =>
              object.key ===
              (spec.role === 'person' ? 'contacts' : spec.role === 'business' ? 'companies' : spec.key),
          )
          return found ? [[spec.role, found.id]] : []
        }),
      ),
      ...input.mapping?.objects,
    }
    for (const spec of CLIENT_PROFILE_OBJECTS)
      for (const field of spec.fields)
        for (const target of field.targets ?? []) {
          if (mappedObjects[spec.role] && mappedObjects[target])
            pairs.add(`${mappedObjects[spec.role]}/${mappedObjects[target]}`)
        }
    for (const object of custom)
      for (const relation of object.associations) {
        pairs.add(`${relation.fromObjectTypeId}/${relation.toObjectTypeId}`)
      }
    for (const ids of Object.values(input.mapping?.relations ?? {}))
      for (const id of ids) {
        pairs.add(id.split('/').slice(0, 2).join('/'))
      }
    const relations: CrmRelationIdentity[] = []
    let metadata: CrmAuthorityCatalog['capabilities']['associationMetadata'] = { state: 'ready' }
    for (const pair of pairs) {
      const [from, to] = pair.split('/')
      if (!objects.some((object) => object.id === from) || !objects.some((object) => object.id === to))
        continue
      try {
        relations.push(...(await hubSpotRelationCatalog(request, from!, to!)))
      } catch (error) {
        if (!(error instanceof CustomerProviderError)) throw error
        metadata = { state: error.code === 'UNAUTHORIZED' ? 'unauthorized' : 'unavailable', code: error.code }
      }
    }
    return {
      objects,
      relations,
      schemaVersion: schemaFingerprint({ custom, relations }),
      capabilities: {
        records: { state: 'ready' },
        objectDefinition: definition,
        associationMetadata: metadata,
        associationWrite: metadata,
      },
    }
  }
  const catalog = () => (pending ??= loadCatalog())
  const references = async (objectId: string): Promise<CrmField[]> => {
    const current = await catalog()
    const spec = CLIENT_PROFILE_OBJECTS.find((object) => input.mapping?.objects[object.role] === objectId)
    return (spec?.fields ?? [])
      .filter((field) => field.type === 'reference')
      .flatMap((field) => {
        const ids = input.mapping?.relations[field.relation!] ?? []
        const relations = current.relations.filter(
          (relation) => ids.includes(relation.id) && relation.fromObjectId === objectId,
        )
        if (!relations.length || relations.length !== ids.length) return []
        const protectedParent = ['legal_parent', 'physical_parent', 'current_turnover'].includes(
          field.relation!,
        )
        return [
          {
            key: field.key,
            label: relations[0]!.label,
            description: '',
            type: 'reference' as const,
            multiple: field.multiple ?? false,
            required: field.required ?? false,
            readOnly: protectedParent,
            custom: true,
            archivable: false,
            options: [],
            hasDefault: false,
            relationIds: relations.map((item) => item.id),
            targetObjectIds: relations.map((item) => item.toObjectId!),
            immutableOnUpdate: field.relation !== 'current_turnover',
          },
        ]
      })
  }
  const record = async (objectId: string): Promise<ReturnType<typeof createHubSpotRecordProvider>> => {
    const current = await catalog()
    const object = current.objects.find((item) => item.id === objectId)
    if (!object) throw new CrmRecordError(404, 'CRM_OBJECT_NOT_FOUND')
    return createHubSpotRecordProvider({
      objectId,
      objectType: object.key,
      nameField: object.nameField ?? '',
      requiredProperties: custom.find((item) => item.objectTypeId === objectId)?.requiredProperties,
      accessToken: input.accessToken,
      fetchImpl: input.fetchImpl,
      mapping: input.mapping,
      referenceFields: await references(objectId),
      profileRequired: CLIENT_PROFILE_OBJECTS.find((spec) => input.mapping?.objects[spec.role] === objectId)
        ?.fields.filter((field) => field.required)
        .map((field) => field.key),
      async readReferences(recordId, field) {
        const found: { objectId: string; recordId: string; displayName: string }[] = []
        for (const id of field.relationIds ?? []) {
          const relation = current.relations.find((item) => item.id === id)!
          const parts = hubSpotRelationParts(relation)
          const page = await hubSpotAssociationPage(request, objectId, recordId, relation.toObjectId!)
          if (page.nextCursor) throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
          for (const entry of page.records) {
            if (
              !entry.associationTypes.some(
                (type) => type.category === parts.category && type.typeId === parts.typeId,
              )
            )
              continue
            const target = await (await record(relation.toObjectId!)).summary(String(entry.toObjectId))
            found.push({
              objectId: relation.toObjectId!,
              recordId: target.id,
              displayName: target.displayName,
            })
          }
        }
        if (!field.multiple && found.length > 1)
          throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
        return field.multiple ? found : (found[0] ?? null)
      },
      async createAssociations(values) {
        const associations = []
        for (const field of await references(objectId)) {
          const value = values[field.key]
          const entries = Array.isArray(value) ? value : value ? [value] : []
          for (const entry of entries) {
            const reference = z.object({ objectId: z.string(), recordId: z.string() }).parse(entry)
            const relation = current.relations.find(
              (item) => field.relationIds?.includes(item.id) && item.toObjectId === reference.objectId,
            )
            if (!relation) throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
            const target = await (await record(reference.objectId)).summary(reference.recordId)
            const parts = hubSpotRelationParts(relation)
            associations.push({
              to: { id: target.id },
              types: [{ associationCategory: parts.category, associationTypeId: parts.typeId }],
            })
          }
        }
        return associations
      },
    })
  }
  return {
    catalog,
    record,
    async defineObject(definition) {
      const value = NativeObject.parse(
        await request(new URL(schemaBase), 'POST', {
          name: definition.key,
          labels: { singular: definition.singular, plural: definition.plural },
          description: definition.description,
          primaryDisplayProperty: 'name',
          requiredProperties: ['name'],
          properties: [{ name: 'name', label: 'Name', type: 'string', fieldType: 'text' }],
          associatedObjects: [],
        }),
      )
      return { state: 'done', objectId: value.objectTypeId }
    },
    async defineProfileField(objectId, field, mapping, _idempotencyKey, part) {
      if (field.type !== 'reference') {
        return (await record(objectId)).defineField({
          ...field,
          type: field.type as import('@nessie/schemas').CrmFieldDefinition['type'],
          description: `${field.label} for this customer record.`,
          multiple: field.multiple ?? false,
          options: field.options?.map((value) => ({ value, label: value })) ?? [],
        })
      }
      if (!part) return { state: 'done' }
      const target = mapping.objects[part.targetRole]
      if (!target) throw new CrmRecordError(409, 'CRM_MODEL_INCOMPLETE')
      if (part.stage === 'pair') {
        await request(new URL(`${schemaBase}/${objectId}/associations`), 'POST', {
          fromObjectTypeId: objectId,
          toObjectTypeId: target,
          name: `nessie_${field.relation}_${target.replace('-', '_')}`,
        })
        return { state: 'done' }
      }
      if (part.stage === 'label') {
        const response = z
          .object({
            results: z.array(
              z.object({ category: z.literal('USER_DEFINED'), typeId: z.number(), label: z.string() }),
            ),
          })
          .parse(
            await request(
              new URL(`${origin}/crm/associations` + `/${HUBSPOT_API_VERSION}/${objectId}/${target}/labels`),
              'POST',
              {
                name: `nessie_${field.relation}_${target.replace('-', '_')}`,
                label: field.label,
              },
            ),
          )
        if (response.results.length !== 1) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
        const label = response.results[0]!
        return {
          state: 'done',
          relationIds: [hubSpotRelationId(objectId, target, label.category, label.typeId)],
        }
      }
      const catalog = await loadCatalog()
      const relation = catalog.relations.find(
        (item) =>
          mapping.relations[field.relation!]?.includes(item.id) &&
          item.fromObjectId === objectId &&
          item.toObjectId === target,
      )
      if (!relation) throw new CrmRecordError(409, 'CRM_MODEL_INCOMPLETE')
      const native = hubSpotRelationParts(relation)
      await request(
        new URL(
          `${origin}/crm/associations/${HUBSPOT_API_VERSION}` +
            `/definitions/configurations/${objectId}/${target}/batch/create`,
        ),
        'POST',
        {
          inputs: [{ category: native.category, typeId: native.typeId, maxToObjectIds: 1 }],
        },
      )
      return { state: 'done' }
    },
    async relations(objectId, recordId, query) {
      if (query.history) throw new CrmRecordError(400, 'CRM_HISTORY_UNSUPPORTED')
      const current = await catalog()
      const relation = current.relations.find((item) => item.id === query.relationId)
      if (
        !relation ||
        (query.direction === 'from' ? relation.fromObjectId : relation.toObjectId) !== objectId
      ) {
        throw new CrmRecordError(404, 'CRM_RELATION_NOT_FOUND')
      }
      await (await record(objectId)).summary(recordId)
      const targetId = query.direction === 'from' ? relation.toObjectId! : relation.fromObjectId!
      const page = await hubSpotAssociationPage(request, objectId, recordId, targetId, query.cursor)
      const parts = hubSpotRelationParts(relation)
      const records = []
      for (const entry of page.records) {
        let visible = entry.associationTypes.some(
          (type) => type.category === parts.category && type.typeId === parts.typeId,
        )
        if (query.direction === 'to') {
          const forward = await hubSpotAssociationPage(request, targetId, String(entry.toObjectId), objectId)
          if (forward.nextCursor) throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
          visible = forward.records.some(
            (item) =>
              String(item.toObjectId) === recordId &&
              item.associationTypes.some(
                (type) => type.category === parts.category && type.typeId === parts.typeId,
              ),
          )
        }
        if (!visible) continue
        const target = await (await record(targetId)).summary(String(entry.toObjectId))
        records.push({
          relationId: relation.id,
          linkId: `${recordId}/${target.id}/${relation.id}`,
          direction: query.direction,
          objectId: targetId,
          recordId: target.id,
          displayName: target.displayName,
          history: false,
        })
      }
      return { records, nextCursor: page.nextCursor }
    },
    async mutateRelation(value) {
      const current = await catalog()
      const relation = current.relations.find((item) => item.id === value.relation.id)
      if (
        !relation ||
        schemaFingerprint(relation) !== schemaFingerprint(value.relation) ||
        relation.fromObjectId !== value.fromObjectId ||
        relation.toObjectId !== value.toObjectId
      ) {
        throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
      }
      await (await record(value.fromObjectId)).summary(value.fromId)
      await (await record(value.toObjectId)).summary(value.toId)
      return mutateHubSpotRelation(request, relation, value.fromId, value.toId, value.operation)
    },
  }
}
