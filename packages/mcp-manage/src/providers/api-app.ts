import type { McpToolDescriptor } from '@nessie/mcp-client'
import {
  bodyPathOf,
  operationInputSchema,
  operationJsonSchema,
  queryNameOf,
  type ApiAppDefinition,
  type ApiAppItem,
  type ApiAppNestedItem,
  type ApiAppOperation,
  type ApiAppProperty,
} from '@nessie/api-apps'
import {
  connectionFieldFillsSegment,
  FIRST_PARTY_TOOL_EFFECT_META_KEY,
  fillAddressTemplate,
  type ConnectionField,
  type ConnectionFieldValues,
} from '@nessie/schemas'

import { openSealedConnection } from '../connection-fields.js'
import type { FirstPartyCall, FirstPartyToolResult } from '../first-party-providers.js'
import { readProviderJson, type ProviderCredentialHeader } from './first-party-http.js'

/**
 * The one executor every API app definition runs through
 * (docs/standards/api-apps.md). The address is the definition's base — filled
 * from the connection's sealed fields when it lives at the customer's own
 * address — plus its path template, each placeholder filled with an encoded
 * value; the call goes through the shared first-party sender (pinned DNS, no
 * redirect, 30 seconds, 2 MiB), with the credential placed as the definition
 * says. An address that carries the credential exists only inside this call.
 */

/** The definition's operations, as the descriptors a probe would have returned. */
export const apiAppToolDescriptors = (definition: ApiAppDefinition): McpToolDescriptor[] =>
  definition.operations.map((operation) => ({
    name: operation.name,
    title: operation.title,
    description: operation.description,
    inputSchema: operationJsonSchema(operation),
    annotations: {
      readOnlyHint: operation.effect === 'read',
      destructiveHint: operation.effect === 'write',
      idempotentHint: operation.effect === 'read',
    },
    meta: { [FIRST_PARTY_TOOL_EFFECT_META_KEY]: operation.effect },
  }))

/** One path value as a whole segment: encoded, and never a dot segment that would climb the path. */
const pathSegment = (value: unknown): string | null => {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : null
  if (text === null || text === '' || text === '.' || text === '..') return null
  return encodeURIComponent(text)
}

/** Place a value at a dot path, creating the objects on the way. Paths are disjoint by the schema. */
const setAtPath = (target: Record<string, unknown>, path: string[], value: unknown): void => {
  let node = target
  for (const segment of path.slice(0, -1)) {
    const next = node[segment]
    node = (next && typeof next === 'object' ? next : (node[segment] = {})) as Record<string, unknown>
  }
  node[path[path.length - 1] ?? ''] = value
}

/**
 * A list as it is sent: each listed object built from its declared fields —
 * a field that is itself a list built the same way, one level down — and the
 * definition's fixed values.
 */
const listValue = (items: ApiAppItem | ApiAppNestedItem, value: unknown): unknown => {
  if (items.type !== 'object' || !Array.isArray(value)) return value
  const { properties, fixed } = items
  return value.map((element: Record<string, unknown>) => {
    const built: Record<string, unknown> = {}
    for (const [key, field] of Object.entries(properties)) {
      if (element[key] === undefined) continue
      const placed = field.type === 'array' ? listValue(field.items, element[key]) : element[key]
      setAtPath(built, (field.path ?? key).split('.'), placed)
    }
    for (const [path, fixedValue] of Object.entries(fixed)) setAtPath(built, path.split('.'), fixedValue)
    return built
  })
}

/** A body value as it is sent. */
const bodyValue = (property: ApiAppProperty, value: unknown): unknown =>
  property.type === 'array' ? listValue(property.items, value) : value

/**
 * An operation path with its connection-field placeholders filled from the
 * sealed values (WhatsApp's `/{phoneNumberId}/messages`). A field may stand
 * only where its kind fills a whole segment, and its value is checked again;
 * null when one cannot be placed.
 */
export const fillOperationFields = (
  path: string,
  fields: readonly ConnectionField[],
  values: ConnectionFieldValues,
): string | null => {
  let unplaceable = false
  const filled = path.replace(/\{([a-z][A-Za-z0-9_]*)\}/g, (match, key: string) => {
    const field = fields.find((candidate) => candidate.key === key)
    if (!field) return match
    const value = values[key]
    if (!connectionFieldFillsSegment(field) || !value || !new RegExp(field.pattern).test(value)) unplaceable = true
    return pathSegment(value) ?? ''
  })
  return unplaceable ? null : filled
}

export type ApiAppRequest = {
  url: string
  method: ApiAppOperation['method']
  body?: Record<string, unknown>
  bodyFormat: ApiAppOperation['bodyFormat']
}

/**
 * Build one call from already validated arguments and a base already filled
 * from the connection. Returns null when a value cannot be placed, and refuses
 * any address whose origin or path is not exactly the one the template
 * describes.
 */
export const buildApiAppRequest = (
  definition: { baseUrl: string },
  operation: ApiAppOperation,
  args: Record<string, unknown>,
): ApiAppRequest | null => {
  let unplaceable = false
  const path = operation.path.replace(/\{([a-z][a-z0-9_]*)\}/g, (_match, key: string) => {
    const segment = pathSegment(args[key])
    if (segment === null) unplaceable = true
    return segment ?? ''
  })
  if (unplaceable) return null
  const base = new URL(definition.baseUrl)
  const expectedPath = `${base.pathname === '/' ? '' : base.pathname}${path}`
  const url = new URL(`${base.origin}${expectedPath}`)
  if (url.origin !== base.origin || url.pathname !== expectedPath) return null
  const body: Record<string, unknown> = {}
  for (const [key, property] of Object.entries(operation.input)) {
    const value = args[key]
    if (value === undefined) continue
    if (property.in === 'query') url.searchParams.set(queryNameOf(key, property), String(value))
    if (property.in === 'body') setAtPath(body, bodyPathOf(key, property), bodyValue(property, value))
  }
  // The definition's own values go in last; the schema keeps their places apart from every input's.
  const { fixed } = operation
  for (const [queryName, value] of Object.entries(fixed.query)) url.searchParams.set(queryName, String(value))
  for (const [path, value] of Object.entries(fixed.body)) setAtPath(body, path.split('.'), value)
  const hasBody = Object.values(operation.input).some((property) => property.in === 'body')
    || Object.keys(fixed.body).length > 0
  return {
    url: url.toString(), method: operation.method, bodyFormat: operation.bodyFormat, ...(hasBody ? { body } : {}),
  }
}

/** A credential the sender can place: printable, no spaces, bounded. */
const PRINTABLE = /^[\x21-\x7e]{1,8192}$/

/**
 * The credential in a path segment. `encodeURIComponent` keeps the token one
 * segment; a colon is a legal path character (RFC 3986 `pchar`) and stays as
 * written, because Telegram's tokens contain one.
 */
const credentialSegment = (prefix: string, credential: string): string =>
  `${prefix}${encodeURIComponent(credential).replace(/%3A/gi, ':')}`

type Placement = { url: string; accessToken: string; credentialHeader: ProviderCredentialHeader | null }

/**
 * Where the credential goes for this definition (its base already filled),
 * with the connection's field values for a Basic half that names one, or null
 * when it cannot be placed safely.
 */
const placeCredential = (
  definition: ApiAppDefinition,
  url: string,
  stored: string,
  values: Readonly<Record<string, string>>,
): Placement | null => {
  const auth = definition.auth
  const removeSpaces = auth.method === 'basic' && [auth.username, auth.password]
    .some((part) => part.from === 'credential' && part.removeSpaces)
  const credential = removeSpaces ? stored.replace(/ /g, '') : stored
  if (!PRINTABLE.test(credential)) return null
  switch (auth.method) {
    case 'api_key': return { url, accessToken: credential, credentialHeader: { name: auth.headerName, prefix: auth.valuePrefix } }
    case 'bearer': case 'oauth2':
      return { url, accessToken: credential, credentialHeader: { name: 'Authorization', prefix: 'Bearer ' } }
    case 'basic': {
      const half = (part: typeof auth.username): string | undefined => part.from === 'credential' ? credential
        : part.from === 'fixed' ? part.value : values[part.key]
      const username = half(auth.username)
      const password = half(auth.password)
      if (!username || !password || username.includes(':')) return null
      const pair = Buffer.from(`${username}:${password}`, 'utf8').toString('base64')
      return { url, accessToken: pair, credentialHeader: { name: 'Authorization', prefix: 'Basic ' } }
    }
    case 'path_token': {
      const target = new URL(url)
      const base = new URL(definition.baseUrl)
      const basePath = base.pathname === '/' ? '' : base.pathname
      if (!target.pathname.startsWith(`${basePath}/`)) return null
      target.pathname = `${basePath}/${credentialSegment(auth.segmentPrefix, credential)}${target.pathname.slice(basePath.length)}`
      return { url: target.toString(), accessToken: credential, credentialHeader: null }
    }
    default: return null
  }
}

const RECONNECT = (definition: ApiAppDefinition) =>
  `This ${definition.name} connection needs its details again. Reconnect ${definition.name}.`

/** Run one operation. Invalid input throws `ZodError`, which `callFirstPartyTool` answers. */
export const callApiAppTool = async (
  definition: ApiAppDefinition,
  toolName: string,
  raw: unknown,
  connection: FirstPartyCall,
): Promise<FirstPartyToolResult> => {
  const operation = definition.operations.find((candidate) => candidate.name === toolName)
  if (!operation) return { success: false, output: `Unknown ${definition.name} tool.` }
  const args = operationInputSchema(operation).parse(raw ?? {}) as Record<string, unknown>
  let credential = connection.accessToken
  let baseUrl = definition.baseUrl
  let values: Readonly<Record<string, string>> = {}
  if (definition.connectionFields.length) {
    const opened = openSealedConnection({ fields: definition.connectionFields, addresses: [definition.baseUrl] },
      connection.accessToken)
    const filled = opened && fillAddressTemplate(definition.baseUrl, definition.connectionFields, opened.values)
    if (!opened || !filled) return { success: false, output: RECONNECT(definition) }
    credential = opened.credential
    values = opened.values
    baseUrl = filled
  }
  const path = fillOperationFields(operation.path, definition.connectionFields, values)
  if (path === null) return { success: false, output: RECONNECT(definition) }
  const request = buildApiAppRequest({ baseUrl }, { ...operation, path }, args)
  if (!request) return { success: false, output: 'A value cannot be used in this address. Nothing was sent.' }
  const placed = placeCredential({ ...definition, baseUrl }, request.url, credential, values)
  if (!placed) return { success: false, output: RECONNECT(definition) }
  // A field header carries a value the person entered, checked by its kind; it is sent only when there is one.
  const fieldHeaders = Object.fromEntries(Object.entries(definition.fieldHeaders)
    .flatMap(([header, key]) => values[key] ? [[header, values[key]]] : []))
  return readProviderJson({
    provider: definition.name,
    url: placed.url,
    method: request.method,
    ...(request.body ? { body: request.body, bodyFormat: request.bodyFormat } : {}),
    accessToken: placed.accessToken,
    credentialHeader: placed.credentialHeader,
    headers: { ...definition.headers, ...fieldHeaders },
    ...(connection.http ? { http: connection.http } : {}),
  })
}
