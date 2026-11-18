import type { Prisma, PrismaClient } from '@prisma/client'

import { APP_CONNECT_ERROR_CODES, AppConnectError } from './apps/app-connect-errors.js'
import { admitConnectionFields, connectionFieldSetOfTransport, ConnectionFieldsError } from './connection-fields.js'
import type { SecretStore } from './mcp-oauth.js'
import type { McpUrlSafetyOptions } from './mcp-security.js'
import { admitConnectionAddress } from './remote-address.js'

/**
 * A person's own OAuth client — the app they registered at the vendor — for a
 * connection of theirs (docs/standards/mcp-connectors.md → "A person's own
 * sign-in client"). One writer for every doorway: the chat card's form and
 * the Apps connect dialog both store it here.
 *
 * The client is sealed with the connection fields it was made for (a client
 * registered in one ServiceNow instance signs in only there): an app whose
 * address the fields fill must name exactly the address the connection holds,
 * and an app whose sign-in addresses they fill gets them checked like any
 * other value. Its reference lives on the connection's own transport
 * (`oauthClientRef`), which only its owner's personal connection can carry.
 */

export type OwnOAuthClientInput = {
  clientId: string
  clientSecret: string
  connectionFields?: unknown
}

type OwnClientConnection = {
  id: string
  scopeType: string
  scopeId: string
  transportConfig: unknown
  catalogEntry: { defaultTransportConfig: unknown }
}

export const storeOwnOAuthClient = async (
  db: Pick<PrismaClient, 'mcpServerInstance'> | Prisma.TransactionClient,
  secretStore: SecretStore,
  input: {
    connection: OwnClientConnection
    userId: string
    client: OwnOAuthClientInput
    /** Joins the caller's transaction when the store can. */
    tx?: Prisma.TransactionClient
    urlSafety?: McpUrlSafetyOptions
  },
): Promise<void> => {
  const { connection, client } = input
  // A client is one person's registration at the vendor: it never becomes a shared connection's.
  if (connection.scopeType !== 'user' || connection.scopeId !== input.userId) {
    throw new AppConnectError(APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN,
      'Your own sign-in client can only be used on a connection that is yours alone.')
  }
  const fieldSet = connectionFieldSetOfTransport(connection.catalogEntry.defaultTransportConfig)
  if (!fieldSet.fields.length && client.connectionFields !== undefined) {
    throw new ConnectionFieldsError([], 'This app takes no connection details.')
  }
  const values = fieldSet.remoteAddress
    ? await admitConnectionAddress(fieldSet.remoteAddress, connection.transportConfig, client.connectionFields,
      input.urlSafety)
    : fieldSet.fields.length ? await admitConnectionFields(fieldSet, client.connectionFields, input.urlSafety) : null
  const sealed = JSON.stringify({ clientId: client.clientId, clientSecret: client.clientSecret,
    ...(values ? { connectionFields: values } : {}) })
  const oauthClientRef = input.tx && secretStore.putInTransaction
    ? await secretStore.putInTransaction(input.tx, { accessToken: sealed })
    : await secretStore.put({ accessToken: sealed })
  const current = connection.transportConfig && typeof connection.transportConfig === 'object'
    && !Array.isArray(connection.transportConfig) ? connection.transportConfig as Record<string, unknown> : {}
  await db.mcpServerInstance.update({ where: { id: connection.id }, data: {
    transportConfig: { ...current, oauthClientRef } as Prisma.InputJsonObject,
  } })
}
