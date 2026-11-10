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
): RelationshipChoice[] => catalog.relations
  .filter(relation => !roles || roles.some(role => catalog.mapping?.relations[role]?.includes(relation.id)))
  .flatMap(relation => (['from', 'to'] as const).flatMap(direction => {
    const current = direction === 'from' ? relation.fromObjectId : relation.toObjectId
    if (current !== null && current !== schema.objectId) return []
    const targetObjectId = direction === 'from' ? relation.toObjectId : relation.fromObjectId
    return [{ relation, direction, value: `${relation.id}:${direction}`, targetObjectId,
      objectLabel: catalog.objects.find(object => object.id === targetObjectId)?.label ?? null,
      fieldLabel: schema.fields.find(field => field.relationId === relation.id
        || field.relationIds?.includes(relation.id))?.label }]
  }))

/** Always retain the provider's named direction, including self and polymorphic relationships. */
export const relationshipPath = (choice: RelationshipChoice, current: string, other: string) => ({
  from: choice.direction === 'from' ? current : other,
  label: choice.relation.label,
  to: choice.direction === 'from' ? other : current,
})
