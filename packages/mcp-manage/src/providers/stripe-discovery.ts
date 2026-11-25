import Ajv2020 from 'ajv/dist/2020.js'
import type { ValidateFunction } from 'ajv'
import { FIRST_PARTY_TOOL_EFFECT_META_KEY } from '@nessie/schemas'

import type { FirstPartyCall } from '../first-party-providers.js'
import definitions from './stripe-discovery.json' with { type: 'json' }
import type { ProviderOperation } from './provider-operation.js'
import { stripeKeyMode, stripeRequest, stripeVersion, type StripeRequest } from './stripe-request.js'

type Schema = Record<string, unknown>
type Route = {
  name: string
  title: string
  method: StripeRequest['method']
  path: string
  host?: string
  encoding?: 'form' | 'json' | 'multipart'
  query?: string[]
  pdf?: boolean
  schema: Schema
}
type Contract = { version: string; schemas: Record<string, Schema>; operations: Route[] }
const contract = definitions as unknown as Contract
if (contract.version !== stripeVersion) throw new Error('Update the Stripe API contract and request version together.')
const ajv = new Ajv2020.default({ ownProperties: true, strict: true, strictRequired: false, inlineRefs: false })
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Each agent-facing schema includes only the component references this operation uses. */
function withReferences(schema: Schema) {
  const refs: Record<string, Schema> = {}
  function visit(node: unknown) {
    if (!node || typeof node !== 'object') return
    if (isObject(node) && typeof node.$ref === 'string') {
      const name = node.$ref.slice('#/$defs/'.length)
      if (Object.hasOwn(refs, name)) return
      const def = contract.schemas[name]
      if (!def) throw new Error('Missing Stripe schema ' + name)
      refs[name] = def
      visit(def)
    } else Object.values(node).forEach(visit)
  }
  visit(schema)
  return Object.keys(refs).length ? { ...schema, $defs: refs } : schema
}

/** Stripe's bracket notation is structural, so keys in caller-supplied maps cannot introduce brackets. */
function formFields(data: Record<string, unknown>): Record<string, string> {
  const pairs: Array<[string, string]> = []
  function append(key: string, value: unknown, depth: number) {
    if (depth > 24 || pairs.length > 10000) throw new Error('Stripe input is too large')
    if (value && typeof value === 'object') {
      const entries = Object.entries(value)
      if (!entries.length) pairs.push([key, ''])
      for (const [child, entry] of entries) {
        if (!child || /[[\]\x00-\x1f]/.test(child)) throw new Error('Invalid Stripe form field')
        append(key + '[' + child + ']', entry, depth + 1)
      }
    } else if (value !== undefined) pairs.push([key, value === null ? '' : String(value)])
  }
  for (const [key, value] of Object.entries(data)) append(key, value, 0)
  return Object.fromEntries(pairs)
}

const secretFields = /(?:^|_)(?:secret|token|password|cvc|cvv|pin|ssn|account_number|routing_number|id_number)(?:$|_)/
const credentialValue = /(?:\b(?:sk|rk|ek)_(?:test|live)_|\bwhsec_|_secret_)[A-Za-z0-9]+/
function publicResult(path: string, output: string): string {
  // Secret Store uses the generic 'payload' field. Issuing cards can optionally include PAN.
  return JSON.stringify(JSON.parse(output), function(this: Record<string, unknown>, key, value: unknown) {
    if (secretFields.test(key) || key === 'number' && this.object === 'issuing.card'
      || (key === 'payload' && (path.startsWith('/v1/apps/secrets') || this.object === 'apps.secret'))
      || (key === 'url' || key.endsWith('_url')) && typeof value === 'string'
        && /(?:\?|\b(?:connect|checkout|billing|invoice|verify|files)\.stripe\.com\/)/i.test(value)
      || typeof value === 'string' && credentialValue.test(value)) return undefined
    return value
  })
}

async function upload(c: FirstPartyCall, body: Record<string, unknown>) {
  if (!c.loadAttachment || typeof body.file !== 'string') return null
  const attachment = await c.loadAttachment(body.file, { maxBytes: 10 * 1024 * 1024 })
  if (attachment.kind !== 'file') return null
  const rest = { ...body }
  delete rest.file
  const data = new FormData()
  for (const [key, value] of Object.entries(formFields(rest))) data.append(key, value)
  const { bytes, fileName, mime } = attachment.file
  data.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), fileName)
  return data
}

function bind(route: Route): ProviderOperation {
  const read = route.method === 'GET'
  const schema = withReferences(route.schema)
  let validate: ValidateFunction | undefined
  return {
    descriptor: {
      name: route.name, title: route.title, description: route.title + '. Stripe ' + route.method + ' ' + route.path,
      inputSchema: schema, annotations: { readOnlyHint: read, destructiveHint: !read, idempotentHint: read },
      meta: { [FIRST_PARTY_TOOL_EFFECT_META_KEY]: read ? 'read' : 'write' },
    },
    async call(raw, c) {
      validate ??= ajv.compile(schema)
      if (!isObject(raw) || !validate(raw)) return { success: false, output: 'Invalid Stripe operation arguments.' }
      const path = route.path.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(String(raw[key])))
      const request: StripeRequest = { method: route.method, url: (route.host ?? 'https://api.stripe.com') + path }
      if (typeof raw.idempotencyKey === 'string') request.idempotencyKey = raw.idempotencyKey
      try {
        const query = Object.fromEntries((route.query ?? []).filter(key => key in raw).map(key => [key, raw[key]]))
        const search = new URLSearchParams(formFields(query))
        if (search.size) request.url += '?' + search.toString()
        if (route.pdf) request.pdfSlice = { offset: Number(raw.offset ?? 0), length: Number(raw.length ?? 4096) }
        if (route.method === 'POST' && path.startsWith('/v2/')) request.body = {}
        if (isObject(raw.body)) {
          if (route.encoding === 'multipart') {
            if (stripeKeyMode(c.accessToken) !== 'test') return { success: false, output: 'Use a Stripe sandbox key to upload files.' }
            const data = await upload(c, raw.body)
            if (!data) return { success: false, output: 'Choose a readable Nessie attachment of up to 10 MiB.' }
            request.multipart = data
          } else {
            request.bodyFormat = route.encoding
            request.body = route.encoding === 'form' ? formFields(raw.body) : raw.body
          }
        }
      } catch {
        return { success: false, output: 'Stripe could not encode these fields. Check the field names and size.' }
      }
      const result = await stripeRequest(c, request)
      return result.success && !route.pdf ? { ...result, output: publicResult(route.path, result.output) } : result
    },
  }
}

export const stripeDiscoveryOperations = contract.operations.map(bind)
