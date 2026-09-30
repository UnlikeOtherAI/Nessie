import { TeamScopeError } from '@nessie/db'
import {
  assertSafeUrl,
  currentTeamAuthority,
  freshTeamAuthority,
  withTeamAuthority,
  pinnedFetch,
  UrlSafetyError,
  type ResolveHost,
  recheckOriginalMcpExecution,
  type OriginalMcpExecution,
  assertOriginalMcpCredentialUse,
  type OriginalMcpCredentialUse,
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
    default: {
      const _never: never = config
      void _never
    }
  }
}

export const assertUserAuthoredMcpTransportSafe = async (
  value: unknown,
  options: McpUrlSafetyOptions = {},
): Promise<void> => {
  const config = parseMcpUserTransportConfig(value)
  if (!config) return
  await assertMcpTransportSafe(config, options)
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

/** Retain the genuine original source through DNS, provider effects and retained response bytes. */
export const createOriginalTeamMcpFetch = async (
  options: McpUrlSafetyOptions & {
    fetchImpl?: typeof fetch
    originalExecution?: OriginalMcpExecution
    originalCredentialUse?: OriginalMcpCredentialUse
    /** Additional private target liveness restriction; never a substitute for original admission. */
    revalidate?: () => Promise<void>
  } = {},
): Promise<typeof fetch> => {
  const { resolveHost, fetchImpl, originalExecution, originalCredentialUse, revalidate } = options
  const original = currentTeamAuthority()
  if (!original) throw new TeamScopeError()
  await freshTeamAuthority()
  const verify = async (): Promise<void> => {
    await withTeamAuthority(original, async () => {
      await freshTeamAuthority()
      if (originalExecution) await recheckOriginalMcpExecution(originalExecution)
      if (originalCredentialUse) await assertOriginalMcpCredentialUse(originalCredentialUse)
      await revalidate?.()
    })
  }
  const retainResponse = (response: Response): Response => {
    let retainedBody: ReadableStream<Uint8Array> | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    return new Proxy(response, {
    get: (target, property) => {
      if (property === 'body' && target.body) {
        retainedBody ??= new ReadableStream<Uint8Array>({
          pull: async (controller) => {
            try {
              await verify()
              reader ??= target.body!.getReader()
              const chunk = await reader.read()
              await verify()
              if (chunk.done) controller.close()
              else controller.enqueue(chunk.value)
            } catch (error) { controller.error(error) }
          },
          cancel: async (reason) => {
            if (reader) await reader.cancel(reason)
            else await target.body!.cancel(reason)
          },
        }, { highWaterMark: 0 })
        return retainedBody
      }
      if (property === 'clone') return () => retainResponse(target.clone())
      if (property === 'json' || property === 'text' || property === 'arrayBuffer'
        || property === 'blob' || property === 'formData') {
        return async () => {
          await verify()
          const bytes = await target[property]()
          await verify()
          return bytes
        }
      }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
    })
  }
  return async (input, init) => {
    await verify()
    const response = await pinnedFetch(input, init, {
      resolveHost,
      fetchImpl: async (url, request) => {
        await verify()
        const result = await (fetchImpl ?? fetch)(url, request)
        await verify()
        return result
      },
    })
    await verify()
    return retainResponse(response)
  }
}
