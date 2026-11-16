import type { PrismaClient } from '@prisma/client'

import {
  MCP_CREDENTIAL_ERROR_CODES,
  McpCredentialError,
  upsertOverride,
  type CredentialOverrideWriter,
} from './mcp-credentials.js'
import { isValidatedMcpApiKeyAuth } from './auth-apply.js'
import {
  canManageInstanceScope,
  canAccessInstanceScope,
  type McpInstanceRow,
  type McpUserAccess,
} from './mcp-instances.js'
import type { SecretStore } from './mcp-oauth.js'
import { OdooConnectionConfigSchema } from '@nessie/schemas'
import { MCP_INSTANCE_ERROR_CODES, McpInstanceError } from './mcp-instance-errors.js'
import { firstPartyProviderOf } from './first-party-providers.js'
import { sealOdooCredential } from './providers/odoo.js'
import { assertMcpUrlSafe, type McpUrlSafetyOptions } from './mcp-security.js'

/**
 * Store a user-provided connector credential (API key / token) and attach it
 * to an instance. One implementation shared by the personal assistant's
 * `connector_set_secret` tool and the admin UI's instance-secret route so the
 * placement rules can never drift:
 *
 * - the user's own user-scope instance → the instance's connection credential;
 * - a shared instance with `shared: true` and manage rights → the shared
 *   default credential for everyone;
 * - otherwise → a per-user credential override on the shared instance.
 *
 * The plaintext is handed straight to the encrypted {@link SecretStore} and
 * never returned; callers only see the placement that was chosen.
 */
export type StoreInstanceSecretResult = {
  placement: 'instance' | 'shared_default' | 'user_override'
  credentialRef: string
}

/**
 * The writes this needs. Widened from `PrismaClient` so a caller can pass its
 * own transaction client: the ref is minted by the secret store on its own
 * handle (an unreferenced secret row is inert), while the *placement* joins
 * the caller's transaction and cannot outlive a rolled-back press.
 */
export type InstanceSecretWriter = Pick<PrismaClient, 'mcpServerInstance'>
  & CredentialOverrideWriter

export const storeInstanceSecret = async (
  prisma: InstanceSecretWriter,
  secretStore: SecretStore,
  input: {
    instance: Pick<McpInstanceRow, 'id' | 'scopeType' | 'scopeId'>
    userId: string
    access: Pick<McpUserAccess, 'role'> & Partial<McpUserAccess>
    authMethod: string
    authConfig: unknown
    secret: string
    shared?: boolean
    /** Server-owned catalogue transport; never accepted from the secure form. */
    defaultTransportConfig: unknown
    odoo?: unknown
    /** Test seam for safe destination resolution; secure forms never supply this. */
    urlSafety?: McpUrlSafetyOptions
  },
): Promise<StoreInstanceSecretResult> => {
  const secret = input.secret.trim()
  if (!secret) {
    throw new Error('Secret value must not be empty')
  }
  if (!canAccessInstanceScope(input.access, input.userId, input.instance.scopeType, input.instance.scopeId)) {
    throw new McpCredentialError(MCP_CREDENTIAL_ERROR_CODES.USER_SCOPE_MISMATCH,
      'This connector is outside your selected team or personal scope.')
  }

  // OAuth is always a delegation from one human being. Only a deliberate API
  // key connection can become the shared instance default; otherwise an owner
  // can accidentally turn their personal provider account into a team account.
  if (input.shared && !isValidatedMcpApiKeyAuth(input.authMethod, input.authConfig)) {
    throw new McpCredentialError(
      MCP_CREDENTIAL_ERROR_CODES.SHARED_CREDENTIAL_AUTH_FORBIDDEN,
      'Only catalog entries with a validated API-key auth config can share credentials. OAuth and personal tokens stay with the person who connected them.',
    )
  }

  const provider = firstPartyProviderOf(input.defaultTransportConfig)
  if (input.odoo !== undefined && provider !== 'odoo' || provider === 'odoo' && !OdooConnectionConfigSchema.safeParse(input.odoo).success) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      'An Odoo connection requires a valid HTTPS server address and optional database.')
  }
  const sealed = provider === 'odoo' ? sealOdooCredential(secret, input.odoo) : secret
  if (provider === 'odoo') {
    // Validate before storing; the sender pins a fresh safe resolution on every call.
    await assertMcpUrlSafe((JSON.parse(sealed) as { baseUrl: string }).baseUrl, input.urlSafety)
  }
  const ref = await secretStore.put({ accessToken: sealed })
  const manageable = canManageInstanceScope(
    input.access,
    input.userId,
    input.instance.scopeType,
    input.instance.scopeId,
  )

  if (input.instance.scopeType === 'user' && input.instance.scopeId === input.userId) {
    await prisma.mcpServerInstance.update({
      where: { id: input.instance.id },
      data: { credentialRef: ref },
    })
    return { placement: 'instance', credentialRef: ref }
  }
  if (input.shared && manageable) {
    await prisma.mcpServerInstance.update({
      where: { id: input.instance.id },
      data: { credentialRef: ref },
    })
    return { placement: 'shared_default', credentialRef: ref }
  }
  await upsertOverride(prisma, {
    instanceId: input.instance.id,
    principalType: 'user',
    principalId: input.userId,
    credentialRef: ref,
  })
  return { placement: 'user_override', credentialRef: ref }
}
