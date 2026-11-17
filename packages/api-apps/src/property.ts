import { z } from 'zod'

/**
 * One operation input property. Every property says where it goes; the
 * vocabulary is closed, so every value is a scalar, or a list of scalars, that
 * the executor can place safely.
 */

const text = (max: number) => z.string().trim().min(1).max(max)
const regex = z.string().max(500).refine((value) => {
  try { new RegExp(value); return true } catch { return false }
}, 'Not a regular expression')

/** A dot path into the request body, such as `ticket.comment.body`. */
export const BodyPathSchema = z.string().max(200).regex(/^[a-z_][a-z0-9_]{0,63}(\.[a-z_][a-z0-9_]{0,63}){0,5}$/)

const common = { description: text(500), required: z.boolean() }

const StringShape = {
  type: z.literal('string'),
  minLength: z.number().int().min(0).optional(),
  maxLength: z.number().int().min(1).max(100_000),
  pattern: regex.optional(),
  enum: z.array(z.string().min(1).max(200)).min(1).max(100).optional(),
}
const IntegerShape = { type: z.literal('integer'), minimum: z.number().int(), maximum: z.number().int() }

/** What a list may hold: strings or integers, with the same limits as a scalar. */
const ItemSchema = z.discriminatedUnion('type', [
  z.object(StringShape).strict(),
  z.object(IntegerShape).strict(),
])
export type ApiAppItem = z.infer<typeof ItemSchema>

/** Where a value goes: the path, the query, or the body (at its own key, or at `path`). */
const where = { in: z.enum(['path', 'query', 'body']), path: BodyPathSchema.optional() }

export const ApiAppPropertySchema = z.discriminatedUnion('type', [
  z.object({ ...StringShape, ...common, ...where }).strict(),
  z.object({ ...IntegerShape, ...common, ...where }).strict(),
  z.object({ type: z.literal('boolean'), ...common, ...where }).strict(),
  z.object({
    type: z.literal('array'), ...common, ...where,
    items: ItemSchema,
    minItems: z.number().int().min(0).optional(),
    maxItems: z.number().int().min(1).max(100),
  }).strict(),
]).superRefine((property, ctx) => {
  if (property.path !== undefined && property.in !== 'body') {
    ctx.addIssue({ code: 'custom', path: ['path'], message: 'Only a body property names a body path' })
  }
  if (property.type === 'array' && property.in !== 'body') {
    ctx.addIssue({ code: 'custom', path: ['in'], message: 'A list goes in the body' })
  }
  const bounds = property.type === 'array' ? property.items : property
  if (bounds.type === 'integer' && bounds.minimum > bounds.maximum) {
    ctx.addIssue({ code: 'custom', message: 'minimum exceeds maximum' })
  }
})
export type ApiAppProperty = z.infer<typeof ApiAppPropertySchema>

/** Where a body property lands: its declared dot path, or its own key at the top level. */
export const bodyPathOf = (key: string, property: ApiAppProperty): string[] =>
  (property.in === 'body' && property.path ? property.path : key).split('.')
