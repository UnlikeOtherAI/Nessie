import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'

import { classifyError } from './errors.js'
import { captureMcpFault } from './faults.js'
import { createHttpTransport, MCP_CLIENT_CAPABILITIES } from './transport/http.js'
import { createSseTransport } from './transport/sse.js'
import { createStdioTransport } from './transport/stdio.js'
import type { McpConnectionSpec } from './types.js'

const CLIENT_NAME = '@nessie/mcp-client'
const CLIENT_VERSION = '0.0.0'

const buildTransport = (spec: McpConnectionSpec): Transport => {
  switch (spec.transport) {
    case 'stdio':
      return createStdioTransport(spec)
    case 'http':
      return createHttpTransport(spec)
    case 'sse':
      return createSseTransport(spec)
    default: {
      // Exhaustiveness; the type system already forbids other tags.
      const _exhaustive: never = spec
      return _exhaustive
    }
  }
}

export const connectMcpTransport = async (
  spec: McpConnectionSpec,
  listener: {
    onClose: (client: Client) => void
    onError: (error: Error) => void
    onNotification: (method: string, params: unknown) => void
  },
  signal?: AbortSignal,
): Promise<Client> => {
  signal?.throwIfAborted()
  const transport = buildTransport(spec)
  const stateless = spec.transport === 'http' && spec.statelessMcp === true
  const client = new Client(
    { name: CLIENT_NAME, version: CLIENT_VERSION },
    stateless ? { capabilities: MCP_CLIENT_CAPABILITIES } : undefined,
  )
  transport.onclose = () => listener.onClose(client)
  transport.onerror = (error) => listener.onError(classifyError(error))
  transport.onmessage = (message: unknown) => {
    if (message && typeof message === 'object' && 'method' in message && !('id' in message)) {
      const notification = message as { method: string; params?: unknown }
      listener.onNotification(notification.method, notification.params)
    }
  }
  // The SDK's initialize request accepts a signal. Closing the transport also interrupts
  // start and the initialized notification, before the manager has a ready client to close.
  let closing: Promise<void> | undefined
  const close = () => {
    closing ??= transport.close().catch((cleanupError: unknown) => {
      captureMcpFault(cleanupError, 'connect', 'failed_transport_cleanup_failed')
    })
  }
  signal?.addEventListener('abort', close, { once: true })
  try {
    await client.connect(transport, { signal })
    signal?.throwIfAborted()
    return client
  } catch (error) {
    close()
    await closing
    throw error
  } finally {
    signal?.removeEventListener('abort', close)
  }
}
