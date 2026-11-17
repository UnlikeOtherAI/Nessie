import type { McpToolDescriptor } from '@nessie/mcp-client'
import {
  operationInputSchema,
  operationJsonSchema,
  type ApiAppDefinition,
  type ApiAppOperation,
} from '@nessie/api-apps'
import { FIRST_PARTY_TOOL_EFFECT_META_KEY } from '@nessie/schemas'

import type { FirstPartyCall, FirstPartyToolResult } from '../first-party-providers.js'
import { readProviderJson } from './first-party-http.js'

/**
 * The one executor every API app definition runs through
 * (docs/standards/api-apps.md). The address is the definition's base plus its
 * path template, each placeholder filled with an encoded value; the call goes
 * through the shared first-party sender (pinned DNS, no redirect, 30 seconds,
 * 2 MiB), with the credential placed as the definition says.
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

export type ApiAppRequest = { url: string; method: ApiAppOperation['method']; body?: Record<string, unknown> }

/**
 * Build one call from already validated arguments. Returns null when a value
 * cannot be placed, and refuses any address whose origin or path is not
 * exactly the one the template describes.
 */
export const buildApiAppRequest = (
  definition: Pick<ApiAppDefinition, 'baseUrl'>,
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
    if (property.in === 'query') url.searchParams.set(key, String(value))
    if (property.in === 'body') body[key] = value
  }
  const hasBody = Object.values(operation.input).some((property) => property.in === 'body')
  return { url: url.toString(), method: operation.method, ...(hasBody ? { body } : {}) }
}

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
  const request = buildApiAppRequest(definition, operation, args)
  if (!request) return { success: false, output: 'A value cannot be used in this address. Nothing was sent.' }
  return readProviderJson({
    provider: definition.name,
    url: request.url,
    method: request.method,
    ...(request.body ? { body: request.body } : {}),
    accessToken: connection.accessToken,
    credentialHeader: definition.auth.method === 'api_key'
      ? { name: definition.auth.headerName, prefix: definition.auth.valuePrefix }
      : { name: 'Authorization', prefix: 'Bearer ' },
    headers: definition.headers,
    ...(connection.http ? { http: connection.http } : {}),
  })
}
