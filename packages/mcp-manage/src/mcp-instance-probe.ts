import { McpClientManager, type McpToolDescriptor } from '@nessie/mcp-client'
import { currentTeamAuthority, freshTeamAuthority, assertOriginalMcpCredentialUse,
  captureOriginalMcpCredentialUse, readOriginalMcpExecution, recheckOriginalMcpExecution,
  type OriginalMcpCredentialUse, type OriginalMcpExecution, type TeamAdmission } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import {
  McpTransportConfigSchema,
  type McpTransportConfig,
} from '@nessie/schemas'

import { applyAuthSecretToTransport, mcpAuthRequiresCredential } from './auth-apply.js'
import { MCP_INSTANCE_ERROR_CODES, McpInstanceError } from './mcp-instance-errors.js'
import { assertMcpTransportSafe } from './mcp-security.js'
import { EnvSecretResolver, type SecretResolver } from './secret-resolver.js'
import type { McpInstanceRow } from './mcp-instances.js'
import { createOriginalTeamMcpFetch } from './mcp-security.js'

export const resolveInstanceTransport = (
  instance: McpInstanceRow,
  catalogEntry: { defaultTransportConfig: unknown },
): McpTransportConfig => {
  const toRecord = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  const merged = {
    ...toRecord(catalogEntry.defaultTransportConfig),
    ...toRecord(instance.transportConfig),
  }
  const parsed = McpTransportConfigSchema.safeParse(merged)
  if (!parsed.success) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      `Resolved transport config is invalid: ${
        parsed.error.issues[0]?.message ?? 'shape mismatch'
      }`,
    )
  }
  return parsed.data
}

export const transportToConnectionSpec = (
  config: McpTransportConfig,
): Parameters<McpClientManager['open']>[0] => {
  switch (config.transport) {
    case 'stdio':
      return {
        transport: 'stdio',
        command: config.command,
        args: config.args ?? [],
        env: config.env,
      }
    case 'http':
      // Only a stateless server (DeepCRM) is spoken to with the 2026-07-28
      // request metadata; every other connector gets the plain client.
      return config.statelessMcp === true
        ? { transport: 'http', url: config.url, headers: config.headers, statelessMcp: true }
        : { transport: 'http', url: config.url, headers: config.headers }
    case 'sse':
      return { transport: 'sse', url: config.url, headers: config.headers }
    case 'ws':
      // The universal client supports stdio/http/sse only today (per plan
      // section 5 and packages/mcp-client/src/types.ts). Surface a typed
      // error rather than a silent crash so the UI can prompt for an alternative.
      throw new McpInstanceError(
        MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
        'ws transport is not yet supported by the MCP client',
      )
    default: {
      const _never: never = config
      void _never
      throw new McpInstanceError(
        MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
        'Unsupported MCP transport',
      )
    }
  }
}

export type ManagerFactory = () => McpClientManager

const defaultManagerFactory: ManagerFactory = () => new McpClientManager()
const defaultSecretResolver = new EnvSecretResolver()

type OriginalProbe = Readonly<{ original: TeamAdmission; execution: OriginalMcpExecution | null;
  credentialUse: OriginalMcpCredentialUse | null }>
const originalProbes = new WeakMap<McpTransportConfig, OriginalProbe>()

/** A resolved credential transport can be consumed only under its original source and selected byte epoch. */
export const recheckOriginalProbeTransport = async (
  transport: McpTransportConfig,
): Promise<OriginalMcpCredentialUse | null> => {
  const current = currentTeamAuthority()
  if (!current) throw new TeamScopeError()
  const retained = originalProbes.get(transport)
  if (!retained) {
    // Raw discovery is credential-free. A copied credential-bearing config
    // cannot replace the actual transport retained by resolveProbeTransport.
    if ('headers' in transport && Object.keys(transport.headers ?? {}).length > 0) throw new TeamScopeError()
    await freshTeamAuthority()
    return null
  }
  const a = retained.original.scope, b = current.scope
  for (const field of ['organizationId', 'teamId', 'principalKind', 'principalId', 'authorityKind',
    'authorityRef', 'authorityFence', 'subjectVersion', 'externalOrganizationId', 'externalTeamId'] as const) {
    if (a[field] !== b[field]) throw new TeamScopeError()
  }
  await freshTeamAuthority()
  if (retained.execution) await recheckOriginalMcpExecution(retained.execution)
  if (retained.credentialUse) await assertOriginalMcpCredentialUse(retained.credentialUse)
  return retained.credentialUse
}

export const resolveProbeTransport = async (
  instance: McpInstanceRow,
  catalogEntry: {
    authMethod: string
    authConfig?: unknown
    defaultTransportConfig: unknown
  },
  secretResolver: SecretResolver = defaultSecretResolver,
): Promise<McpTransportConfig> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== instance.organizationId || authority.scope.teamId !== instance.teamId
    || (instance.scopeType === 'user'
    && (authority.scope.principalKind !== 'user' || authority.scope.principalId !== instance.scopeId))) {
    throw new TeamScopeError()
  }
  const original = currentTeamAuthority()!
  const execution = original.scope.authorityKind === 'job_claim' ? await readOriginalMcpExecution() : null
  const parents = execution ? await recheckOriginalMcpExecution(execution) : null
  let transport = resolveInstanceTransport(instance, catalogEntry)
  const requiresCredential = mcpAuthRequiresCredential(catalogEntry.authMethod, catalogEntry.authConfig)
  if (requiresCredential && !instance.credentialRef) throw new McpInstanceError(
    MCP_INSTANCE_ERROR_CODES.CREDENTIAL_REF_FORBIDDEN, 'An actual selected credential is required for the probe',
  )
  const credentialUse = requiresCredential && instance.credentialRef
    ? await captureOriginalMcpCredentialUse({ instanceId: instance.id, credentialRef: instance.credentialRef,
      triggerId: parents?.triggerId ?? null }) : null
  if (credentialUse) {
    await assertOriginalMcpCredentialUse(credentialUse)
    const secret = await secretResolver.resolve(instance.credentialRef!)
    await assertOriginalMcpCredentialUse(credentialUse)
    if (!secret) throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.CREDENTIAL_REF_FORBIDDEN, 'The original selected credential is unavailable',
    )
    transport = applyAuthSecretToTransport(transport, catalogEntry.authConfig, secret)
  }
  if ('headers' in transport && transport.headers) Object.freeze(transport.headers)
  Object.freeze(transport)
  originalProbes.set(transport, { original, execution, credentialUse })
  await recheckOriginalProbeTransport(transport)
  return transport
}

/**
 * Structured outcome of a single probe attempt. Returned from `probeConnection`
 * and surfaced via `testInstance` so callers (route handler, admin UI) can
 * render lifecycle transitions accurately. `ok: true` means we opened the
 * connection, ran `tools/list`, and received a well-formed descriptor array
 * (which may legitimately be empty for a server that has not registered any
 * tools yet -- that is still a successful handshake).
 */
export type McpProbeResult = {
  ok: boolean
  error?: string
  latencyMs: number
  toolCount?: number
  descriptors?: McpToolDescriptor[]
}

/**
 * Run a one-shot probe under the actual original admission and any selected
 * credential use. ManagerFactory replaces only the provider, never authority.
 *
 * A throw at any stage (transport, protocol, auth, timeout) is captured as
 * `{ ok: false, error }`. A return shape from `listTools` that is not an array
 * is treated as a malformed handshake -- also `ok: false`. Empty arrays are
 * considered a successful handshake.
 */
export const probeConnection = async (
  transport: McpTransportConfig,
  managerFactory: ManagerFactory = defaultManagerFactory,
): Promise<McpProbeResult> => {
  const startedAt = Date.now()
  let manager: McpClientManager | null = null
  try {
    const originalCredentialUse = await recheckOriginalProbeTransport(transport)
    await assertMcpTransportSafe(transport)
    await recheckOriginalProbeTransport(transport)
    const fetchImpl = await createOriginalTeamMcpFetch({ originalCredentialUse: originalCredentialUse ?? undefined })
    manager = managerFactory()
    const spec = transportToConnectionSpec(transport)
    const connectionId = await manager.open(spec.transport === 'http' || spec.transport === 'sse'
      ? { ...spec, fetchImpl } : spec)
    try {
      await recheckOriginalProbeTransport(transport)
      const descriptors = await manager.listTools(connectionId)
      await recheckOriginalProbeTransport(transport)
      if (!Array.isArray(descriptors)) {
        return {
          ok: false,
          error: 'tools/list response was not an array',
          latencyMs: Date.now() - startedAt,
        }
      }
      return {
        ok: true,
        latencyMs: Date.now() - startedAt,
        toolCount: descriptors.length,
        descriptors,
      }
    } finally {
      await manager.close(connectionId).catch(() => undefined)
    }
  } catch (error) {
    if (error instanceof TeamScopeError) throw error
    await recheckOriginalProbeTransport(transport)
    return {
      ok: false,
      error: 'MCP_CONNECTION_PROBE_FAILED',
      latencyMs: Date.now() - startedAt,
    }
  } finally {
    await manager?.closeAll().catch(() => undefined)
    await recheckOriginalProbeTransport(transport)
  }
}
