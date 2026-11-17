import { z } from 'zod'

/**
 * One operation input property. Every property says where it goes; the
 * vocabulary is closed, so every value is a scalar, a list of scalars, or a
 * list of flat objects of scalars, that the executor can place safely.
 */

const text = (max: number) => z.string().trim().min(1).max(max)
const regex = z.string().max(500).refine((value) => {
  try { new RegExp(value); return true } catch { return false }
}, 'Not a regular expression')

const SEGMENT = '[A-Za-z_][A-Za-z0-9_]{0,63}'
/** A dot path into the request body, such as `ticket.comment.body` or QuickBooks' `CustomerRef.value`. */
export const BodyPathSchema = z.string().max(200).regex(new RegExp(`^${SEGMENT}(\\.${SEGMENT}){0,5}$`))
/** A query parameter's name as the vendor spells it, such as Vercel's `teamId`. */
export const QueryNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)

/** A body value the definition fixes: a scalar, or a short list of scalars (Discord's `parse: []`). */
const FixedScalarSchema = z.union([
  z.string().max(8000), z.number().finite(), z.boolean(),
])
export const FixedBodyValueSchema = z.union([FixedScalarSchema, z.array(FixedScalarSchema).max(20)])
export type FixedBodyValue = z.infer<typeof FixedBodyValueSchema>
/** Fixed body values keyed by where each lands. */
export const FixedBodySchema = z.record(BodyPathSchema, FixedBodyValueSchema)
/** A query value the definition fixes, such as QuickBooks' `minorversion=75`. */
export const FixedQueryValueSchema = z.union([z.string().min(1).max(500), z.number().finite(), z.boolean()])

const common = { description: text(500), required: z.boolean() }

const StringShape = {
  type: z.literal('string'),
  minLength: z.number().int().min(0).optional(),
  maxLength: z.number().int().min(1).max(100_000),
  pattern: regex.optional(),
  enum: z.array(z.string().min(1).max(200)).min(1).max(100).optional(),
}
const IntegerShape = { type: z.literal('integer'), minimum: z.number().int(), maximum: z.number().int() }
const NumberShape = { type: z.literal('number'), minimum: z.number().finite(), maximum: z.number().finite() }

/** What a list may hold as a scalar: strings, integers or numbers, with the same limits as a property. */
const ScalarItemSchema = z.discriminatedUnion('type', [
  z.object(StringShape).strict(),
  z.object(IntegerShape).strict(),
  z.object(NumberShape).strict(),
])
export type ApiAppScalarItem = z.infer<typeof ScalarItemSchema>

const fieldName = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)
const fieldCount = (properties: Record<string, unknown>) =>
  Object.keys(properties).length > 0 && Object.keys(properties).length <= 20

/** A scalar or boolean field of a listed object, placed at its own key or at `path` inside the object. */
const ScalarFieldSchema = z.discriminatedUnion('type', [
  z.object({ ...StringShape, ...common, path: BodyPathSchema.optional() }).strict(),
  z.object({ ...IntegerShape, ...common, path: BodyPathSchema.optional() }).strict(),
  z.object({ ...NumberShape, ...common, path: BodyPathSchema.optional() }).strict(),
  z.object({ type: z.literal('boolean'), ...common, path: BodyPathSchema.optional() }).strict(),
])
export type ApiAppScalarField = z.infer<typeof ScalarFieldSchema>

/** An object inside a listed object's list: scalar fields only, and the values fixed on every element. */
const FlatObjectItemSchema = z.object({
  type: z.literal('object'),
  properties: z.record(fieldName, ScalarFieldSchema).refine(fieldCount, 'A listed object has 1 to 20 fields'),
  fixed: FixedBodySchema.default({}),
}).strict()

/**
 * One field of a listed object: a scalar, or one more list, of scalars or of
 * flat objects (a WhatsApp template component's parameters). Nesting stops
 * there, two levels down.
 */
const ObjectFieldSchema = z.discriminatedUnion('type', [
  ...ScalarFieldSchema.options,
  z.object({
    type: z.literal('array'), ...common, path: BodyPathSchema.optional(),
    items: z.union([ScalarItemSchema, FlatObjectItemSchema]),
    minItems: z.number().int().min(0).optional(),
    maxItems: z.number().int().min(1).max(50),
  }).strict(),
])
export type ApiAppObjectField = z.infer<typeof ObjectFieldSchema>

/**
 * A listed object, such as an invoice line: its fields, and values the
 * definition fixes on every element (QuickBooks' `DetailType`).
 */
const ObjectItemSchema = z.object({
  type: z.literal('object'),
  properties: z.record(fieldName, ObjectFieldSchema).refine(fieldCount, 'A listed object has 1 to 20 fields'),
  fixed: FixedBodySchema.default({}),
}).strict()

const ItemSchema = z.union([ScalarItemSchema, ObjectItemSchema])
export type ApiAppItem = z.infer<typeof ItemSchema>
/** What a list inside a listed object holds. */
export type ApiAppNestedItem = z.infer<typeof FlatObjectItemSchema> | ApiAppScalarItem

/** Where a value goes: the path, the query (under `param` when the vendor's name differs), or the body. */
const where = {
  in: z.enum(['path', 'query', 'body']), path: BodyPathSchema.optional(), param: QueryNameSchema.optional(),
}

/** Two dot paths collide when they are the same place or one lies inside the other. */
export const pathsCollide = (left: string, right: string): boolean =>
  left === right || left.startsWith(`${right}.`) || right.startsWith(`${left}.`)

/** Pairs of entries whose places collide, for a refusal that names the second. */
export const collidingPaths = (entries: ReadonlyArray<{ key: string; path: string }>) =>
  entries.flatMap((left, index) => entries.slice(index + 1)
    .filter((right) => pathsCollide(left.path, right.path)).map((right) => ({ left, right })))

type Bounded = { type: string; minimum?: number; maximum?: number }
type ListedObject = { properties: Record<string, { path?: string }>; fixed: Record<string, unknown> }

/** A list's items and, for a listed object, the lists it holds: every place a value may sit inside a list. */
const listItems = (items: ApiAppItem): Array<ApiAppItem | ApiAppNestedItem> => items.type !== 'object' ? [items]
  : [items, ...Object.values(items.properties).flatMap((field) => field.type === 'array' ? [field.items] : [])]

/** Every scalar a property can carry, for the range check. */
const boundedValues = (property: { type: string; items?: ApiAppItem }): Bounded[] => {
  if (property.type !== 'array' || !property.items) return [property as Bounded]
  return listItems(property.items).flatMap((item): Bounded[] => item.type === 'object'
    ? Object.values(item.properties as Record<string, Bounded>) : [item])
}

/** Every listed object a property holds, at either level, for the collision check. */
const listedObjects = (property: { type: string; items?: ApiAppItem }): ListedObject[] =>
  property.type === 'array' && property.items
    ? listItems(property.items).filter((item): item is Extract<typeof item, { type: 'object' }> => item.type === 'object')
    : []

export const ApiAppPropertySchema = z.discriminatedUnion('type', [
  z.object({ ...StringShape, ...common, ...where }).strict(),
  z.object({ ...IntegerShape, ...common, ...where }).strict(),
  z.object({ ...NumberShape, ...common, ...where }).strict(),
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
  if (property.param !== undefined && property.in !== 'query') {
    ctx.addIssue({ code: 'custom', path: ['param'], message: 'Only a query property names a query parameter' })
  }
  if (property.type === 'array' && property.in !== 'body') {
    ctx.addIssue({ code: 'custom', path: ['in'], message: 'A list goes in the body' })
  }
  for (const bounds of boundedValues(property)) {
    if ((bounds.type === 'integer' || bounds.type === 'number') && bounds.minimum !== undefined
      && bounds.maximum !== undefined && bounds.minimum > bounds.maximum) {
      ctx.addIssue({ code: 'custom', message: 'minimum exceeds maximum' })
    }
  }
  for (const item of listedObjects(property)) {
    const places = [
      ...Object.entries(item.properties).map(([key, field]) => ({ key, path: field.path ?? key })),
      ...Object.keys(item.fixed).map((path) => ({ key: `fixed ${path}`, path })),
    ]
    for (const { left, right } of collidingPaths(places)) {
      ctx.addIssue({ code: 'custom', path: ['items'], message: `${right.key} collides with ${left.key}` })
    }
  }
})
export type ApiAppProperty = z.infer<typeof ApiAppPropertySchema>
/** A property as a definition writes it, before defaults (such as a listed object's empty `fixed`) apply. */
export type ApiAppPropertyInput = z.input<typeof ApiAppPropertySchema>

/** Where a body property lands: its declared dot path, or its own key at the top level. */
export const bodyPathOf = (key: string, property: ApiAppProperty): string[] =>
  (property.in === 'body' && property.path ? property.path : key).split('.')

/** The query parameter a property is sent as: its declared name, or its own key. */
export const queryNameOf = (key: string, property: ApiAppProperty): string => property.param ?? key
