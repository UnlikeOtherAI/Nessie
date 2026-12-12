import Ajv2020 from 'ajv/dist/2020.js'
import type { ValidateFunction } from 'ajv'
import { FIRST_PARTY_TOOL_EFFECT_META_KEY } from '@nessie/schemas'

import discovery from './google-analytics-discovery.json' with { type: 'json' }
import { readProviderJson } from './first-party-http.js'
import type { ProviderOperation } from './provider-operation.js'

type Schema = Record<string, unknown>
type Parameter = { at: 'path' | 'query'; schema: Schema; required?: boolean }
type Route = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  path: string
  params: Record<string, Parameter>
  scopes: string[]
  body?: string
}
type Contract = {
  service: 'analyticsadmin' | 'analyticsdata'
  version: 'v1alpha' | 'v1beta'
  methods: Record<string, Route>
  schemas: Record<string, Schema>
}

const contracts = discovery as unknown as Contract[]
const validator = new Ajv2020.default({ strict: true, ownProperties: true, inlineRefs: false })
const reportingReads = new Set(['runReport', 'batchRunReports', 'runPivotReport', 'batchRunPivotReports',
  'runRealtimeReport', 'runFunnelReport', 'checkCompatibility', 'query', 'runAccessReport', 'searchChangeHistoryEvents'])
const shortResource: Record<string, string> = {
  dataStreams: 'streams', measurementProtocolSecrets: 'measurementSecrets',
  sKAdNetworkConversionValueSchema: 'skAdNetworkSchema', displayVideo360AdvertiserLinkProposals: 'dv360LinkProposals',
}
const hosts = { analyticsadmin: 'https://analyticsadmin.googleapis.com/', analyticsdata: 'https://analyticsdata.googleapis.com/' }
const docs = { analyticsadmin: 'config/admin', analyticsdata: 'reporting/data' }
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function inputSchema(route: Route, schemas: Record<string, Schema>): Schema {
  const properties: Record<string, Schema> = {}
  const required: string[] = []
  for (const [name, param] of Object.entries(route.params)) {
    properties[name] = param.schema
    if (param.required) required.push(name)
  }
  const definitions: Record<string, Schema> = {}
  function visit(node: unknown) {
    if (!node || typeof node !== 'object') return
    if (isObject(node) && typeof node.$ref === 'string') {
      const ref = node.$ref.slice('#/$defs/'.length)
      if (Object.hasOwn(definitions, ref)) return
      const schema = schemas[ref]
      if (!schema) throw new Error('Missing GA4 Discovery schema ' + ref)
      definitions[ref] = schema
      visit(schema)
    } else Object.values(node).forEach(visit)
  }
  if (route.body) {
    properties.body = { $ref: '#/$defs/' + route.body }
    visit(properties.body)
  }
  return { type: 'object', additionalProperties: false, properties, required,
    ...(route.body ? { $defs: definitions } : {}) }
}

// Discovery templates contain Google resource names such as properties/123/dataStreams/456.
// Validate each segment before substitution. Query values go through URLSearchParams separately.
function requestUrl(contract: Contract, route: Route, args: Record<string, unknown>): string | null {
  let path = route.path
  const search = new URLSearchParams()
  for (const [name, param] of Object.entries(route.params)) {
    const value = args[name]
    if (param.at === 'path') {
      if (typeof value !== 'string') return null
      const segments = value.split('/')
      if (segments.some(segment => !/^[a-zA-Z0-9_.~-]+$/.test(segment) || segment === '.' || segment === '..')) return null
      path = path.replace('{+' + name + '}', segments.map(encodeURIComponent).join('/'))
        .replace('{' + name + '}', encodeURIComponent(value))
    } else if (value !== undefined) {
      for (const item of Array.isArray(value) ? value : [value]) search.append(name, String(item))
    }
  }
  if (/[{}]/.test(path)) return null
  return hosts[contract.service] + path + (search.size ? '?' + search.toString() : '')
}

type AnalyticsMethod = ProviderOperation & { scopes: string[] }

function bind(contract: Contract, id: string, route: Route): AnalyticsMethod {
  const parts = id.split('.')
  const method = parts.pop()!
  const read = route.method === 'GET' || reportingReads.has(method)
  const family = contract.service === 'analyticsadmin' ? 'admin' : 'data'
  const name = [family, contract.version.slice(2), ...parts.map(p => shortResource[p] ?? p), method].join('_')
  if (name.length > 64) throw new Error('GA4 tool name is too long: ' + name)
  const schema = inputSchema(route, contract.schemas)
  let validate: ValidateFunction | undefined
  const reference = 'https://developers.google.com/analytics/devguides/' + docs[contract.service]
    + '/v1/rest/' + contract.version + '/' + parts.join('.') + '/' + method
  return {
    scopes: route.scopes,
    descriptor: {
      name, title: 'GA4 ' + id, description: 'Google Analytics ' + contract.version + ' ' + id + '. ' + reference,
      inputSchema: schema,
      annotations: { readOnlyHint: read, destructiveHint: !read, idempotentHint: read },
      meta: { [FIRST_PARTY_TOOL_EFFECT_META_KEY]: read ? 'read' : 'write' },
    },
    async call(raw, c) {
      validate ??= validator.compile(schema)
      if (!isObject(raw) || !validate(raw)) return { success: false, output: 'Invalid Google Analytics operation arguments.' }
      const url = requestUrl(contract, route, raw)
      if (!url) return { success: false, output: 'Use the resource name shown in the Google Analytics tool schema.' }
      const result = await readProviderJson({ provider: 'Google Analytics', url, method: route.method,
        body: route.body ? raw.body ?? {} : undefined, accessToken: c.accessToken, http: c.http })
      if (!result.success) return result
      // A change-history response can embed a measurement protocol secret at any depth.
      return { success: true, output: JSON.stringify(JSON.parse(result.output),
        (key, value: unknown) => key === 'secretValue' ? undefined : value) }
    },
  }
}

export const analyticsDiscoveryOperations = contracts.flatMap(contract =>
  Object.entries(contract.methods).map(([id, route]) => bind(contract, id, route)))
