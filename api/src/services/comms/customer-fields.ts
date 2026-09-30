import type { CommsCustomerImportProperty, CommsCustomerField } from '@nessie/schemas'

const valueStrings = (value: unknown): string[] => {
  if (value === null || value === undefined || value === '') return []
  if (Array.isArray(value)) return value.slice(0, 100).flatMap((item) => Array.isArray(item) ? [] : valueStrings(item))
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return [String(value).slice(0, 4000)]
  if (typeof value === 'object' && value !== null && 'full' in value && typeof value.full === 'string') return [value.full.slice(0, 4000)]
  return []
}
/** Read projection only: schema labels and authorized live values are never persisted. */
export const projectCustomerFields = (properties: CommsCustomerImportProperty[], data: Record<string, unknown>,
  redacted: Set<string> = new Set()): CommsCustomerField[] => properties.flatMap((property) => {
  if (redacted.has(property.key)) return []
  const raw = data[property.key]
  const values = property.multi && typeof raw === 'string' ? raw.split(';', 100).flatMap(valueStrings) : valueStrings(raw)
  return values.length ? [{ key: property.key, label: property.label, type: property.providerType, values }] : []
})
