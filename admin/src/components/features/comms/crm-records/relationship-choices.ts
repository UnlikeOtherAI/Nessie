import type { ClientRelationRole, CrmCatalog, CrmObject, CrmRelationIdentity } from '@nessie/schemas'

export type RelationshipChoice = {
  value: string
  relation: CrmRelationIdentity
  direction: 'from' | 'to'
  targetObjectId: string | null
  objectLabel: string | null
  fieldLabel?: string
}

/** Endpoint identity decides applicability. Labels are presentation, never relation identity. */
export const relationshipChoices = (
  catalog: CrmCatalog,
  schema: CrmObject,
  roles?: ClientRelationRole[],
  targetObjectIds?: string[],
): RelationshipChoice[] => {
  const targets = targetObjectIds?.filter(Boolean) ?? []
  const matches = catalog.relations.flatMap(relation => (['from', 'to'] as const).flatMap(direction => {
    const current = direction === 'from' ? relation.fromObjectId : relation.toObjectId
    if (current !== null && current !== schema.objectId) return []
    const targetObjectId = direction === 'from' ? relation.toObjectId : relation.fromObjectId
    const matchesRole = !roles || roles.some(role => catalog.mapping?.relations[role]?.includes(relation.id))
    const matchesTarget = targetObjectId !== null && targets.includes(targetObjectId)
    if (!matchesRole && !matchesTarget) return []
    return [{
      choice: {
        relation, direction, value: `${relation.id}:${direction}`, targetObjectId,
        objectLabel: catalog.objects.find(object => object.id === targetObjectId)?.label ?? null,
        fieldLabel: schema.fields.find(field => field.relationId === relation.id
          || field.relationIds?.includes(relation.id))?.label,
      },
      directTarget: matchesTarget,
    }]
  }))
  if (targets.length) matches.sort((left, right) => Number(right.directTarget) - Number(left.directTarget))
  return matches.map(entry => entry.choice)
}

/** Always retain the provider's named direction, including self and polymorphic relationships. */
export const relationshipPath = (choice: RelationshipChoice, current: string, other: string) => ({
  from: choice.direction === 'from' ? current : other,
  label: choice.relation.label,
  to: choice.direction === 'from' ? other : current,
})
