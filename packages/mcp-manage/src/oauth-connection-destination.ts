import { fillAddressTemplate, type ConnectionFieldValues, type McpOAuth2AuthConfig } from '@nessie/schemas'

import {
  admitConnectionFields, connectionFieldSetOfTransport, ConnectionFieldsError, type ConnectionFieldSet,
} from './connection-fields.js'
import { readOwnOAuthClient, type OwnOAuthClient } from './fixed-oauth-client.js'
import { firstPartySourceOf } from './first-party-providers.js'
import type { McpUrlSafetyOptions } from './mcp-security.js'
import { admitConnectionAddress, remoteAddressConfigOf } from './remote-address.js'
import type { SecretResolver } from './secret-resolver.js'

/**
 * Where a static OAuth sign-in happens. For most apps that is the catalogue's
 * fixed authorization and token addresses. For an app at the customer's own
 * address (Zendesk) the addresses are templates filled from the connection
 * fields this attempt names — or, when it names none, those its own OAuth
 * client was made for — and the values travel with the state record to the
 * callback, which seals them with the token (docs/standards/api-apps.md).
 */

export type StaticOAuthDestination = {
  authorizationUrl: string
  tokenUrl: string
  /** The operator-client key: the catalogue token address's origin, a template for a templated app. */
  operatorIssuer: string
  /** The instance's own client, only when it was made for this destination. */
  own: OwnOAuthClient | null
  connectionFields?: ConnectionFieldValues
  /** The catalogue's scopes, each `{field}` filled from this attempt's values. */
  scopes: string[]
  /**
   * The authorization parameters an API app's reviewed definition fixes
   * (Google's `access_type=offline`, `prompt=consent`). Read from the
   * reviewed definition on the row's first-party transport, which only the
   * manifest sync writes, never from the editable sign-in address, so an
   * edited address cannot drop or change them; the flow sets them after its own, and the schema keeps the two
   * sets of names apart.
   */
  authorizationParams: Readonly<Record<string, string>>
}

const NO_PARAMS: Readonly<Record<string, string>> = Object.freeze({})

/** The fixed authorization parameters of the API app a catalogue transport names; none for any other app. */
export const fixedAuthorizationParams = (catalogTransport: unknown): Readonly<Record<string, string>> => {
  const source = firstPartySourceOf(catalogTransport)
  const auth = source?.provider === 'api' ? source.app.auth : undefined
  return auth?.method === 'oauth2' ? auth.authorizationParams : NO_PARAMS
}

const PLACEHOLDER = /\{[a-z][A-Za-z0-9]{0,31}\}/

/** A sign-in address, filled from the values where it is a template. */
export const fillSignInAddress = (
  template: string,
  set: ConnectionFieldSet,
  values: ConnectionFieldValues | undefined,
): string => {
  if (!PLACEHOLDER.test(template)) return template
  const filled = values ? fillAddressTemplate(template, set.fields, values) : null
  if (!filled) throw new ConnectionFieldsError(set.fields.map((field) => ({ key: field.key, code: 'invalid' as const })))
  return filled
}

/**
 * The scopes a sign-in asks for. A scope naming a field is an address
 * template under the same placement rules as the remote's address (an Entra
 * resource such as `https://{environmentHost}/.default`), filled from this
 * connection's values; any other scope is sent as written.
 */
export const fillSignInScopes = (
  scopes: readonly string[],
  set: ConnectionFieldSet,
  values: ConnectionFieldValues | undefined,
): string[] => scopes.map((scope) => fillSignInAddress(scope, set, values))

const sameValues = (left: Readonly<Record<string, string>> | undefined, right: ConnectionFieldValues): boolean =>
  left !== undefined && Object.keys(left).length === Object.keys(right).length
  && Object.entries(right).every(([key, value]) => left[key] === value)

export const resolveStaticOAuthDestination = async (input: {
  config: McpOAuth2AuthConfig & { authorizationUrl: string; tokenUrl: string }
  catalogTransport: unknown
  instanceTransport: unknown
  /** The values this attempt submitted, if any. */
  requested?: unknown
  secretResolver?: SecretResolver
  urlSafety?: McpUrlSafetyOptions
}): Promise<StaticOAuthDestination> => {
  const own = await readOwnOAuthClient(input.instanceTransport, input.secretResolver)
  const operatorIssuer = new URL(input.config.tokenUrl).origin
  const authorizationParams = fixedAuthorizationParams(input.catalogTransport)
  const set = connectionFieldSetOfTransport(input.catalogTransport)
  if (!set.fields.length) {
    if (input.requested !== undefined) throw new ConnectionFieldsError([], 'This app takes no connection details.')
    return {
      authorizationUrl: input.config.authorizationUrl, tokenUrl: input.config.tokenUrl, operatorIssuer, own,
      authorizationParams, scopes: input.config.scopes,
    }
  }
  const requested = input.requested ?? own?.connectionFields
  const values = set.remoteAddress
    ? await admitConnectionAddress(set.remoteAddress, input.instanceTransport, requested, input.urlSafety)
    : await admitConnectionFields(set, requested, input.urlSafety)
  const authorizationUrl = fillAddressTemplate(input.config.authorizationUrl, set.fields, values)
  const tokenUrl = fillAddressTemplate(input.config.tokenUrl, set.fields, values)
  if (!authorizationUrl || !tokenUrl) {
    throw new ConnectionFieldsError(set.fields.map((field) => ({ key: field.key, code: 'invalid' as const })))
  }
  return {
    authorizationUrl, tokenUrl, operatorIssuer, connectionFields: values, authorizationParams,
    own: own && sameValues(own.connectionFields, values) ? own : null,
    scopes: fillSignInScopes(input.config.scopes, set, values),
  }
}

/**
 * A dynamic sign-in for a remote at the customer's own address: the values
 * this attempt names, or those its current credential was sealed with, must
 * fill exactly the address the connection holds, the one discovery reads and
 * the state record binds. They travel with the state so the callback seals
 * the token with them. Undefined for every other row.
 */
export const dynamicOAuthConnectionFields = async (input: {
  catalogTransport: unknown
  instanceTransport: unknown
  requested?: unknown
  urlSafety?: McpUrlSafetyOptions
}): Promise<ConnectionFieldValues | undefined> => {
  const remote = remoteAddressConfigOf(input.catalogTransport)
  return remote
    ? admitConnectionAddress(remote, input.instanceTransport, input.requested, input.urlSafety)
    : undefined
}

/**
 * The connection's own client for a dynamic sign-in (a vendor with no
 * dynamic registration, such as ServiceNow or Zoom): used only where it was
 * made — sealed with exactly this attempt's connection fields, or with none
 * for an app that has none — so a client registered at one address never
 * signs in at another.
 */
export const ownClientForSignIn = (
  own: OwnOAuthClient | null,
  values: ConnectionFieldValues | undefined,
): OwnOAuthClient | null => {
  if (!own) return null
  if (values === undefined) return own.connectionFields === undefined ? own : null
  return sameValues(own.connectionFields, values) ? own : null
}
