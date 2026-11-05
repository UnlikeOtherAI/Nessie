import type { CommsCrmAuthority } from '@prisma/client'
import type { CrmField, CrmFieldDefinition } from '@nessie/schemas'
import { readProfileMapping } from './access.js'
import { openingHoursJsonSchemaMatches } from './profile-definitions.js'

/** Reconcile a late accepted definition without redefining or adopting an unrelated existing field. */
export const openingHoursDefinitionMatches = (existing: CrmField, requested: CrmFieldDefinition): boolean =>
  requested.type === 'hours' && ['json', 'hours'].includes(existing.type)
  && existing.key === requested.key && existing.label === requested.label
  && existing.description === requested.description && existing.multiple === requested.multiple
  && existing.custom && existing.archivable && !existing.required && !existing.hasDefault
  && existing.config?.nativeWritable === true && existing.config?.nativeUnique !== true
  && openingHoursJsonSchemaMatches(existing.config?.schema)

/** Product field presentation is committed only after the corresponding native definition succeeds. */
export const fieldPresentationAfterMutation = (authority: CommsCrmAuthority, provider: 'deepcrm' | 'hubspot',
  input: { operation: string; canonicalField?: CrmFieldDefinition;
    canonicalObject?: { id: string; type: string } }) => {
  const field = input.canonicalField
  const object = input.canonicalObject
  if (!field || !object) return null
  const existing = readProfileMapping(authority)
  const presentation = input.operation === 'define' && (
    ['hours', 'currency', 'location', 'personal_name', 'decimal'].includes(field.type)
    || provider === 'hubspot' && !['reference', 'select', 'number', 'boolean', 'date', 'datetime'].includes(field.type)
      && (field.multiple || ['email', 'url', 'phone'].includes(field.type)))
  const styles = field.options.some(option => option.icon || option.color) || Boolean(existing?.optionStyles?.length)
  if (!presentation && !styles) return null
  const mapping: NonNullable<ReturnType<typeof readProfileMapping>> = existing
    ?? { version: 1 as const, objects: {}, relations: {}, presentations: [] }
  if (presentation) {
    mapping.presentations = mapping.presentations.filter(item =>
      item.objectId !== object.id || item.fieldKey !== field.key)
    mapping.presentations.push({ objectId: object.id, fieldKey: field.key,
      type: field.type as (typeof mapping.presentations)[number]['type'], multiple: field.multiple,
      ...(field.type === 'hours' ? { model: 'opening_hours' as const } : {}) })
  }
  if (styles) mapping.optionStyles = [
    ...(mapping.optionStyles ?? []).filter(item => item.objectId !== object.id || item.fieldKey !== field.key),
    ...field.options.filter(option => option.icon || option.color).map(option => ({ objectId: object.id,
      objectType: object.type, fieldKey: field.key, optionKey: option.value,
      ...(option.icon ? { icon: option.icon } : {}), ...(option.color ? { color: option.color } : {}) })),
  ]
  return mapping
}
