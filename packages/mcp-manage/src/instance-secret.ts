import type { PrismaClient } from '@prisma/client'
import { getAuthControl, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'

import {
  MCP_CREDENTIAL_ERROR_CODES,
  McpCredentialError,
  upsertOverride,
  type CredentialOverrideWriter,
} from './mcp-credentials.js'
import { isValidatedMcpApiKeyAuth } from './auth-apply.js'
import {
  type McpInstanceRow,
  type McpUserAccess,
} from './mcp-instances.js'
import type { SecretStore } from './mcp-oauth.js'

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
    access: Pick<McpUserAccess, 'role'>
    authMethod: string
    authConfig: unknown
    secret: string
    shared?: boolean
  },
): Promise<StoreInstanceSecretResult> => {
  const original = await freshTeamAuthority()
  if (original.scope.principalKind !== 'user' || original.scope.principalId !== input.userId) {
    throw new TeamScopeError()
  }
  const instance = await prisma.mcpServerInstance.findFirst({ where: { id: input.instance.id,
    organizationId: original.scope.organizationId, teamId: original.scope.teamId } })
  if (!instance || instance.scopeType !== input.instance.scopeType || instance.scopeId !== input.instance.scopeId
    || (instance.scopeType === 'user' && instance.scopeId !== input.userId)) throw new TeamScopeError()
  if (input.shared && !isAdminRole((await freshTeamAuthority()).organizationRole)) throw new TeamScopeError()
  const secret = input.secret.trim()
  if (!secret) {
    throw new Error('Secret value must not be empty')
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

  const ref = await secretStore.put({ accessToken: secret })
  const current = await freshTeamAuthority()

  if (input.instance.scopeType === 'user' && input.instance.scopeId === input.userId) {
    await prisma.mcpServerInstance.update({
      where: { id: input.instance.id },
      data: { credentialRef: ref },
    })
    await freshTeamAuthority()
    return { placement: 'instance', credentialRef: ref }
  }
  if (input.shared) {
    if (!isAdminRole(current.organizationRole)) throw new TeamScopeError()
    await prisma.mcpServerInstance.update({
      where: { id: input.instance.id },
      data: { credentialRef: ref },
    })
    await getAuthControl().publishMcpApiKeySecret((await freshTeamAuthority()).control,
      { secretRef: ref, instanceId: instance.id })
    await freshTeamAuthority()
    return { placement: 'shared_default', credentialRef: ref }
  }
  await upsertOverride(prisma, {
    instanceId: input.instance.id,
    principalType: 'user',
    principalId: input.userId,
    credentialRef: ref,
  })
  await freshTeamAuthority()
  return { placement: 'user_override', credentialRef: ref }
}
