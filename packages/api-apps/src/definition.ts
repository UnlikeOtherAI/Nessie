import { FirstPartyToolEffectSchema } from '@nessie/schemas'
import { z } from 'zod'

import { operationInputSchema } from './operation-input.js'

/**
 * An API app definition: one reviewed module per service whose tools Nessie
 * runs in-process against the vendor's REST API
 * (docs/standards/api-apps.md). Code review is what makes an API app
 * first-party, so a definition only ever comes from this package, never from
 * the catalogue feed.
 *
 * The schema is closed. Every input property names where it goes (path, query
 * or body); the address is the fixed base plus the path template, so nothing a
 * caller supplies can choose the host.
 */

/** The Apps categories (`McpAppCategory`), the vocabulary a listing is filed under. */
export const API_APP_CATEGORIES = [
  'communication', 'development', 'productivity', 'crm_sales', 'project_management', 'customer_support',
  'data_databases', 'analytics', 'finance', 'marketing', 'files_documents', 'ai_search', 'infrastructure',
  'commerce', 'other',
] as const

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
const name = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)
const text = (max: number) => z.string().trim().min(1).max(max)
const headerName = z.string().regex(/^[A-Za-z0-9-]{1,64}$/)

/** An HTTPS address with no credentials, query or fragment. */
const httpsUrl = z.string().max(2048).refine((value) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
  } catch { return false }
}, 'Use an HTTPS address without credentials, a query or a fragment')

/** The API's base: an HTTPS origin and optional path prefix, written without a trailing slash. */
const baseUrl = httpsUrl.refine((value) => {
  try {
    const url = new URL(value)
    return value === `${url.origin}${url.pathname === '/' ? '' : url.pathname}` && !url.pathname.endsWith('/')
  } catch { return false }
}, 'Write the base as an origin and path prefix without a trailing slash')

const location = z.enum(['path', 'query', 'body'])
const property = {
  in: location,
  description: text(500),
  required: z.boolean(),
}

/** One input property. The closed vocabulary keeps every value a scalar the executor can place safely. */
export const ApiAppPropertySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('string'), ...property,
    minLength: z.number().int().min(0).optional(),
    maxLength: z.number().int().min(1).max(100_000),
    pattern: z.string().max(500).refine((value) => {
      try { new RegExp(value); return true } catch { return false }
    }, 'Not a regular expression').optional(),
    enum: z.array(z.string().min(1).max(200)).min(1).max(100).optional(),
  }).strict(),
  z.object({
    type: z.literal('integer'), ...property,
    minimum: z.number().int(),
    maximum: z.number().int(),
  }).strict(),
  z.object({ type: z.literal('boolean'), ...property }).strict(),
])
export type ApiAppProperty = z.infer<typeof ApiAppPropertySchema>

const PLACEHOLDER = /\{([a-z][a-z0-9_]*)\}/g
/** A path template: literal segments of safe characters and whole-segment `{name}` placeholders. */
const pathTemplate = z.string().max(500).regex(/^(\/([A-Za-z0-9._~@:-]+|\{[a-z][a-z0-9_]*\}))+$/)
  .refine((value) => !value.split('/').some((segment) => segment === '.' || segment === '..'),
    'A path template cannot contain dot segments')

export const ApiAppOperationSchema = z.object({
  name,
  title: text(120),
  description: text(2000),
  effect: FirstPartyToolEffectSchema,
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: pathTemplate,
  input: z.record(name, ApiAppPropertySchema),
}).strict().superRefine((operation, ctx) => {
  const placeholders = [...operation.path.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '')
  for (const placeholder of placeholders) {
    const bound = operation.input[placeholder]
    if (!bound || bound.in !== 'path' || !bound.required) {
      ctx.addIssue({ code: 'custom', path: ['path'], message: `Placeholder {${placeholder}} needs a required path input` })
    }
  }
  if (new Set(placeholders).size !== placeholders.length) {
    ctx.addIssue({ code: 'custom', path: ['path'], message: 'A placeholder appears twice' })
  }
  for (const [key, value] of Object.entries(operation.input)) {
    if (value.type === 'integer' && value.minimum > value.maximum) {
      ctx.addIssue({ code: 'custom', path: ['input', key], message: 'minimum exceeds maximum' })
    }
    if (value.in === 'path' && !placeholders.includes(key)) {
      ctx.addIssue({ code: 'custom', path: ['input', key], message: 'A path input must appear in the path template' })
    }
    if (value.in === 'body' && (operation.method === 'GET' || operation.method === 'DELETE')) {
      ctx.addIssue({ code: 'custom', path: ['input', key], message: `${operation.method} carries no body` })
    }
  }
})
export type ApiAppOperation = z.infer<typeof ApiAppOperationSchema>

/** How the connection's credential is sent: a named header with a prefix, or `Authorization: Bearer`. */
export const ApiAppAuthSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('api_key'), headerName, valuePrefix: z.string().max(32).regex(/^[\x20-\x7e]*$/) }).strict(),
  z.object({ method: z.literal('bearer') }).strict(),
])
export type ApiAppAuth = z.infer<typeof ApiAppAuthSchema>

export const ApiAppDefinitionSchema = z.object({
  slug,
  /** The catalogue row's fixed id, so the seed is idempotent. */
  catalogId: z.string().uuid(),
  name: text(80),
  vendor: text(80),
  website: httpsUrl,
  documentation: httpsUrl,
  categories: z.array(z.enum(API_APP_CATEGORIES)).min(1).max(4)
    .refine((values) => new Set(values).size === values.length, 'A category appears twice'),
  /** Store copy: what a person's agents can do once the app is connected. */
  listing: z.object({
    shortDescription: text(200),
    longDescription: text(2000),
    tags: z.array(text(40)).max(12),
    aliases: z.array(text(60)).max(12),
  }).strict(),
  auth: ApiAppAuthSchema,
  baseUrl,
  /** Fixed request headers the vendor requires, sent on every call. */
  headers: z.record(headerName, z.string().max(500).regex(/^[\x20-\x7e]*$/)).default({}),
  operations: z.array(ApiAppOperationSchema).min(1).max(100),
  /** The operation and arguments that prove a connection's credential, a read. */
  check: z.object({ operation: name, arguments: z.record(z.string(), z.unknown()) }).strict(),
}).strict().superRefine((definition, ctx) => {
  const names = definition.operations.map((operation) => operation.name)
  if (new Set(names).size !== names.length) {
    ctx.addIssue({ code: 'custom', path: ['operations'], message: 'Two operations share a name' })
  }
  const authHeader = definition.auth.method === 'api_key' ? definition.auth.headerName : 'Authorization'
  for (const header of Object.keys(definition.headers)) {
    if (header.toLowerCase() === authHeader.toLowerCase() || header.toLowerCase() === 'host') {
      ctx.addIssue({ code: 'custom', path: ['headers', header], message: 'A fixed header cannot replace the credential or host' })
    }
  }
  const check = definition.operations.find((operation) => operation.name === definition.check.operation)
  if (!check || check.effect !== 'read') {
    ctx.addIssue({ code: 'custom', path: ['check'], message: 'The connection check must name a read operation' })
  } else if (!operationInputSchema(check).safeParse(definition.check.arguments).success) {
    ctx.addIssue({ code: 'custom', path: ['check', 'arguments'], message: 'The check arguments do not fit the operation' })
  }
})
export type ApiAppDefinition = z.infer<typeof ApiAppDefinitionSchema>
export type ApiAppDefinitionInput = z.input<typeof ApiAppDefinitionSchema>
