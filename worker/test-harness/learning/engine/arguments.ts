// LOCAL COPY of deep.agent d1's argument check; delete at the pin bump.
import type { ArgumentSchema, JsonObject } from './types.js'

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const typeMatches = (type: string, value: unknown): boolean => {
  switch (type) {
    case 'string': return typeof value === 'string'
    case 'integer': return typeof value === 'number' && Number.isInteger(value)
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'boolean': return typeof value === 'boolean'
    case 'null': return value === null
    case 'array': return Array.isArray(value)
    case 'object': return isObject(value)
    default: return false
  }
}

const propertyValid = (schema: JsonObject, value: unknown): boolean => {
  const types = Array.isArray(schema['type']) ? schema['type'] as string[] : [schema['type'] as string]
  if (!types.some((type) => typeMatches(type, value))) return false
  if ('const' in schema && schema['const'] !== value) return false
  if (typeof value === 'number') {
    if (typeof schema['minimum'] === 'number' && value < schema['minimum']) return false
    if (typeof schema['maximum'] === 'number' && value > schema['maximum']) return false
  }
  if (Array.isArray(value)) {
    const items = schema['items']
    if (isObject(items) && !value.every((item) => propertyValid(items, item))) return false
    if (schema['uniqueItems'] === true && new Set(value.map((item) => JSON.stringify(item))).size !== value.length) {
      return false
    }
  }
  return true
}

/** The pack's `SCHEMA_ERROR` rule: required keys, no extras, each value of its declared type. */
export const argumentsValid = (schema: ArgumentSchema, args: unknown): args is JsonObject => {
  if (!isObject(args)) return false
  if (!schema.required.every((key) => key in args)) return false
  return Object.entries(args).every(([key, value]) => {
    const property = schema.properties[key]
    return property !== undefined && propertyValid(property, value)
  })
}
