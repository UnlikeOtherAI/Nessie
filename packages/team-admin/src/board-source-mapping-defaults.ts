import type { ContainerDescription } from '@nessie/board-sources'
import type { BoardSourceStateMapping, BoardSourceFieldMapping } from '@nessie/schemas'

export const seedStateMapping = (
  description: ContainerDescription,
): BoardSourceStateMapping[] => {
  const seenDefault = new Set<string>()
  return description.states.map((state) => {
    const category = state.suggestedCategory ?? null
    const isDefaultForCategory =
      category !== null && category !== 'archived' && !seenDefault.has(category)
    if (isDefaultForCategory) seenDefault.add(category)
    return {
      externalStateId: state.id,
      externalStateName: state.name,
      category,
      isDefaultForCategory,
    }
  })
}

export const seedFieldMappings = (
  description: ContainerDescription,
  fieldTargets: Record<string, string>,
): BoardSourceFieldMapping[] =>
  description.fields.flatMap((field) => {
    const target = fieldTargets[field.key]
    if (!target) return []
    return [{ externalKey: field.key, externalLabel: field.label, target }]
  })

