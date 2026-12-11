import type { ZodTypeAny } from 'zod'
import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * The `parameters` a model reads for a tool whose arguments are a shared Zod
 * shape (a wire shape from `@nessie/schemas`, such as `createTicketFieldsFor`):
 * that shape, converted to JSON Schema. Nothing about a field is written a
 * second time — its type, whether it is required, the names it may arrive
 * under and its description all come from the shape.
 *
 * Only the three keywords a definition has always carried are kept, so a model
 * reads the same kind of schema a hand-written one gave it.
 */
export const parametersOf = (shape: Record<string, ZodTypeAny>): BuiltinToolDefinition['parameters'] => {
  const converted = zodToJsonSchema(z.object(shape), { $refStrategy: 'none' }) as {
    properties: Record<string, unknown>
    required?: string[]
  }
  return {
    type: 'object',
    properties: converted.properties,
    ...(converted.required ? { required: converted.required } : {}),
  }
}
