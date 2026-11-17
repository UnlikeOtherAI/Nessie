import { z } from 'zod'

import type { ApiAppOperation, ApiAppProperty } from './definition.js'

/**
 * One operation's input, derived twice from the same declaration: the strict
 * zod schema the executor parses a call with, and the JSON Schema the tool
 * descriptor advertises. Neither is written by hand, so they cannot disagree.
 */

type Operation = Pick<ApiAppOperation, 'input'>

const propertySchema = (property: ApiAppProperty): z.ZodTypeAny => {
  switch (property.type) {
    case 'string': {
      if (property.enum) return z.enum(property.enum as [string, ...string[]])
      let schema = z.string().max(property.maxLength)
      if (property.minLength !== undefined) schema = schema.min(property.minLength)
      if (property.pattern !== undefined) schema = schema.regex(new RegExp(property.pattern))
      return schema
    }
    case 'integer': return z.number().int().min(property.minimum).max(property.maximum)
    case 'boolean': return z.boolean()
  }
}

/** The strict schema a call's arguments must satisfy; an unknown field is refused. */
export const operationInputSchema = (operation: Operation) => z.object(Object.fromEntries(
  Object.entries(operation.input).map(([key, property]) => {
    const schema = propertySchema(property)
    return [key, property.required ? schema : schema.optional()]
  }),
)).strict()

const propertyJsonSchema = (property: ApiAppProperty): Record<string, unknown> => {
  const base = { description: property.description }
  switch (property.type) {
    case 'string': return {
      type: 'string', ...base,
      ...(property.enum ? { enum: property.enum } : {}),
      ...(property.minLength !== undefined ? { minLength: property.minLength } : {}),
      maxLength: property.maxLength,
      ...(property.pattern !== undefined ? { pattern: property.pattern } : {}),
    }
    case 'integer': return { type: 'integer', ...base, minimum: property.minimum, maximum: property.maximum }
    case 'boolean': return { type: 'boolean', ...base }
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
