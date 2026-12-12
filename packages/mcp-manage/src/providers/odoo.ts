import { z } from 'zod/v4'
import { connectionFieldSetOf, openSealedConnection } from '../connection-fields.js'
import type { FirstPartyCall, FirstPartyToolResult } from '../first-party-providers.js'
import { readProviderJson } from './first-party-http.js'
import { operation } from './provider-operation.js'

const model = z.string().regex(/^[a-z][a-z0-9_.]{0,127}$/)
const id = z.number().int().positive()
const ids = z.array(id).min(1).max(100)
const fields = z.array(model).min(1).max(100)
const offset = z.number().int().min(0).max(1_000_000).default(0)
const context = z.strictObject({
  allowed_company_ids: ids.optional().describe('Authorized company IDs, with the current company first.'),
  active_test: z.boolean().optional().describe('Set false to include archived records.'),
  lang: z.string().regex(/^[a-z]{2,3}(_[A-Z][A-Za-z0-9]{1,7})?(@[a-z]+)?$/).optional().describe('Language code for translated fields, such as en_US.'),
  tz: z.string().regex(/^[A-Za-z0-9_+\-]+(\/[A-Za-z0-9_+\-]+){0,2}$/).max(64).optional().describe('IANA time zone, such as Europe/Prague.'),
}).optional()
const scalar = z.union([z.string().max(4000), z.number(), z.boolean(), z.null()])
const domain = z.array(z.union([
  z.enum(['&', '|', '!']),
  z.tuple([model, z.enum(['=', '!=', '>', '>=', '<', '<=', '=?', 'in', 'not in', 'like', 'not like', 'ilike', 'not ilike', '=like', '=ilike',
    'child_of', 'parent_of']),
    z.union([scalar, z.array(scalar).max(100)])]),
])).max(100).default([])
const fieldName = z.string().regex(/^[a-z][a-z0-9_]{0,127}$/)
const value = z.union([z.string().max(32_000), z.number(), z.boolean(), z.null()])
const childFields = z.record(fieldName, value)
const zero = z.literal(0)
const command = z.union([
  z.tuple([zero, zero, childFields]),
  z.tuple([z.literal(1), id, childFields]),
  z.tuple([z.literal([2, 3, 4]), id, zero]),
  z.tuple([z.literal(5), zero, zero]),
  z.tuple([z.literal(6), zero, z.array(id).max(100)]),
]).describe('Odoo relation command. Operation 2 deletes the related record. Operations 3, 5 and 6 remove links and can delete cascading child records.')
const values = z.record(fieldName, z.union([value, z.array(command).max(100)]))
const search = { model, domain, context }

const workflows = [
  ['sale_order_confirm', 'Confirm sales quotations', 'sale.order', 'action_confirm', 'Confirm quotations as sales orders and trigger their configured fulfillment.'],
  ['purchase_order_confirm', 'Confirm purchase orders', 'purchase.order', 'button_confirm', 'Confirm requests for quotation or submit them for purchase approval.'],
  ['purchase_order_approve', 'Approve purchase orders', 'purchase.order', 'button_approve', 'Approve purchase orders waiting for manager authorization in Odoo.'],
] as const

const operations = [
  operation('connection_info', 'Read Odoo connection', 'Read the current Odoo user context. Requires Odoo 19+ JSON-2 API access.', 'read',
    {}, (_, c) => send({ model: 'res.users', method: 'context_get', body: {} }, c)),
  operation('models_list', 'Find Odoo models', 'Find installed models by technical name or display name. Odoo controls metadata access.', 'read',
    { name: z.string().max(200).optional(), offset, context }, (a, c) => send({ model: 'ir.model', method: 'search_read', body: {
      domain: a.name ? ['|', ['model', 'ilike', a.name], ['name', 'ilike', a.name]] : [],
      fields: ['model', 'name'], limit: 100, offset: a.offset, order: 'model asc', context: a.context,
    } }, c)),
  operation('fields_get', 'Read Odoo fields', 'Read field labels, types, relations and selection values.', 'read',
    { model, fields: fields.optional(), context }, (a, c) => send({ model: a.model, method: 'fields_get', body: {
      allfields: a.fields, context: a.context, attributes: ['string', 'type', 'relation', 'selection', 'required', 'readonly'],
    } }, c)),
  operation('methods_list', 'Find Odoo model methods',
    'List public method signatures from this database’s installed modules. Requires Odoo API documentation access.', 'read',
    { model, method: fieldName.optional(), offset, limit: z.number().int().min(1).max(100).default(50) },
    async (a, c) => {
      const result = await send({ model: a.model, documentation: true }, c)
      if (!result.success) return result
      const doc = JSON.parse(result.output) as { model?: unknown; methods?: unknown } | null
      if (doc?.model !== a.model || !doc.methods || typeof doc.methods !== 'object' || Array.isArray(doc.methods)) {
        return { success: false, output: 'Odoo returned an invalid model description.' }
      }
      const methods = Object.entries(doc.methods).filter(([name]) => fieldName.safeParse(name).success
        && (!a.method || a.method === name)).sort(([left], [right]) => left.localeCompare(right))
      const page = methods.slice(a.offset, a.offset + a.limit).map(([name, spec]) => ({
        name, signature: typeof spec?.signature === 'string' ? spec.signature.slice(0, 2000) : null,
        module: typeof spec?.module === 'string' ? spec.module.slice(0, 128) : null,
      }))
      const next = a.offset + page.length
      const nextOffset = next < methods.length ? next : null
      return { success: true, output: JSON.stringify({ model: a.model, methods: page, nextOffset }) }
    }),
  operation('records_search', 'Search Odoo records', 'Search one model with explicit fields. Continue with offset.', 'read',
    { ...search, fields, limit: z.number().int().min(1).max(100).default(50), offset,
      order: z.string()
        .regex(/^[a-z][a-z0-9_.]*( (asc|desc))?(, ?[a-z][a-z0-9_.]*( (asc|desc))?)*$/).max(500).optional() },
    ({ model, ...body }, c) => send({ model, method: 'search_read', body }, c)),
  operation('records_read', 'Read Odoo records', 'Read selected fields on up to 100 records by ID.', 'read',
    { model, ids, fields, context }, ({ model, ...body }, c) => send({ model, method: 'read', body }, c)),
  operation('records_count', 'Count Odoo records', 'Count records matching an Odoo domain.', 'read',
    search, ({ model, ...body }, c) => send({ model, method: 'search_count', body }, c)),
  operation('records_create', 'Create Odoo records', 'Create records with the supplied field values. Relational commands may also change or delete related records.', 'write',
    { model, records: z.array(values).min(1).max(100), context },
    (a, c) => send({ model: a.model, method: 'create', body: { vals_list: a.records, context: a.context } }, c)),
  operation('records_update', 'Update Odoo records', 'Change the selected records. Relational commands may also change or delete related records.', 'write',
    { model, ids, values, context }, (a, c) => send({ model: a.model, method: 'write', body: { ids: a.ids, vals: a.values, context: a.context } }, c)),
  operation('records_delete', 'Delete Odoo records', 'Delete the selected records from this model.', 'write',
    { model, ids, context }, ({ model, ...body }, c) => send({ model, method: 'unlink', body }, c)),
  ...workflows.map(([name, title, model, method, description]) => operation(name, title, description, 'write',
    { ids, context }, (body, c) => send({ model, method, body }, c))),
]

export const ODOO_TOOL_DESCRIPTORS = operations.map(op => op.descriptor)

export const callOdooTool = async (
  name: string, raw: unknown, connection: FirstPartyCall,
): Promise<FirstPartyToolResult> =>
  operations.find(op => op.descriptor.name === name)?.call(raw, connection) ?? { success: false, output: 'Unknown Odoo tool.' }

type OdooRequest =
  | { model: string; method: string; body: Record<string, unknown> }
  | { model: string; documentation: true }

async function send(request: OdooRequest, connection: FirstPartyCall): Promise<FirstPartyToolResult> {
  // The server, database and key are sealed as one connection (`connection-fields.ts`).
  const sealed = openSealedConnection(connectionFieldSetOf({ provider: 'odoo' }), connection.accessToken)
  if (!sealed) return { success: false, output: 'This Odoo connection needs its server address and API key. Reconnect Odoo.' }
  const { baseUrl, database } = sealed.values
  const documentation = 'documentation' in request
  return readProviderJson({
    provider: 'Odoo', accessToken: sealed.credential,
    url: documentation ? `${baseUrl}/doc-bearer/${request.model}.json` : `${baseUrl}/json/2/${request.model}/${request.method}`,
    method: 'POST', body: documentation ? {} : request.body,
    headers: database ? { 'X-Odoo-Database': database } : {}, http: connection.http,
  })
}
