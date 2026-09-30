import type { ClientProfileMapping, CrmProfileProposal, CrmField } from '@nessie/schemas'
import type { CrmAuthorityProvider, CrmAuthorityCatalog } from './authority-provider.js'
import { CLIENT_PROFILE_OBJECTS, profileRelationKey, clientOpeningHoursJsonSchema,
  type ProfileFieldSpec } from './profile-definitions.js'
import { schemaFingerprint } from './provider.js'

export type ProfileSnapshot = { catalog: CrmAuthorityCatalog; mapping: ClientProfileMapping;
  fields: Record<string, CrmField[]>; fingerprint: string; proposal: CrmProfileProposal }
export const compatibleProfileField = (actual: CrmField, desired: ProfileFieldSpec,
  mapping: ClientProfileMapping) => {
  if (actual.type !== desired.type || actual.multiple !== (desired.multiple ?? false)) return false
  if (desired.type === 'reference') {
    const targets = desired.targets?.map((role) => mapping.objects[role]) ?? []
    return targets.length === actual.targetObjectIds?.length
      && targets.every((id) => actual.targetObjectIds?.includes(id!))
  }
  if (desired.type === 'select') return desired.options?.every((value) =>
    actual.options.some((option) => option.value === value)) === true
  if (desired.type === 'hours' && actual.config?.schema) return schemaFingerprint(actual.config.schema)
    === schemaFingerprint(clientOpeningHoursJsonSchema())
  return true
}
export const profileSnapshot = async (input: { provider: CrmAuthorityProvider; providerKind: 'deepcrm' | 'hubspot';
  personKey: string | null; mapping: ClientProfileMapping | null; authorityId: string; authorityVersion: string;
}): Promise<ProfileSnapshot> => {
  const catalog = await input.provider.catalog()
  const mapping: ClientProfileMapping = input.mapping ? structuredClone(input.mapping)
    : { version: 1, objects: {}, relations: {}, presentations: [] }
  for (const spec of CLIENT_PROFILE_OBJECTS) {
    if (mapping.objects[spec.role]) continue
    const key = spec.role === 'person' ? input.providerKind === 'hubspot' ? 'contacts' : input.personKey
      : spec.role === 'business' && input.providerKind === 'hubspot' ? 'companies' : spec.key
    const candidates = catalog.objects.filter((object) => object.key === key)
    if (candidates.length === 1) mapping.objects[spec.role] = candidates[0]!.id
  }
  const fields: Record<string, CrmField[]> = {}
  for (const object of catalog.objects) {
    if (!Object.values(mapping.objects).includes(object.id)) continue
    fields[object.id] = (await (await input.provider.record(object.id)).schema()).fields
  }
  const steps: CrmProfileProposal['steps'] = []
  for (const spec of CLIENT_PROFILE_OBJECTS) {
    const id = mapping.objects[spec.role]
    const object = catalog.objects.find((item) => item.id === id)
    steps.push({ key: `object:${spec.role}`, label: spec.plural,
      state: id && !object ? 'conflict' : object ? 'existing' : 'create',
      compatibilityHash: schemaFingerprint(object ?? { role: spec.role, key: spec.key }) })
    for (const field of spec.fields) {
      const actual = fields[id ?? '']?.find((item) => item.key === field.key)
      if (input.providerKind === 'hubspot' && actual?.type === 'text'
        && ['email', 'url', 'phone'].includes(field.type) && !field.multiple) {
        actual.type = field.type as CrmField['type']
        if (!mapping.presentations.some((item) => item.objectId === id && item.fieldKey === field.key)) {
          mapping.presentations.push({ objectId: id!, fieldKey: field.key, type: field.type as 'email' | 'phone' | 'url' })
        }
      }
      if (field.type === 'hours' && actual?.type === 'json'
        && schemaFingerprint(actual.config?.schema) === schemaFingerprint(clientOpeningHoursJsonSchema())) {
        actual.type = 'hours'
        if (!mapping.presentations.some((item) => item.objectId === id && item.fieldKey === field.key)) {
          mapping.presentations.push({ objectId: id!, fieldKey: field.key, type: 'hours', model: 'opening_hours' })
        }
      }
      if (actual?.type === 'reference' && field.relation) {
        const relationIds = actual.relationIds ?? (actual.relationId ? [actual.relationId] : [])
        if (relationIds.length) mapping.relations[field.relation] = relationIds
      }
      if (field.relation && !mapping.relations[field.relation] && input.providerKind === 'deepcrm') {
        const relation = catalog.relations.find((item) => item.key === profileRelationKey(field.relation!)
          && item.fromObjectId === id)
        if (relation) mapping.relations[field.relation] = [relation.id]
      }
      steps.push({ key: `field:${spec.role}:${field.key}`, label: `${spec.singular}: ${field.label}`,
        state: actual ? compatibleProfileField(actual, field, mapping) ? 'existing' : 'conflict' : 'create',
        compatibilityHash: schemaFingerprint(actual ?? { ...field, objectId: id ?? null }) })
    }
  }
  steps.sort((a, b) => Number(b.key.startsWith('object:')) - Number(a.key.startsWith('object:')))
  const fingerprint = schemaFingerprint({ objects: catalog.objects, relations: catalog.relations, fields })
  const proposalHash = schemaFingerprint({ version: 1, mapping, steps, fingerprint })
  const supported = !steps.some((step) => step.state === 'conflict')
    && (!steps.some((step) => step.key.startsWith('object:') && step.state === 'create')
      || catalog.capabilities.objectDefinition.state === 'ready')
  return { catalog, mapping, fields, fingerprint, proposal: { authorityId: input.authorityId,
    authorityVersion: input.authorityVersion, schemaVersion: catalog.schemaVersion, proposalHash, steps, supported } }
}
/** Only the receipt's own structural addition may advance the frozen fingerprint. */
export const unaffectedProfileFingerprint = (snapshot: ProfileSnapshot, stepKey: string) => {
  const [, role, fieldKey] = stepKey.split(':')
  const spec = CLIENT_PROFILE_OBJECTS.find((object) => object.role === role)!
  const objectId = snapshot.mapping.objects[spec.role]
  const field = spec.fields.find((item) => item.key === fieldKey)
  const omittedRelationIds = field?.relation ? snapshot.mapping.relations[field.relation] ?? [] : []
  return schemaFingerprint({
    objects: snapshot.catalog.objects.filter((object) => !stepKey.startsWith('object:') || object.id !== objectId),
    relations: snapshot.catalog.relations.filter((relation) => !omittedRelationIds.includes(relation.id)
      && relation.key !== (field?.relation ? profileRelationKey(field.relation) : '')),
    fields: Object.fromEntries(Object.entries(snapshot.fields)
      .filter(([id]) => !stepKey.startsWith('object:') || id !== objectId)
      .map(([id, fields]) => [id, fields.filter((value) => id !== objectId || value.key !== fieldKey)])),
  })
}
