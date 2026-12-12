import type { McpTransportConfig } from '@nessie/schemas'

type RemoteMcpTransport = Exclude<McpTransportConfig, { transport: 'stdio' | 'first_party' | 'builtin' }>

/**
 * Only a dialled remote server receives signed request identity. A
 * first-party connector is not dialled, so there is no audience to sign for.
 */
const remoteTransport = (transport: McpTransportConfig): RemoteMcpTransport => {
  if (transport.transport === 'stdio') {
    throw new Error('Signed MCP request identity is unavailable for stdio transports.')
  }
  if (transport.transport === 'first_party') {
    throw new Error('Signed MCP request identity is unavailable for first-party transports.')
  }
  if (transport.transport === 'builtin') {
    throw new Error('Signed MCP request identity is unavailable for built-in apps.')
  }
  return transport
}

/**
 * Return the exact resource origin an HTTP/SSE/WS MCP server receives. UOA
 * resource delegations and signed caller context both bind to this origin.
 */
export const mcpTransportAudience = (transport: McpTransportConfig): string =>
  new URL(remoteTransport(transport).url).origin

/**
 * Add short-lived actor/provenance headers to a transport whose application
 * credential is already resolved. Identity headers may never replace
 * Authorization: the static app key and delegated caller are independent
 * proofs, and preserving that split is the purpose of this seam.
 */
export const applyMcpRequestIdentity = (
  input: McpTransportConfig,
  headers: Record<string, string>,
): McpTransportConfig => {
  const transport = remoteTransport(input)
  if (Object.keys(headers).some((name) => name.toLowerCase() === 'authorization')) {
    throw new Error('MCP request identity must not replace the application credential.')
  }
  const identityHeaderNames = new Set([
    'x-nessie-context',
    'x-uoa-delegation',
  ])
  const staleHeader = Object.keys(transport.headers ?? {}).find((name) =>
    identityHeaderNames.has(name.toLowerCase()))
  if (staleHeader) {
    throw new Error(
      `MCP transport contains stale request identity header ${staleHeader}.`,
    )
  }
  const suppliedIdentityHeaders = Object.keys(headers)
    .filter((name) => identityHeaderNames.has(name.toLowerCase()))
  if (
    new Set(suppliedIdentityHeaders.map((name) => name.toLowerCase())).size
    !== suppliedIdentityHeaders.length
  ) {
    throw new Error('MCP request identity contains duplicate header names.')
  }
  return {
    ...transport,
    headers: {
      ...(transport.headers ?? {}),
      ...headers,
    },
  }
}
