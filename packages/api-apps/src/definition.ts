import {
  addressTemplateIssue,
  addressTemplateKeys,
  connectionFieldFillsHeader,
  connectionFieldFillsSegment,
  ConnectionFieldsSchema,
  FirstPartyToolEffectSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { ApiAppAuthSchema, credentialHeaderName } from './auth.js'
import { operationInputSchema } from './operation-input.js'
import {
  ApiAppPropertySchema,
  bodyPathOf,
  collidingPaths,
  FixedBodySchema,
  FixedQueryValueSchema,
  QueryNameSchema,
  queryNameOf,
} from './property.js'

/**
 * An API app definition: one reviewed file per service whose tools Nessie
 * runs in-process against the vendor's REST API (docs/standards/api-apps.md).
 * Code review is what makes an API app first-party, so a definition only ever
 * comes from Nessie's manifest in this repository (`@nessie/nessie-apps`),
 * written to its catalogue row by the deploy-time sync, never from the
 * catalogue feed.
 *
 * The schema is closed. Every input property names where it goes (path, query
 * or body); the address is the base plus the path template, and a base that
 * lives at the customer's own address is filled only from the connection's
 * declared fields, so nothing a caller supplies can choose the host.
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

/**
 * The API's base: an HTTPS origin and optional path prefix, written without a
 * trailing slash. Its host may name connection fields (`{subdomain}`), which
 * the definition's own superRefine checks against the declared fields.
 */
const baseUrl = z.string().max(2048).refine((value) => {
  if (value.endsWith('/')) return false
  if (addressTemplateKeys(value).length) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      && value === `${url.origin}${url.pathname === '/' ? '' : url.pathname}`
  } catch { return false }
}, 'Write the base as an HTTPS origin and path prefix without credentials, a query or a trailing slash')

/**
 * A `{name}` placeholder: a path input (lower snake case) or, checked against
 * the definition's fields, a connection field (lower camel case).
 */
const PLACEHOLDER = /\{([a-z][A-Za-z0-9_]*)\}/g
/** A path template: literal segments of safe characters and whole-segment `{name}` placeholders. */
const pathTemplate = z.string().max(500).regex(/^(\/([A-Za-z0-9._~@:-]+|\{[a-z][A-Za-z0-9_]*\}))+$/)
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
  /**
   * Values the definition always sends, which no caller can change: a query
   * parameter (QuickBooks' `minorversion`) or a body value at its dot path
   * (Discord's `allowed_mentions.parse: []`, a fixed GraphQL query). None may
   * share a place with a declared input, and the call schema stays strict, so
   * an argument can never reach or replace one.
   */
  fixed: z.object({
    query: z.record(QueryNameSchema, FixedQueryValueSchema).default({}),
    body: FixedBodySchema.default({}),
  }).strict().default({}),
  /**
   * How the body is sent: JSON, or `form` (`application/x-www-form-urlencoded`)
   * for a vendor that reads only that, as Twilio does. A form body holds only
   * top-level scalars.
   */
  bodyFormat: z.enum(['json', 'form']).default('json'),
}).strict().superRefine((operation, ctx) => {
  // A placeholder an input does not bind must name a connection field; the definition checks that.
  const placeholders = [...operation.path.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '')
  for (const placeholder of placeholders) {
    const bound = operation.input[placeholder]
    if (bound && (bound.in !== 'path' || !bound.required)) {
      ctx.addIssue({ code: 'custom', path: ['path'], message: `Placeholder {${placeholder}} needs a required path input` })
    }
  }
  if (new Set(placeholders).size !== placeholders.length) {
    ctx.addIssue({ code: 'custom', path: ['path'], message: 'A placeholder appears twice' })
  }
  for (const [key, value] of Object.entries(operation.input)) {
    if (value.in === 'path' && !placeholders.includes(key)) {
      ctx.addIssue({ code: 'custom', path: ['input', key], message: 'A path input must appear in the path template' })
    }
    if (value.in === 'body' && (operation.method === 'GET' || operation.method === 'DELETE')) {
      ctx.addIssue({ code: 'custom', path: ['input', key], message: `${operation.method} carries no body` })
    }
  }
  const fixedBody = Object.keys(operation.fixed.body)
  if (fixedBody.length && (operation.method === 'GET' || operation.method === 'DELETE')) {
    ctx.addIssue({ code: 'custom', path: ['fixed', 'body'], message: `${operation.method} carries no body` })
  }
  // No two body values, declared or fixed, land on the same place, nor one inside another's value.
  const bodyPlaces = [
    ...Object.entries(operation.input).filter(([, value]) => value.in === 'body')
      .map(([key, value]) => ({ key, path: bodyPathOf(key, value).join('.') })),
    ...fixedBody.map((path) => ({ key: `fixed ${path}`, path })),
  ]
  for (const { left, right } of collidingPaths(bodyPlaces)) {
    ctx.addIssue({ code: 'custom', path: right.key.startsWith('fixed ') ? ['fixed', 'body'] : ['input', right.key],
      message: `Body path ${right.path} collides with ${left.key}'s ${left.path}` })
  }
  // A query parameter is sent once: by one declared input or by the definition.
  const queryNames = [
    ...Object.entries(operation.input).filter(([, value]) => value.in === 'query')
      .map(([key, value]) => queryNameOf(key, value)),
    ...Object.keys(operation.fixed.query),
  ]
  const repeated = queryNames.filter((queryName, index) => queryNames.indexOf(queryName) !== index)
  for (const queryName of new Set(repeated)) {
    ctx.addIssue({ code: 'custom', path: ['fixed', 'query'], message: `Query parameter ${queryName} is sent twice` })
  }
  if (operation.bodyFormat === 'form') {
    for (const { key, path } of bodyPlaces) {
      const property = operation.input[key]
      if (path.includes('.') || property?.type === 'array') {
        ctx.addIssue({ code: 'custom', path: property ? ['input', key] : ['fixed', 'body'],
          message: 'A form body holds only top-level scalars' })
      }
    }
    for (const [path, value] of Object.entries(operation.fixed.body)) {
      if (Array.isArray(value)) ctx.addIssue({ code: 'custom', path: ['fixed', 'body', path], message: 'A form body holds only top-level scalars' })
    }
  }
})

/** The placeholders of a path template, in order. */
export const pathPlaceholders = (path: string): string[] =>
  [...path.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '')
export type ApiAppOperation = z.infer<typeof ApiAppOperationSchema>

export const ApiAppDefinitionSchema = z.object({
  slug,
  /** The catalogue row's fixed id, equal to its manifest entry's `catalogId`. */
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
  /** What a person enters besides the credential, when the service lives at the customer's own address. */
  connectionFields: ConnectionFieldsSchema.default([]),
  baseUrl,
  /** Fixed request headers the vendor requires, sent on every call. */
  headers: z.record(headerName, z.string().max(500).regex(/^[\x20-\x7e]*$/)).default({}),
  /**
   * Headers whose value is a connection field the person entered (Google Ads'
   * `login-customer-id`), sent only when the field holds a value.
   */
  fieldHeaders: z.record(headerName, z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/)).default({}),
  operations: z.array(ApiAppOperationSchema).min(1).max(100),
  /** The operation and arguments that prove a connection's credential, a read. */
  check: z.object({ operation: name, arguments: z.record(z.string(), z.unknown()) }).strict(),
}).strict().superRefine((definition, ctx) => {
  const names = definition.operations.map((operation) => operation.name)
  if (new Set(names).size !== names.length) {
    ctx.addIssue({ code: 'custom', path: ['operations'], message: 'Two operations share a name' })
  }
  if (definition.auth.method === 'basic') {
    for (const half of ['username', 'password'] as const) {
      const part = definition.auth[half]
      if (part.from !== 'field') continue
      const field = definition.connectionFields.find((candidate) => candidate.key === part.key)
      if (!field || !field.required || !['username', 'account_email', 'account_id'].includes(field.kind)) {
        ctx.addIssue({ code: 'custom', path: ['auth', half],
          message: 'A Basic half from a field names a required username, account_email or account_id field' })
      }
    }
  }
  const authHeader = credentialHeaderName(definition.auth)?.toLowerCase() ?? null
  for (const header of Object.keys(definition.headers)) {
    if (header.toLowerCase() === authHeader || header.toLowerCase() === 'host') {
      ctx.addIssue({ code: 'custom', path: ['headers', header], message: 'A fixed header cannot replace the credential or host' })
    }
  }
  const fieldsByKey = new Map(definition.connectionFields.map((field) => [field.key, field]))
  const fixedHeaders = new Set(Object.keys(definition.headers).map((header) => header.toLowerCase()))
  for (const [header, key] of Object.entries(definition.fieldHeaders)) {
    const lower = header.toLowerCase()
    if (lower === authHeader || lower === 'host' || fixedHeaders.has(lower)) {
      ctx.addIssue({ code: 'custom', path: ['fieldHeaders', header],
        message: 'A field header cannot replace the credential, the host or a fixed header' })
    }
    const field = fieldsByKey.get(key)
    if (!field || !connectionFieldFillsHeader(field)) {
      ctx.addIssue({ code: 'custom', path: ['fieldHeaders', header], message: `${key} is not a field sent as a header` })
    }
  }
  definition.operations.forEach((operation, index) => {
    for (const placeholder of pathPlaceholders(operation.path)) {
      const field = fieldsByKey.get(placeholder)
      if (operation.input[placeholder] && field) {
        ctx.addIssue({ code: 'custom', path: ['operations', index, 'path'],
          message: `{${placeholder}} names both an input and a connection field` })
      } else if (!operation.input[placeholder] && (!field || !field.required || !connectionFieldFillsSegment(field))) {
        ctx.addIssue({ code: 'custom', path: ['operations', index, 'path'],
          message: `Placeholder {${placeholder}} needs a required path input or a required path-segment field` })
      }
    }
  })
  const addresses: Array<[string[], string]> = [[['baseUrl'], definition.baseUrl]]
  if (definition.auth.method === 'oauth2') {
    addresses.push([['auth', 'authorizationUrl'], definition.auth.authorizationUrl],
      [['auth', 'tokenUrl'], definition.auth.tokenUrl])
  }
  for (const [path, address] of addresses) {
    const issue = addressTemplateIssue(address, definition.connectionFields)
    if (issue) ctx.addIssue({ code: 'custom', path, message: issue })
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
