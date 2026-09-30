import { z } from 'zod'
import { ClientCalendarDateSchema } from './clients-opening-hours.js'

export const CLIENT_JSON_MAX_BYTES = 65536
export const CLIENT_JSON_MAX_DEPTH = 4
export const CLIENT_JSON_MAX_PROPERTIES = 100
export const CLIENT_JSON_MAX_ITEMS = 50
type Scalar = string | number | boolean | null
export type ClientJsonFormNode = {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array'; nullable: boolean;
  title?: string; description?: string; choices?: Scalar[]; format?: 'email' | 'uri' | 'date' | 'date-time';
  minimum?: number; maximum?: number; minLength?: number; maxLength?: number;
  properties?: Record<string, ClientJsonFormNode>; required?: string[]; additionalProperties?: boolean;
  items?: ClientJsonFormNode; minItems?: number; maxItems?: number;
}
const metadata = ['$schema', '$id', '$comment', 'title', 'description', 'default', 'type', 'enum']
const keywords = {
  string: ['minLength', 'maxLength', 'format'], number: ['minimum', 'maximum'], integer: ['minimum', 'maximum'],
  boolean: [], object: ['properties', 'required', 'additionalProperties'], array: ['items', 'minItems', 'maxItems'],
} as const
const objectValue = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const boundedInteger = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

/** An unsupported constraint makes the whole form read-only; none is silently ignored or fetched. */
export const clientJsonForm = (schema: unknown): ClientJsonFormNode | null => {
  let propertyCount = 0
  const visit = (value: unknown, depth: number): ClientJsonFormNode | null => {
    if (!objectValue(value) || depth > CLIENT_JSON_MAX_DEPTH) return null
    const types = Array.isArray(value.type) ? value.type : [value.type]
    const nonNull = types.filter((type) => type !== 'null')
    if (nonNull.length !== 1 || types.length > 2 || (types.length === 2 && !types.includes('null'))) return null
    const type = nonNull[0]
    if (typeof type !== 'string' || !Object.hasOwn(keywords, type)) return null
    const fieldType = type as ClientJsonFormNode['type']
    const allowed = new Set<string>([...metadata, ...keywords[fieldType]])
    if (Object.keys(value).some((key) => !allowed.has(key))) return null
    if ((value.title !== undefined && (typeof value.title !== 'string' || value.title.length > 200))
      || (value.description !== undefined && (typeof value.description !== 'string' || value.description.length > 2000))) {
      return null
    }
    const node: ClientJsonFormNode = { type: fieldType, nullable: types.includes('null'),
      ...(typeof value.title === 'string' ? { title: value.title } : {}),
      ...(typeof value.description === 'string' ? { description: value.description } : {}) }
    if (value.enum !== undefined) {
      if (!Array.isArray(value.enum) || value.enum.length === 0 || value.enum.length > 200
        || ['object', 'array'].includes(type)) return null
      const scalarValid = (item: unknown): item is Scalar => item === null ? node.nullable
        : fieldType === 'integer' ? typeof item === 'number' && Number.isInteger(item)
          : typeof item === fieldType && (typeof item !== 'number' || Number.isFinite(item))
      if (!value.enum.every(scalarValid)) return null
      node.choices = value.enum
    }
    if (fieldType === 'string') {
      for (const key of ['minLength', 'maxLength'] as const) {
        if (value[key] !== undefined) {
          if (!boundedInteger(value[key], 0, 4000)) return null
          node[key] = value[key]
        }
      }
      if ((node.minLength ?? 0) > (node.maxLength ?? 4000)) return null
      if (value.format !== undefined) {
        if (!['email', 'uri', 'date', 'date-time'].includes(String(value.format))) return null
        node.format = value.format as ClientJsonFormNode['format']
      }
    }
    if (fieldType === 'number' || fieldType === 'integer') {
      for (const key of ['minimum', 'maximum'] as const) {
        if (value[key] !== undefined) {
          if (typeof value[key] !== 'number' || !Number.isFinite(value[key])) return null
          node[key] = value[key]
        }
      }
      if ((node.minimum ?? -Infinity) > (node.maximum ?? Infinity)) return null
    }
    if (fieldType === 'object') {
      if (!objectValue(value.properties)) return null
      const entries = Object.entries(value.properties)
      propertyCount += entries.length
      if (propertyCount > CLIENT_JSON_MAX_PROPERTIES || entries.some(([key]) => key.length > 200)) return null
      const children = entries.map(([key, child]) => [key, visit(child, depth + 1)] as const)
      if (children.some(([, child]) => child === null)) return null
      node.properties = Object.fromEntries(children) as Record<string, ClientJsonFormNode>
      if (value.required !== undefined && (!Array.isArray(value.required)
        || value.required.some((key) => typeof key !== 'string' || !Object.hasOwn(value.properties!, key)))) return null
      node.required = (value.required as string[] | undefined) ?? []
      if (value.additionalProperties !== undefined && typeof value.additionalProperties !== 'boolean') return null
      node.additionalProperties = value.additionalProperties !== false
    }
    if (fieldType === 'array') {
      const child = visit(value.items, depth + 1)
      if (!child) return null
      node.items = child
      for (const key of ['minItems', 'maxItems'] as const) {
        if (value[key] !== undefined) {
          if (!boundedInteger(value[key], 0, CLIENT_JSON_MAX_ITEMS)) return null
          node[key] = value[key]
        }
      }
      node.maxItems ??= CLIENT_JSON_MAX_ITEMS
      node.minItems ??= 0
      if (node.minItems > node.maxItems) return null
    }
    return node
  }
  return visit(schema, 1)
}

export const clientJsonValueValid = (node: ClientJsonFormNode, value: unknown): boolean => {
  const visit = (shape: ClientJsonFormNode, current: unknown): boolean => {
    if (shape.choices && !shape.choices.some((choice) => Object.is(choice, current))) return false
    if (current === null) return shape.nullable
    if (shape.type === 'object') {
      if (!objectValue(current) || Object.keys(current).length > CLIENT_JSON_MAX_PROPERTIES) return false
      if (shape.required?.some((key) => !Object.hasOwn(current, key) || current[key] === undefined)) return false
      return Object.entries(current).every(([key, item]) => Object.hasOwn(shape.properties ?? {}, key)
        ? visit(shape.properties![key]!, item) : shape.additionalProperties !== false)
    }
    if (shape.type === 'array') return Array.isArray(current) && current.length >= (shape.minItems ?? 0)
      && current.length <= (shape.maxItems ?? CLIENT_JSON_MAX_ITEMS)
      && current.every((item) => visit(shape.items!, item))
    if (shape.type === 'number' || shape.type === 'integer') return typeof current === 'number'
      && Number.isFinite(current) && (shape.type !== 'integer' || Number.isInteger(current))
      && current >= (shape.minimum ?? -Infinity) && current <= (shape.maximum ?? Infinity)
    if (shape.type === 'boolean') return typeof current === 'boolean'
    if (typeof current !== 'string' || current.length < (shape.minLength ?? 0)
      || current.length > (shape.maxLength ?? 4000)) return false
    return shape.format === 'email' ? z.string().email().safeParse(current).success
      : shape.format === 'uri' ? z.string().url().safeParse(current).success
        : shape.format === 'date' ? ClientCalendarDateSchema.safeParse(current).success
          : shape.format === 'date-time' ? z.string().datetime({ offset: true }).safeParse(current).success : true
  }
  const jsonData = (current: unknown, depth = 0): boolean => {
    if (depth > 32) return false
    if (current === null || typeof current === 'string' || typeof current === 'boolean') return true
    if (typeof current === 'number') return Number.isFinite(current)
    if (Array.isArray(current)) return current.every((entry) => jsonData(entry, depth + 1))
    return objectValue(current) && Object.getPrototypeOf(current) === Object.prototype
      && Object.values(current).every((entry) => jsonData(entry, depth + 1))
  }
  try {
    const serialized = JSON.stringify(value)
    return serialized !== undefined && new TextEncoder().encode(serialized).byteLength <= CLIENT_JSON_MAX_BYTES
      && jsonData(value) && visit(node, value)
  } catch { return false }
}
