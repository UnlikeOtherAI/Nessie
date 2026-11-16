import { OdooConnectionConfigSchema } from '@nessie/schemas'
import { z } from 'zod'

import type { FirstPartyCall, FirstPartyToolResult } from '../first-party-providers.js'
import { readProviderJson } from './first-party-http.js'
import { readTool } from './read-tool.js'

const identifier = z.string().regex(/^[a-z][a-z0-9_.]{0,127}$/)
const fields = z.array(identifier).min(1).max(100)
const scalar = z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()])
const domainValue = z.union([scalar, z.array(scalar).max(100)])
const domain = z.array(z.union([
  z.enum(['&', '|', '!']),
  z.tuple([identifier, z.enum(['=', '!=', '>', '>=', '<', '<=', 'in', 'not in', 'like', 'ilike', '=like', '=ilike', 'child_of', 'parent_of']), domainValue]),
])).max(100)
const credential = OdooConnectionConfigSchema.extend({ apiKey: z.string().min(1).max(8192) }).strict()
const modelInput = { model: identifier }
const searchInput = { ...modelInput, domain: domain.default([]) }
const inputs = {
  connection_info: z.object({}).strict(),
  models_list: z.object({
    name: z.string().max(200).optional(), offset: z.number().int().min(0).max(1_000_000).default(0),
  }).strict(),
  fields_get: z.object({ ...modelInput, fields: fields.optional() }).strict(),
  records_search: z.object({
    ...searchInput, fields, limit: z.number().int().min(1).max(100).default(50),
    offset: z.number().int().min(0).max(1_000_000).default(0),
    order: z.string().regex(/^[a-z][a-z0-9_.]*( (asc|desc))?(, ?[a-z][a-z0-9_.]*( (asc|desc))?)*$/).max(500).optional(),
  }).strict(),
  records_read: z.object({ ...modelInput, ids: z.array(z.number().int().positive()).min(1).max(100), fields }).strict(),
  records_count: z.object(searchInput).strict(),
}
const modelSchema = { type: 'string', pattern: '^[a-z][a-z0-9_.]{0,127}$', description: 'Odoo model, such as res.partner or sale.order.' }
const fieldsSchema = { type: 'array', items: modelSchema, minItems: 1, maxItems: 100 }
const domainSchema = {
  type: 'array', maxItems: 100,
  description: 'Odoo domain: prefix operators &, |, ! or [field, operator, value] clauses. No Python expressions.',
  items: { oneOf: [
    { type: 'string', enum: ['&', '|', '!'] },
    { type: 'array', minItems: 3, maxItems: 3, items: {} },
  ] },
}
export const ODOO_TOOL_DESCRIPTORS = [
  readTool('connection_info', 'Read Odoo connection', 'Read the current Odoo user context. Requires Odoo 19+ JSON-2 API access.'),
  readTool('models_list', 'Find Odoo models', 'Find installed Odoo models visible to this account. Access to model metadata may need additional permissions.', {
    name: { type: 'string', maxLength: 200 }, offset: { type: 'integer', minimum: 0, maximum: 1_000_000 },
  }),
  readTool('fields_get', 'Read Odoo fields', 'Read field labels, types, relations and selection values before querying records.', {
    model: modelSchema, fields: fieldsSchema,
  }, ['model']),
  readTool('records_search', 'Search Odoo records', 'Search one model with a structured domain and explicit fields. Returns at most 100 records; use offset to continue.', {
    model: modelSchema, fields: fieldsSchema, domain: domainSchema,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    offset: { type: 'integer', minimum: 0, maximum: 1_000_000, default: 0 },
    order: { type: 'string', maxLength: 500 },
  }, ['model', 'fields']),
  readTool('records_read', 'Read Odoo records', 'Read up to 100 known record IDs with explicit fields. Odoo applies the connected account access rules.', {
    model: modelSchema, fields: fieldsSchema,
    ids: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 100 },
  }, ['model', 'ids', 'fields']),
  readTool('records_count', 'Count Odoo records', 'Count records matching a structured domain in one Odoo model.', {
    model: modelSchema, domain: domainSchema,
  }, ['model']),
]

/** The secure form seals destination and credential as one indivisible connection. */
export const sealOdooCredential = (apiKey: string, config: unknown): string =>
  JSON.stringify(credential.parse({ ...OdooConnectionConfigSchema.parse(config), apiKey }))

type OdooRequest = { model: string; method: string; body: Record<string, unknown> }
const requestFor = (name: string, raw: unknown): OdooRequest | null => {
  switch (name) {
    case 'connection_info':
      inputs.connection_info.parse(raw)
      return { model: 'res.users', method: 'context_get', body: {} }
    case 'models_list': {
      const args = inputs.models_list.parse(raw)
      return { model: 'ir.model', method: 'search_read', body: {
        domain: args.name ? [['name', 'ilike', args.name]] : [],
        fields: ['model', 'name'], limit: 100, offset: args.offset, order: 'model asc',
      } }
    }
    case 'fields_get': {
      const args = inputs.fields_get.parse(raw)
      return { model: args.model, method: 'fields_get', body: {
        ...(args.fields ? { allfields: args.fields } : {}),
        attributes: ['string', 'type', 'relation', 'selection', 'required', 'readonly'],
      } }
    }
    case 'records_search': {
      const { model, ...body } = inputs.records_search.parse(raw)
      return { model, method: 'search_read', body }
    }
    case 'records_read': {
      const { model, ...body } = inputs.records_read.parse(raw)
      return { model, method: 'read', body }
    }
    case 'records_count': {
      const { model, ...body } = inputs.records_count.parse(raw)
      return { model, method: 'search_count', body }
    }
    default: return null
  }
}

export const callOdooTool = async (
  name: string, raw: unknown, connection: FirstPartyCall,
): Promise<FirstPartyToolResult> => {
  let request: OdooRequest | null
  try { request = requestFor(name, raw) }
  catch { return { success: false, output: 'Invalid Odoo tool arguments. Check the tool schema.' } }
  if (!request) return { success: false, output: 'Unknown Odoo tool.' }
  let sealed: z.infer<typeof credential>
  try { sealed = credential.parse(JSON.parse(connection.accessToken)) }
  catch { return { success: false, output: 'This Odoo connection needs its server address and API key. Reconnect Odoo.' } }
  return readProviderJson({
    provider: 'Odoo', accessToken: sealed.apiKey,
    url: `${sealed.baseUrl}/json/2/${request.model}/${request.method}`, method: 'POST', body: request.body,
    headers: sealed.database ? { 'X-Odoo-Database': sealed.database } : {}, http: connection.http,
  })
}
