import type { PrismaClient } from '@prisma/client'
import type { McpCredentialPrincipalType } from '@nessie/schemas'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, recheckOriginalMcpExecution, type OriginalMcpExecution } from '@nessie/runtime'

import { isValidatedMcpApiKeyAuth } from './auth-apply.js'

/**
 * Per-principal credential override service plus the credential-resolution
 * helper used by the tool dispatcher.
 *
 * Spec: `docs/external-tool-integration.md` §4 (Credential Scoping for Tools)
 * and plan §6/D6.
 *
 * Generic validated API-key instances resolve the original human, original
 * Team, original organisation, then their sanctioned shared default. Agent,
 * channel and project projections require an original execution context and
 * cannot be supplied as caller-authoritative tuples.
 * For every other auth method, shared instances resolve only the effective
 * user's override. Returning `null` means "no credential configured" — the
 * caller decides whether that's a failure (most tools) or fine (servers with
 * `none` auth).
 */

export const MCP_CREDENTIAL_ERROR_CODES = {
  INSTANCE_NOT_FOUND: 'MCP_CREDENTIAL_INSTANCE_NOT_FOUND',
  OVERRIDE_NOT_FOUND: 'MCP_CREDENTIAL_OVERRIDE_NOT_FOUND',
  CREDENTIAL_REF_FORBIDDEN: 'MCP_CREDENTIAL_REF_FORBIDDEN',
  SHARED_CREDENTIAL_AUTH_FORBIDDEN: 'MCP_SHARED_CREDENTIAL_AUTH_FORBIDDEN',
  PERSONAL_CREDENTIAL_PRINCIPAL_FORBIDDEN: 'MCP_PERSONAL_CREDENTIAL_PRINCIPAL_FORBIDDEN',
  USER_SCOPE_MISMATCH: 'MCP_CREDENTIAL_USER_SCOPE_MISMATCH',
} as const

export class McpCredentialError extends Error {
  override readonly name = 'McpCredentialError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

export type McpCredentialOverrideRow = {
  id: string
  instanceId: string
  principalType: McpCredentialPrincipalType
  principalId: string
  credentialRef: string
  createdAt: Date
  updatedAt: Date
}

/**
 * Optional comparisons with the original source. Lower principals are derived
 * exclusively from a genuine opaque execution context, never this tuple.
 */
export type CredentialResolutionContext = {
  userId?: string | null
  agentId?: string | null
  channelId?: string | null
  teamId?: string | null
  projectId?: string | null
  organizationId?: string | null
}

/**
 * The opaque credential ref plus the structural fact needed at the execution
 * boundary. It deliberately names where the ref came from, never its secret
 * value: a user override makes a tool result user-private, while a shared
 * default does not.
 */
export type CredentialRefResolution = {
  credentialRef: string | null
  source: 'instance_default' | 'principal_override' | 'user_override'
}

const CREDENTIAL_RESOLUTION_ORDER: Array<{
  principalType: McpCredentialPrincipalType
  field: keyof CredentialResolutionContext
}> = [
  { principalType: 'user', field: 'userId' },
  { principalType: 'agent', field: 'agentId' },
  { principalType: 'channel', field: 'channelId' },
  { principalType: 'team', field: 'teamId' },
  { principalType: 'project', field: 'projectId' },
  { principalType: 'organization', field: 'organizationId' },
]

const requireOriginalOverrideEditor = async (input: Pick<UpsertOverrideInput, 'principalType' | 'principalId'>) => {
  const original = await freshTeamAuthority()
  if (original.scope.principalKind !== 'user'
    || (input.principalType === 'user' && input.principalId !== original.scope.principalId)
    || (input.principalType === 'team' && input.principalId !== original.scope.teamId)
    || (input.principalType === 'organization' && input.principalId !== original.scope.organizationId)
    || (input.principalType !== 'user' && original.organizationRole !== 'owner'
      && original.organizationRole !== 'admin')) throw new TeamScopeError()
}

export const listOverrides = async (
  prisma: PrismaClient,
  instanceId: string,
): Promise<McpCredentialOverrideRow[]> => {
  const original = await freshTeamAuthority()
  const rows = await prisma.mcpServerCredentialOverride.findMany({
    where: { instanceId, OR: [
      { principalType: { not: 'user' } },
      ...(original.scope.principalKind === 'user'
        ? [{ principalType: 'user' as const, principalId: original.scope.principalId }] : []),
    ] },
    orderBy: [{ createdAt: 'asc' }],
  })
  await freshTeamAuthority()
  return rows
}

export type UpsertOverrideInput = {
  instanceId: string
  principalType: McpCredentialPrincipalType
  principalId: string
  credentialRef: string
}

/**
 * Accepts a transaction client as well as the root client: a caller that must
 * place a credential atomically with its own write (the agent-card press does)
 * passes its `tx`, and the placement commits or rolls back with it.
 */
export type CredentialOverrideWriter = Pick<PrismaClient, 'mcpServerCredentialOverride'>

export const upsertOverride = async (
  prisma: CredentialOverrideWriter,
  input: UpsertOverrideInput,
): Promise<McpCredentialOverrideRow> => {
  await requireOriginalOverrideEditor(input)
  if (!input.credentialRef.startsWith('secret_')) {
    throw new McpCredentialError(
      MCP_CREDENTIAL_ERROR_CODES.CREDENTIAL_REF_FORBIDDEN,
      'Credential overrides must use an opaque reference minted by the encrypted secret store',
    )
  }
  const row = await prisma.mcpServerCredentialOverride.upsert({
    where: {
      instanceId_principalType_principalId: {
        instanceId: input.instanceId,
        principalType: input.principalType,
        principalId: input.principalId,
      },
    },
    create: {
      instanceId: input.instanceId,
      principalType: input.principalType,
      principalId: input.principalId,
      credentialRef: input.credentialRef,
    },
    update: {
      credentialRef: input.credentialRef,
    },
  })
  await freshTeamAuthority()
  return row
}

export const deleteOverride = async (
  prisma: PrismaClient,
  input: {
    instanceId: string
    principalType: McpCredentialPrincipalType
    principalId: string
  },
): Promise<boolean> => {
  await requireOriginalOverrideEditor(input)
  const existing = await prisma.mcpServerCredentialOverride.findUnique({
    where: {
      instanceId_principalType_principalId: {
        instanceId: input.instanceId,
        principalType: input.principalType,
        principalId: input.principalId,
      },
    },
  })
  await requireOriginalOverrideEditor(input)
  if (!existing) return false
  await prisma.mcpServerCredentialOverride.delete({ where: { id: existing.id } })
  await freshTeamAuthority()
  return true
}

/**
 * Credential resolution. The returned ref is opaque — pass it to the
 * `SecretResolver` (see `secret-resolver.ts`) to obtain plaintext at dispatch
 * time. NEVER persist or log the resolved plaintext.
 *
 * Owner rule (install scope is a hard ceiling): for a user-scoped instance the
 * run's effective user must be the installing user (`context.userId` must equal
 * the instance's scope id) before *any* override or instance credential is
 * consulted. When it is not, resolution FAILS CLOSED — a different user must
 * never use, or learn the availability of, the installer's connection.
 *
 * Shared instances have the inverse boundary for non-API-key credentials:
 * only the effective user's override is considered. Old instance defaults and
 * agent/channel/team/project/organization overrides are not a shared OAuth or
 * personal-token migration path.
 */
export const resolveCredentialRefWithSource = async (
  prisma: Pick<PrismaClient, 'mcpServerInstance' | 'mcpServerCredentialOverride'>,
  instanceId: string,
  context: CredentialResolutionContext,
  execution?: OriginalMcpExecution,
): Promise<CredentialRefResolution> => {
  const original = await freshTeamAuthority()
  const userId = original.scope.principalKind === 'user' ? original.scope.principalId : null
  const parents = execution ? await recheckOriginalMcpExecution(execution) : null
  const principals: CredentialResolutionContext = {
    userId, teamId: original.scope.teamId, organizationId: original.scope.organizationId,
    ...(parents ? { agentId: parents.agentId, channelId: parents.channelId, projectId: parents.projectId } : {}),
  }
  if (Object.entries(context).some(([field, value]) => value != null
    && value !== principals[field as keyof CredentialResolutionContext])) {
    throw new TeamScopeError('Credential overrides require their verified original execution context.')
  }
  const recheck = async () => {
    await freshTeamAuthority()
    if (execution) await recheckOriginalMcpExecution(execution)
  }
  const instance = await prisma.mcpServerInstance.findUnique({
    where: { id: instanceId },
    select: {
      id: true,
      organizationId: true,
      teamId: true,
      credentialRef: true,
      scopeType: true,
      scopeId: true,
      catalogEntry: { select: { authMethod: true, authConfig: true } },
    },
  })
  await recheck()
  if (!instance) {
    throw new McpCredentialError(
      MCP_CREDENTIAL_ERROR_CODES.INSTANCE_NOT_FOUND,
      `MCP server instance ${instanceId} not found`,
    )
  }

  if (instance.organizationId !== original.scope.organizationId || instance.teamId !== original.scope.teamId) {
    throw new TeamScopeError()
  }
  if (instance.scopeType === 'user' && userId !== instance.scopeId) {
    throw new McpCredentialError(
      MCP_CREDENTIAL_ERROR_CODES.USER_SCOPE_MISMATCH,
      `MCP server instance ${instanceId} is scoped to a specific user; its credential is not available to this caller`,
    )
  }

  // A shared connection can have a default or non-user override only when its
  // catalog contract proves that it is an API-key integration. OAuth, bearer,
  // basic, malformed, and legacy configurations resolve solely through the
  // effective human's own override.
  if (
    instance.scopeType !== 'user'
    && !isValidatedMcpApiKeyAuth(
      instance.catalogEntry.authMethod,
      instance.catalogEntry.authConfig,
    )
  ) {
    if (!userId) {
      return { credentialRef: null, source: 'user_override' }
    }
    const override = await prisma.mcpServerCredentialOverride.findUnique({
      where: {
        instanceId_principalType_principalId: {
          instanceId,
          principalType: 'user',
          principalId: userId,
        },
      },
      select: { credentialRef: true },
    })
    await recheck()
    return {
      credentialRef: override?.credentialRef ?? null,
      source: 'user_override',
    }
  }

  for (const { principalType, field } of CREDENTIAL_RESOLUTION_ORDER) {
    const principalId = principals[field]
    if (!principalId) continue
    const override = await prisma.mcpServerCredentialOverride.findUnique({
      where: {
        instanceId_principalType_principalId: {
          instanceId,
          principalType,
          principalId,
        },
      },
      select: { credentialRef: true },
    })
    await recheck()
    if (override?.credentialRef) {
      return {
        credentialRef: override.credentialRef,
        source: principalType === 'user' ? 'user_override' : 'principal_override',
      }
    }
  }

  return { credentialRef: instance.credentialRef ?? null, source: 'instance_default' }
}

/** Compatibility wrapper for callers that only need the opaque reference. */
export const resolveCredentialRef = async (
  prisma: Pick<PrismaClient, 'mcpServerInstance' | 'mcpServerCredentialOverride'>,
  instanceId: string,
  context: CredentialResolutionContext,
  execution?: OriginalMcpExecution,
): Promise<string | null> =>
  (await resolveCredentialRefWithSource(prisma, instanceId, context, execution)).credentialRef
