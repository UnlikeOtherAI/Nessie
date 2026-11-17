import {
  assertSafeUrl,
  pinnedFetch,
  UrlSafetyError,
  type ResolveHost,
} from '@nessie/runtime'
import {
  McpTransportConfigSchema,
  type McpServerAuthConfig,
  type McpTransportConfig,
} from '@nessie/schemas'

export const MCP_SECURITY_ERROR_CODES = {
  STDIO_DISABLED: 'MCP_STDIO_DISABLED',
  URL_UNSAFE: 'MCP_URL_UNSAFE',
  TRANSPORT_CONFIG_INVALID: 'MCP_TRANSPORT_CONFIG_INVALID',
  /** A first-party connector has nothing to dial; its tools run inside Nessie. */
  FIRST_PARTY_NOT_DIALLED: 'MCP_FIRST_PARTY_NOT_DIALLED',
  /** The first-party transport is Nessie's to write, on its own catalogue entries only. */
  FIRST_PARTY_RESERVED: 'MCP_FIRST_PARTY_RESERVED',
  /** A built-in app lists a Nessie connector; there is nothing to dial. */
  BUILTIN_NOT_DIALLED: 'MCP_BUILTIN_NOT_DIALLED',
  /** The built-in transport is Nessie's to write, on its own catalogue entries only. */
  BUILTIN_RESERVED: 'MCP_BUILTIN_RESERVED',
} as const

export class McpSecurityError extends Error {
  override readonly name = 'McpSecurityError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

export type McpUrlSafetyOptions = {
  resolveHost?: ResolveHost
}

export const parseMcpUserTransportConfig = (
  value: unknown,
): McpTransportConfig | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.transport === undefined) return null

  const parsed = McpTransportConfigSchema.safeParse(record)
  if (!parsed.success) {
    throw new McpSecurityError(
      MCP_SECURITY_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      `Invalid MCP transport config: ${parsed.error.issues[0]?.message ?? 'shape mismatch'}`,
    )
  }
  return parsed.data
}

export const assertMcpUrlSafe = async (
  rawUrl: string,
  options: McpUrlSafetyOptions = {},
): Promise<URL> => {
  try {
    return await assertSafeUrl(rawUrl, options)
  } catch (error) {
    if (error instanceof UrlSafetyError) {
      throw new McpSecurityError(
        MCP_SECURITY_ERROR_CODES.URL_UNSAFE,
        error.message,
      )
    }
    throw error
  }
}

/**
 * Outbound HTTP for MCP control-plane calls (OAuth exchange/refresh, metadata
 * discovery, dynamic client registration). Validating the URL and then calling
 * plain `fetch` leaves a rebinding window between the check and the socket, so
 * every one of those calls goes through here instead: resolve once, then pin the
 * connection to the vetted IPs.
 *
 * Deliberately `pinnedFetch`, not `safeFetch`: these callers already pass
 * `redirect: 'manual'` and decide for themselves what a 3xx means (a token
 * endpoint that redirects is a failed exchange, not a hop to chase). Pinning
 * must not silently turn that into redirect-following.
 */
export const mcpSafeFetch = async (
  rawUrl: string | URL,
  init?: RequestInit,
  options: McpUrlSafetyOptions = {},
): Promise<Response> => {
  try {
    return await pinnedFetch(rawUrl, init, options)
  } catch (error) {
    if (error instanceof UrlSafetyError) {
      throw new McpSecurityError(
        MCP_SECURITY_ERROR_CODES.URL_UNSAFE,
        error.message,
      )
    }
    throw error
  }
}

/**
 * `mcpSafeFetch` shaped as a drop-in for the global `fetch`, so the helpers that
 * take an injectable `fetchImpl` default to a pinned transport instead of the
 * unpinned platform one.
 */
export const pinnedMcpFetch: typeof fetch = async (input, init) => {
  const target = input instanceof Request ? input.url : input
  return mcpSafeFetch(target, init)
}

/**
 * May the MCP client dial this transport? Asked immediately before every
 * connection opens. A first-party transport is never dialled — its tools run
 * in-process — so reaching here with one is refused, not waved through.
 */
export const assertMcpTransportSafe = async (
  config: McpTransportConfig,
  options: McpUrlSafetyOptions = {},
): Promise<void> => {
  switch (config.transport) {
    case 'stdio':
      throw new McpSecurityError(
        MCP_SECURITY_ERROR_CODES.STDIO_DISABLED,
        'MCP stdio transport is disabled for user-authored connectors',
      )
    case 'http':
    case 'sse':
    case 'ws':
      await assertMcpUrlSafe(config.url, options)
      return
    case 'first_party':
      throw new McpSecurityError(
        MCP_SECURITY_ERROR_CODES.FIRST_PARTY_NOT_DIALLED,
        'A first-party connector is never dialled over MCP; its tools run inside Nessie',
      )
    case 'builtin':
      throw new McpSecurityError(
        MCP_SECURITY_ERROR_CODES.BUILTIN_NOT_DIALLED,
        'A built-in app is never dialled over MCP; it connects on its Integrations page',
      )
    default: {
      const _never: never = config
      void _never
    }
  }
}

/**
 * May a person author this transport, on a catalogue entry or an instance?
 * The first-party and built-in arms are refused outright: only Nessie's own seed writes it,
 * which is what makes "this connector is first-party" a fact about Nessie's
 * code rather than a claim a connector can make.
 */
export const assertUserAuthoredMcpTransportSafe = async (
  value: unknown,
  options: McpUrlSafetyOptions = {},
): Promise<void> => {
  const config = parseMcpUserTransportConfig(value)
  if (!config) return
  if (config.transport === 'first_party') {
    throw new McpSecurityError(
      MCP_SECURITY_ERROR_CODES.FIRST_PARTY_RESERVED,
      'The first-party transport is reserved for connectors Nessie ships',
    )
  }
  if (config.transport === 'builtin') {
    throw new McpSecurityError(
      MCP_SECURITY_ERROR_CODES.BUILTIN_RESERVED,
      'The built-in transport is reserved for apps Nessie ships',
    )
  }
  await assertMcpTransportSafe(config, options)
}

/**
 * A connection to a first-party entry takes no transport of its own: the
 * entry's transport is the whole of it, so no instance can point a
 * first-party connector's credential at an address. Its organisation is
 * written later, by the connect flow (`writeFirstPartyTenant`).
 */
export const assertFirstPartyInstanceTransport = (value: unknown): void => {
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0) {
    throw new McpSecurityError(
      MCP_SECURITY_ERROR_CODES.FIRST_PARTY_RESERVED,
      'A first-party connection takes no transport override',
    )
  }
}

export const assertMcpAuthUrlsSafe = async (
  config: McpServerAuthConfig,
  options: McpUrlSafetyOptions = {},
): Promise<void> => {
  if (config.method !== 'oauth2') return
  // Dynamic-mode configs carry no static URLs — endpoints are discovered from
  // server metadata and SSRF-checked at discovery time instead.
  if (config.authorizationUrl) {
    await assertMcpUrlSafe(config.authorizationUrl, options)
  }
  if (config.tokenUrl) {
    await assertMcpUrlSafe(config.tokenUrl, options)
  }
  if (config.refreshUrl) {
    await assertMcpUrlSafe(config.refreshUrl, options)
  }
}
