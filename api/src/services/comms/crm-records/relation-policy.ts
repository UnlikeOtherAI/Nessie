import {
  ClientRecordReferenceSchema,
  clientParentVerdict,
  type ClientProfileMapping,
  type CrmRelationWrite,
} from '@nessie/schemas'
import type { CrmAuthorityProvider } from './authority-provider.js'
import { CrmRecordError } from './provider.js'
import { validateProfileValues } from './profile-values.js'

export const projectedRelationTargets = async (
  provider: CrmAuthorityProvider,
  objectId: string,
  recordId: string,
  relationId: string,
  targetObjectId = objectId,
) => {
  const recordProvider = await provider.record(objectId)
  const schema = await recordProvider.schema()
  const record = await recordProvider.get(recordId)
  const field = schema.fields.find(
    (item) => item.relationId === relationId || item.relationIds?.includes(relationId),
  )
  if (!field || field.type !== 'reference' || field.multiple || record.redactedKeys.includes(field.key)) {
    return { ids: [], cursor: null, complete: false }
  }
  const value = record.values[field.key]
  if (value == null) return { ids: [], cursor: null, complete: true }
  const reference = ClientRecordReferenceSchema.safeParse(value)
  if (!reference.success || reference.data.objectId !== targetObjectId)
    return { ids: [], cursor: null, complete: false }
  await (await provider.record(reference.data.objectId)).get(reference.data.recordId)
  return { ids: [reference.data.recordId], cursor: null, complete: true }
}
export const validateRelationReplacement = async (
  mapping: ClientProfileMapping | null,
  provider: CrmAuthorityProvider,
  objectId: string,
  recordId: string,
  targetObjectId: string,
  targetRecordId: string,
  relationId: string,
) => {
  const source = await (await provider.record(objectId)).get(recordId)
  const target = await (await provider.record(targetObjectId)).get(targetRecordId)
  if (source.id !== recordId || target.id !== targetRecordId)
    throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
  if (mapping?.relations.current_turnover?.includes(relationId))
    await validateProfileValues({
      objectId,
      record: source,
      mapping,
      provider,
      values: { current_turnover: { objectId: targetObjectId, recordId: targetRecordId } },
    })
  else if (
    [...(mapping?.relations.legal_parent ?? []), ...(mapping?.relations.physical_parent ?? [])].includes(
      relationId,
    )
  ) {
    const verdict = await clientParentVerdict({
      childId: recordId,
      parentId: targetRecordId,
      parents: (id) => projectedRelationTargets(provider, objectId, id, relationId),
    })
    if (verdict !== 'safe')
      throw new CrmRecordError(
        409,
        verdict === 'cycle' ? 'CRM_PARENT_CYCLE' : 'CRM_RELATION_CHECK_INCOMPLETE',
      )
  } else throw new CrmRecordError(409, 'CRM_MAPPING_INVALID')
}

/** Both a new write and a native confirmation use the same live semantic/displacement checks. */
export const prepareRelationWrite = async (
  provider: CrmAuthorityProvider,
  mapping: ClientProfileMapping | null,
  objectId: string,
  recordId: string,
  input: CrmRelationWrite,
) => {
  const catalog = await provider.catalog()
  if (catalog.schemaVersion !== input.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
  const relation = catalog.relations.find((item) => item.id === input.relationId)
  if (!relation) throw new CrmRecordError(404, 'CRM_RELATION_NOT_FOUND')
  const fromObjectId = input.direction === 'from' ? objectId : input.targetObjectId
  const toObjectId = input.direction === 'from' ? input.targetObjectId : objectId
  const fromId = input.direction === 'from' ? recordId : input.targetRecordId
  const toId = input.direction === 'from' ? input.targetRecordId : recordId
  if (
    (relation.fromObjectId && relation.fromObjectId !== fromObjectId) ||
    (relation.toObjectId && relation.toObjectId !== toObjectId)
  )
    throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
  const sourceProvider = await provider.record(fromObjectId)
  const source = await sourceProvider.get(fromId)
  const target = await (await provider.record(toObjectId)).get(toId)
  if (source.id !== fromId || target.id !== toId) throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
  const field = (await sourceProvider.schema()).fields.find(
    (item) => item.relationId === relation.id || item.relationIds?.includes(relation.id),
  )
  const isTurnover = mapping?.relations.current_turnover?.includes(relation.id) === true
  const isParent = [
    ...(mapping?.relations.legal_parent ?? []),
    ...(mapping?.relations.physical_parent ?? []),
  ].includes(relation.id)
  if (mapping?.relations.observation_entity?.includes(relation.id))
    throw new CrmRecordError(403, 'CRM_OBSERVATION_IDENTITY_IMMUTABLE')
  if (field && (source.redactedKeys.includes(field.key)
    || (field.readOnly && field.config?.nativeRelationWritable !== true && !isParent && !isTurnover)))
    throw new CrmRecordError(403, 'CRM_FIELD_NOT_WRITABLE')
  if (isTurnover && input.operation !== 'unlink')
    await validateProfileValues({
      objectId: fromObjectId,
      record: source,
      values: { current_turnover: { objectId: toObjectId, recordId: toId } },
      mapping,
      provider,
    })
  if (input.operation === 'unlink' && field) {
    const value =
      field.multiple && Array.isArray(source.values[field.key])
        ? (source.values[field.key] as unknown[]).filter((item) => {
            const ref = ClientRecordReferenceSchema.safeParse(item)
            return !ref.success || ref.data.recordId !== toId || ref.data.objectId !== toObjectId
          })
        : null
    if (field.required && (value === null || (Array.isArray(value) && !value.length)))
      throw new CrmRecordError(400, 'CRM_FIELD_REQUIRED')
    await validateProfileValues({
      objectId: fromObjectId,
      record: source,
      values: { [field.key]: value },
      mapping,
      provider,
    })
  }
  if (input.operation === 'replace_reference' && (!isTurnover || input.direction !== 'from'))
    throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
  if (input.operation === 'replace_parent' && !isParent) throw new CrmRecordError(400, 'CRM_PARENT_INVALID')
  if (isParent || input.operation === 'replace_reference') {
    if (
      input.direction !== 'from' ||
      (isParent && fromObjectId !== toObjectId) ||
      relation.cardinality !== 'many_to_one'
    )
      throw new CrmRecordError(400, 'CRM_PARENT_INVALID')
    const existing = await projectedRelationTargets(provider, objectId, recordId, relation.id, toObjectId)
    if (!existing.complete) throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
    if (['replace_parent', 'replace_reference'].includes(input.operation)) {
      if (
        existing.ids.length !== 1 ||
        existing.ids[0] !== input.displacedRecordId ||
        input.displacedRecordId === input.targetRecordId
      )
        throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
    } else if (input.operation === 'link' && existing.ids.length)
      throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
    else if (input.operation === 'unlink' && existing.ids[0] !== input.targetRecordId)
      throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
    if (input.operation !== 'unlink')
      await validateRelationReplacement(mapping, provider, objectId, recordId, toObjectId, toId, relation.id)
  } else if (input.operation === 'link' && relation.cardinality !== 'many_to_many') {
    if (
      relation.cardinality !== 'many_to_one' ||
      !field ||
      field.multiple ||
      source.redactedKeys.includes(field.key) ||
      source.values[field.key] != null
    )
      throw new CrmRecordError(409, 'CRM_RELATION_REPLACEMENT_REQUIRED')
  }
  return { catalog, relation, fromObjectId, toObjectId, fromId, toId }
}
