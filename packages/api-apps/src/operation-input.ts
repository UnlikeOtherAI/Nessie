import { z } from 'zod'

import type { ApiAppOperation } from './definition.js'
import type { ApiAppItem, ApiAppObjectField, ApiAppProperty, ApiAppScalarItem } from './property.js'

/**
 * One operation's input, derived twice from the same declaration: the strict
 * zod schema the executor parses a call with, and the JSON Schema the tool
 * descriptor advertises. Neither is written by hand, so they cannot disagree.
 */

type Operation = Pick<ApiAppOperation, 'input'>
type Scalar = ApiAppScalarItem | ApiAppObjectField

const scalarSchema = (property: Scalar): z.ZodTypeAny => {
  switch (property.type) {
    case 'integer': return z.number().int().min(property.minimum).max(property.maximum)
    case 'number': return z.number().finite().min(property.minimum).max(property.maximum)
    case 'boolean': return z.boolean()
    case 'string': {
      if (property.enum) return z.enum(property.enum as [string, ...string[]])
      let schema = z.string().max(property.maxLength)
      if (property.minLength !== undefined) schema = schema.min(property.minLength)
      if (property.pattern !== undefined) schema = schema.regex(new RegExp(property.pattern))
      return schema
    }
  }
}

/** A listed object's strict schema: only its declared fields, each required or optional as declared. */
const fieldsSchema = (fields: Record<string, ApiAppObjectField>) => z.object(Object.fromEntries(
  Object.entries(fields).map(([key, field]) => {
    const schema = scalarSchema(field)
    return [key, field.required ? schema : schema.optional()]
  }),
)).strict()

const itemSchema = (item: ApiAppItem): z.ZodTypeAny =>
  item.type === 'object' ? fieldsSchema(item.properties) : scalarSchema(item)

const propertySchema = (property: ApiAppProperty): z.ZodTypeAny => {
  if (property.type !== 'array') return scalarSchema(property)
  let schema = z.array(itemSchema(property.items)).max(property.maxItems)
  if (property.minItems !== undefined) schema = schema.min(property.minItems)
  return schema
}

/** The strict schema a call's arguments must satisfy; an unknown field is refused. */
export const operationInputSchema = (operation: Operation) => z.object(Object.fromEntries(
  Object.entries(operation.input).map(([key, property]) => {
    const schema = propertySchema(property)
    return [key, property.required ? schema : schema.optional()]
  }),
)).strict()

const scalarJsonSchema = (property: Scalar): Record<string, unknown> => {
  switch (property.type) {
    case 'integer': case 'number': return { type: property.type, minimum: property.minimum, maximum: property.maximum }
    case 'boolean': return { type: 'boolean' }
    case 'string': return {
      type: 'string',
      ...(property.enum ? { enum: property.enum } : {}),
      ...(property.minLength !== undefined ? { minLength: property.minLength } : {}),
      maxLength: property.maxLength,
      ...(property.pattern !== undefined ? { pattern: property.pattern } : {}),
    }
  }
}

/** A scalar with its description placed right after its type, as a reader expects it. */
const describedJsonSchema = (property: Scalar & { description: string }): Record<string, unknown> => {
  const { type, ...rest } = scalarJsonSchema(property)
  return { type, description: property.description, ...rest }
}

const itemJsonSchema = (item: ApiAppItem): Record<string, unknown> => item.type !== 'object' ? scalarJsonSchema(item) : {
  type: 'object',
  properties: Object.fromEntries(Object.entries(item.properties)
    .map(([key, field]) => [key, describedJsonSchema(field)])),
  required: Object.entries(item.properties).filter(([, field]) => field.required).map(([key]) => key),
  additionalProperties: false,
}

const propertyJsonSchema = (property: ApiAppProperty): Record<string, unknown> => property.type !== 'array'
  ? describedJsonSchema(property)
  : {
    type: 'array', description: property.description, items: itemJsonSchema(property.items),
    ...(property.minItems !== undefined ? { minItems: property.minItems } : {}),
    maxItems: property.maxItems,
  }

/** The descriptor's `inputSchema`: where a value is sent stays the executor's business. */
export const operationJsonSchema = (operation: Operation): Record<string, unknown> => ({
  type: 'object',
  properties: Object.fromEntries(Object.entries(operation.input)
    .map(([key, property]) => [key, propertyJsonSchema(property)])),
  required: Object.entries(operation.input).filter(([, property]) => property.required).map(([key]) => key),
  additionalProperties: false,
})
