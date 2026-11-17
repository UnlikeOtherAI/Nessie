import { z } from 'zod'

import type { ApiAppOperation } from './definition.js'
import type { ApiAppItem, ApiAppProperty } from './property.js'

/**
 * One operation's input, derived twice from the same declaration: the strict
 * zod schema the executor parses a call with, and the JSON Schema the tool
 * descriptor advertises. Neither is written by hand, so they cannot disagree.
 */

type Operation = Pick<ApiAppOperation, 'input'>

const scalarSchema = (property: ApiAppItem): z.ZodTypeAny => {
  if (property.type === 'integer') return z.number().int().min(property.minimum).max(property.maximum)
  if (property.enum) return z.enum(property.enum as [string, ...string[]])
  let schema = z.string().max(property.maxLength)
  if (property.minLength !== undefined) schema = schema.min(property.minLength)
  if (property.pattern !== undefined) schema = schema.regex(new RegExp(property.pattern))
  return schema
}

const propertySchema = (property: ApiAppProperty): z.ZodTypeAny => {
  switch (property.type) {
    case 'string': case 'integer': return scalarSchema(property)
    case 'boolean': return z.boolean()
    case 'array': {
      let schema = z.array(scalarSchema(property.items)).max(property.maxItems)
      if (property.minItems !== undefined) schema = schema.min(property.minItems)
      return schema
    }
  }
}

/** The strict schema a call's arguments must satisfy; an unknown field is refused. */
export const operationInputSchema = (operation: Operation) => z.object(Object.fromEntries(
  Object.entries(operation.input).map(([key, property]) => {
    const schema = propertySchema(property)
    return [key, property.required ? schema : schema.optional()]
  }),
)).strict()

const scalarJsonSchema = (property: ApiAppItem): Record<string, unknown> => property.type === 'integer'
  ? { type: 'integer', minimum: property.minimum, maximum: property.maximum }
  : {
    type: 'string',
    ...(property.enum ? { enum: property.enum } : {}),
    ...(property.minLength !== undefined ? { minLength: property.minLength } : {}),
    maxLength: property.maxLength,
    ...(property.pattern !== undefined ? { pattern: property.pattern } : {}),
  }

const propertyJsonSchema = (property: ApiAppProperty): Record<string, unknown> => {
  const description = { description: property.description }
  switch (property.type) {
    case 'string': {
      const { type, ...rest } = scalarJsonSchema(property)
      return { type, ...description, ...rest }
    }
    case 'integer': return { type: 'integer', ...description, minimum: property.minimum, maximum: property.maximum }
    case 'boolean': return { type: 'boolean', ...description }
    case 'array': return {
      type: 'array', ...description, items: scalarJsonSchema(property.items),
      ...(property.minItems !== undefined ? { minItems: property.minItems } : {}),
      maxItems: property.maxItems,
    }
  }
}

/** The descriptor's `inputSchema`: where a value is sent stays the executor's business. */
export const operationJsonSchema = (operation: Operation): Record<string, unknown> => ({
  type: 'object',
  properties: Object.fromEntries(Object.entries(operation.input)
    .map(([key, property]) => [key, propertyJsonSchema(property)])),
  required: Object.entries(operation.input).filter(([, property]) => property.required).map(([key]) => key),
  additionalProperties: false,
})
