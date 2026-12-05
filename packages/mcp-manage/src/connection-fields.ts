import {
  CONNECTION_CREDENTIAL_MEMBER,
  fillAddressTemplate,
  ODOO_CONNECTION_FIELDS,
  parseConnectionFieldValues,
  type ConnectionField,
  type ConnectionFieldIssue,
  type ConnectionFieldValues,
} from '@nessie/schemas'
import { McpRemoteAddressConfigSchema, type McpRemoteAddressConfig } from '@nessie/schemas/remote-address'

import { firstPartySourceOf, type FirstPartySource } from './first-party-providers.js'
import { assertMcpUrlSafe, type McpUrlSafetyOptions } from './mcp-security.js'
import type { SecretResolver } from './secret-resolver.js'

/**
 * An app's connection fields, the addresses they fill, and the one sealed
 * form a credential takes with them (docs/standards/api-apps.md →
 * "Connection fields"). The fields come from reviewed code (an API app's
 * definition or Odoo's provider) or from a signed owned-catalogue remote
 * whose address is a template (`remote-address.ts`).
 *
 * A credential is stored as one encrypted JSON envelope of the field values
 * and the credential under `apiKey`, the shape Odoo has always sealed
 * (`{ baseUrl, database?, apiKey }`). Every placement — a person's own
 * connection, a shared default, a person's override on a shared connection —
 * holds its own envelope, so a call always sends a credential to the
 * destination it was entered with, and never to anybody else's.
 */

export type ConnectionFieldSet = {
  fields: readonly ConnectionField[]
  /** Every address the fields fill: the API's base, and an OAuth app's sign-in addresses. */
  addresses: readonly string[]
  /** Present for a remote MCP server whose address the fields fill; its connection holds that address. */
  remoteAddress?: McpRemoteAddressConfig
}

const NONE: ConnectionFieldSet = Object.freeze({ fields: [], addresses: [] })

/** The fields a first-party source declares; none for a source that declares none. */
export const connectionFieldSetOf = (source: FirstPartySource | null): ConnectionFieldSet => {
  if (source?.provider === 'shopify-admin') return {
    fields: [{ key: 'store', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$',
      example: 'your-store', required: true }],
    addresses: ['https://{store}.myshopify.com'],
  }
  if (source?.provider === 'odoo') return { fields: ODOO_CONNECTION_FIELDS, addresses: ['{baseUrl}'] }
  if (source?.provider !== 'api') return NONE
  const definition = source.app
  return {
    fields: definition.connectionFields,
    addresses: [definition.baseUrl, ...(definition.auth.method === 'oauth2'
      ? [definition.auth.authorizationUrl, definition.auth.tokenUrl] : [])],
  }
}

/**
 * The fields a catalogue row declares, read from its transport: a templated
 * remote's own, or a first-party source's. The one reader every connect,
 * credential and presentation path uses.
 */
export const connectionFieldSetOfTransport = (defaultTransportConfig: unknown): ConnectionFieldSet => {
  const remote = McpRemoteAddressConfigSchema.safeParse(defaultTransportConfig)
  return remote.success
    ? { fields: remote.data.connectionFields, addresses: [remote.data.addressTemplate], remoteAddress: remote.data }
    : connectionFieldSetOf(firstPartySourceOf(defaultTransportConfig))
}

/** A refusal that names the fields at fault and why, never their values. */
export class ConnectionFieldsError extends Error {
  override readonly name = 'ConnectionFieldsError'
  constructor(readonly issues: ConnectionFieldIssue[], message = 'Check the connection details.') {
    super(message)
  }
}

/**
 * Validate a person's submitted values against the set, fill every address,
 * and check each with the shared URL guard. A value that fails its pattern,
 * would move an address's host, or resolves to a private address is refused
 * before anything is stored.
 */
export const admitConnectionFields = async (
  set: ConnectionFieldSet,
  input: unknown,
  urlSafety?: McpUrlSafetyOptions,
): Promise<ConnectionFieldValues> => {
  const parsed = parseConnectionFieldValues(set.fields, input)
  if (!parsed.success) throw new ConnectionFieldsError(parsed.issues)
  for (const address of set.addresses) {
    const url = fillAddressTemplate(address, set.fields, parsed.values)
    if (!url) throw new ConnectionFieldsError(set.fields.map((field) => ({ key: field.key, code: 'invalid' as const })))
    try {
      await assertMcpUrlSafe(url, urlSafety)
    } catch {
      throw new ConnectionFieldsError(set.fields.filter((field) => address.includes(`{${field.key}}`))
        .map((field) => ({ key: field.key, code: 'unreachable' as const })),
      'This address cannot be reached from Nessie.')
    }
  }
  return parsed.values
}

/** The one stored form of a credential with its destination. */
export const sealConnectionCredential = (values: ConnectionFieldValues, credential: string): string =>
  JSON.stringify({ ...values, [CONNECTION_CREDENTIAL_MEMBER]: credential })

/**
 * Open a sealed credential: its values are checked again against the set's
 * current fields, and anything else in the envelope refuses it. Null means the
 * connection must be made again.
 */
export const openSealedConnection = (
  set: ConnectionFieldSet,
  sealed: string,
): { values: ConnectionFieldValues; credential: string } | null => {
  let raw: unknown
  try { raw = JSON.parse(sealed) } catch { return null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { [CONNECTION_CREDENTIAL_MEMBER]: credential, ...values } = raw as Record<string, unknown>
  if (typeof credential !== 'string' || !credential || credential.length > 8192) return null
  const parsed = parseConnectionFieldValues(set.fields, values)
  if (!parsed.success) return null
  // A stored value is kept exactly as it was admitted; one that normalises differently was not.
  if (Object.entries(parsed.values).some(([key, value]) => values[key] !== value)) return null
  return { values: parsed.values, credential }
}

/**
 * The connection fields a stored credential was sealed with, for signing in
 * again at the same destination; undefined when the app declares none or the
 * credential cannot be read.
 */
export const connectionFieldsOfCredential = async (
  catalogTransport: unknown,
  credentialRef: string | null,
  secretResolver: SecretResolver | undefined,
): Promise<Record<string, string> | undefined> => {
  const set = connectionFieldSetOfTransport(catalogTransport)
  if (!set.fields.length || !credentialRef || !secretResolver) return undefined
  const current = await secretResolver.resolve(credentialRef).catch(() => null)
  const opened = current ? openSealedConnection(set, current) : null
  return opened ? { ...opened.values } : undefined
}
