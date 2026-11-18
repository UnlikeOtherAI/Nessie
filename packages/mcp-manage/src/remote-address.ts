import { fillAddressTemplate, type ConnectionFieldValues, type McpTransportConfig } from '@nessie/schemas'
import type { McpRemoteAddressConfig } from '@nessie/schemas/remote-address'

import {
  admitConnectionFields,
  connectionFieldSetOfTransport,
  ConnectionFieldsError,
  openSealedConnection,
} from './connection-fields.js'
import { MCP_INSTANCE_ERROR_CODES, McpInstanceError } from './mcp-instance-errors.js'
import type { McpUrlSafetyOptions } from './mcp-security.js'

/**
 * A remote MCP server at the customer's own address
 * (docs/standards/mcp-connectors.md → "Remotes at the customer's own
 * address"). The catalogue row holds the template and its fields
 * (`McpRemoteAddressConfigSchema`); this module is the only place an address
 * is made from them and the only place a credential is matched to one.
 *
 * - A connection is created with the address its fields fill, held as its own
 *   transport (`createInstance`). Nothing changes that address afterwards: a
 *   later connect, key or sign-in must name the same address or is refused.
 * - Every credential is sealed with the values it was entered with, whoever
 *   enters it and wherever it is placed (`storeInstanceSecret`, the OAuth
 *   callback), and is opened only for a connection whose address those values
 *   fill (`credentialForRemoteAddress`). So one person's address is never used
 *   with another person's credential.
 */

/** A row's templated remote, or null for every other row. */
export const remoteAddressConfigOf = (defaultTransportConfig: unknown): McpRemoteAddressConfig | null =>
  connectionFieldSetOfTransport(defaultTransportConfig).remoteAddress ?? null

const fieldSetOf = (config: McpRemoteAddressConfig) =>
  ({ fields: config.connectionFields, addresses: [config.addressTemplate], remoteAddress: config })

const allFields = (config: McpRemoteAddressConfig, code: 'invalid' | 'different') =>
  config.connectionFields.map((field) => ({ key: field.key, code }))

/**
 * Validate a person's values, fill the template and check the address with
 * the shared URL guard (`admitConnectionFields`). The address is exactly the
 * template's, with each value only where its kind may stand.
 */
export const admitRemoteAddress = async (
  config: McpRemoteAddressConfig,
  input: unknown,
  urlSafety?: McpUrlSafetyOptions,
): Promise<{ values: ConnectionFieldValues; url: string }> => {
  const values = await admitConnectionFields(fieldSetOf(config), input, urlSafety)
  const url = fillAddressTemplate(config.addressTemplate, config.connectionFields, values)
  if (!url) throw new ConnectionFieldsError(allFields(config, 'invalid'))
  return { values, url }
}

/** The transport a new connection is created with. */
export const remoteAddressTransport = (config: McpRemoteAddressConfig, url: string): Record<string, unknown> =>
  ({ transport: config.transport, url })

/** The address a connection holds, or null when it holds none. */
const connectionAddressOf = (instanceTransportConfig: unknown): string | null => {
  const url = instanceTransportConfig && typeof instanceTransportConfig === 'object'
    && !Array.isArray(instanceTransportConfig)
    ? (instanceTransportConfig as Record<string, unknown>).url : null
  return typeof url === 'string' ? url : null
}

/**
 * Admit values for an existing connection: they must fill exactly the address
 * it already holds. A different address is refused rather than adopted, so a
 * connection's address never changes through connect, a key or a sign-in.
 */
export const admitConnectionAddress = async (
  config: McpRemoteAddressConfig,
  instanceTransportConfig: unknown,
  input: unknown,
  urlSafety?: McpUrlSafetyOptions,
): Promise<ConnectionFieldValues> => {
  const admitted = await admitRemoteAddress(config, input, urlSafety)
  if (admitted.url !== connectionAddressOf(instanceTransportConfig)) {
    throw new ConnectionFieldsError(allFields(config, 'different'),
      'This app is already connected here at a different address.')
  }
  return admitted.values
}

/**
 * The credential to send to this transport. For a templated remote the stored
 * secret is the sealed envelope of the values it was entered with; it opens
 * only when those values fill exactly this transport's address, and anything
 * else refuses the call. Every other row's secret passes through unchanged.
 */
export const credentialForRemoteAddress = (
  defaultTransportConfig: unknown,
  transport: McpTransportConfig,
  secret: string | null,
): string | null => {
  const config = remoteAddressConfigOf(defaultTransportConfig)
  if (!config || secret === null) return secret
  const opened = openSealedConnection(fieldSetOf(config), secret)
  const address = transport.transport === 'http' || transport.transport === 'sse' ? transport.url : null
  if (!opened || !address
    || fillAddressTemplate(config.addressTemplate, config.connectionFields, opened.values) !== address) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      'This credential was entered for a different address. Connect the app again.')
  }
  return opened.credential
}
