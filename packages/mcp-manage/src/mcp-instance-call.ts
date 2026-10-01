import {
  McpClientManager,
  type McpConnectionId,
  type McpToolCallContinuation,
  type McpToolResult,
} from '@nessie/mcp-client'
import { McpTransportConfigSchema, type McpTransportConfig } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import {
  assertOriginalMcpCredentialUse,
  captureOriginalMcpCredentialUse,
  freshTeamAuthority,
  recheckOriginalMcpExecution,
  type OriginalMcpCredentialUse,
  type OriginalMcpExecution,
} from '@nessie/runtime'

import { applyAuthSecretToTransport, mcpAuthRequiresCredential } from './auth-apply.js'
import { resolveCredentialRef, type CredentialResolutionContext } from './mcp-credentials.js'
import { MCP_INSTANCE_ERROR_CODES, McpInstanceError } from './mcp-instance-errors.js'
import { assertMcpTransportSafe, createOriginalTeamMcpFetch } from './mcp-security.js'
import { transportToConnectionSpec, type ManagerFactory } from './mcp-instance-probe.js'
import type { SecretResolver } from './secret-resolver.js'
import { isManagedIntegrationCatalogRecord, managedIntegrationCatalogSelect } from './managed-products.js'

/**
 * Shared "connect to one instance + call one tool" plumbing.
 *
 * Both the worker (the agent-loop MCP toolset + the external-conversation driver)
 * and the API (external-agent history hydration) need to turn a stored
 * `McpServerInstance` + its catalog entry into a ready-to-dispatch transport with
 * the right auth header applied, and to open a one-shot connection to call a
 * single tool. Keeping the transport-build + auth-apply + tool-call in one place
 * (alongside `probeConnection`, which already opens connections API-side) means
 * probe, the toolset, the driver, and hydration can never disagree about how a
 * credential becomes a header. Pure `@nessie/mcp-manage` internals — no worker or
 * API imports — so both sides consume the identical implementation.
 */

const stringRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/**
 * Merge a catalog entry's default transport config with the instance override,
 * parse it into a typed transport, and apply the resolved secret as the auth
 * header the catalog's `authConfig` dictates. Pure — no I/O.
 */
export const buildAuthorizedTransport = (input: {
  catalogDefaultTransportConfig: unknown
  instanceTransportConfig: unknown
  authConfig: unknown
  secret: string | null
}): McpTransportConfig => {
  const parsed = McpTransportConfigSchema.safeParse({
    ...stringRecord(input.catalogDefaultTransportConfig),
    ...stringRecord(input.instanceTransportConfig),
  })
  if (!parsed.success) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      `Resolved transport config is invalid: ${
        parsed.error.issues[0]?.message ?? 'shape mismatch'
      }`,
    )
  }
  return applyAuthSecretToTransport(parsed.data, input.authConfig, input.secret)
}

export type ResolvedMcpInstance = {
  transport: McpTransportConfig
  lifecycleState: string
  authMethod: string
  originalCredentialUse: OriginalMcpCredentialUse | null
}

type OriginalMcpCall = {
  originalExecution?: OriginalMcpExecution
  originalCredentialUse?: OriginalMcpCredentialUse
  /** An additional captured restriction; original source and credential checks remain mandatory. */
  revalidate?: () => Promise<void>
}

const recheckOriginalCall = async (input: OriginalMcpCall): Promise<void> => {
  await freshTeamAuthority()
  if (input.originalExecution) await recheckOriginalMcpExecution(input.originalExecution)
  if (input.originalCredentialUse) await assertOriginalMcpCredentialUse(input.originalCredentialUse)
  await input.revalidate?.()
}

/**
 * Load one MCP server instance + its catalog entry, resolve the per-principal
 * credential (7-level chain, OAuth-aware via the injected resolver), and return
 * a transport with auth applied. Returns `null` when the instance is missing
 * or an auth-requiring catalog entry has no resolvable credential, so callers
 * can surface a "needs setup" state rather than making an unauthenticated call.
 */
export const resolveInstanceMcpTransport = async (
  prisma: PrismaClient,
  instanceId: string,
  credentialContext: CredentialResolutionContext,
  secretResolver: SecretResolver,
  originalExecution?: OriginalMcpExecution,
): Promise<ResolvedMcpInstance | null> => {
  const original = await freshTeamAuthority()
  await recheckOriginalCall({ originalExecution })
  const instance = await prisma.mcpServerInstance.findUnique({
    where: { id: instanceId },
    select: {
      organizationId: true,
      teamId: true,
      scopeType: true,
      scopeId: true,
      transportConfig: true,
      lifecycleState: true,
      catalogEntry: {
        select: { ...managedIntegrationCatalogSelect,
          authConfig: true, authMethod: true, defaultTransportConfig: true },
      },
    },
  })
  await recheckOriginalCall({ originalExecution })
  if (!instance || !instance.catalogEntry) {
    return null
  }
  if (instance.organizationId !== original.scope.organizationId || instance.teamId !== original.scope.teamId) {
    throw new TeamScopeError()
  }
  const credentialRef = await resolveCredentialRef(prisma, instanceId, credentialContext, originalExecution)
  const managed = isManagedIntegrationCatalogRecord(instance.catalogEntry)
  const productKey = managed && (
    (instance.catalogEntry.name === 'deepsignal' && credentialRef === 'DEEPSIGNAL_MCP_APP_KEY')
    || (instance.catalogEntry.name === 'deep-water' && credentialRef === 'LEDGER_PROXY_TOKEN')
  )
  if (credentialRef && !credentialRef.startsWith('secret_') && !productKey) throw new TeamScopeError()
  const parents = originalExecution ? await recheckOriginalMcpExecution(originalExecution) : null
  const originalCredentialUse = credentialRef && !productKey
    ? await captureOriginalMcpCredentialUse({ instanceId, credentialRef, triggerId: parents?.triggerId ?? null })
    : null
  const captured = { originalExecution, originalCredentialUse: originalCredentialUse ?? undefined }
  await recheckOriginalCall(captured)
  const secret = credentialRef ? await secretResolver.resolve(credentialRef) : null
  await recheckOriginalCall(captured)

  // A pending OAuth instance deliberately reaches the caller without a
  // credential so it can render its actionable sign-in state from
  // `lifecycleState`. It remains non-callable: every consumer checks that
  // state before opening a transport. Other auth-requiring instances fail
  // closed when their caller has no usable plaintext secret.
  const pendingOAuth =
    instance.catalogEntry.authMethod === 'oauth2'
    && instance.lifecycleState !== 'active'
  if (
    mcpAuthRequiresCredential(
      instance.catalogEntry.authMethod,
      instance.catalogEntry.authConfig,
    )
    && !secret
    && !pendingOAuth
  ) {
    return null
  }

  return {
    transport: buildAuthorizedTransport({
      catalogDefaultTransportConfig: instance.catalogEntry.defaultTransportConfig,
      instanceTransportConfig: instance.transportConfig,
      authConfig: instance.catalogEntry.authConfig,
      secret,
    }),
    lifecycleState: instance.lifecycleState,
    authMethod: instance.catalogEntry.authMethod,
    originalCredentialUse,
  }
}

const defaultManagerFactory: ManagerFactory = () => new McpClientManager()

/**
 * Open a one-shot connection to `transport`, hand it to `action`, and always
 * close it. The SSRF guard runs before any socket opens. The one seam every
 * call to a stored instance goes through — a tool call, and a managed
 * product's listing, guide reads and Task follow-ups (DeepCRM's `tools/list`,
 * `resources/read`, `prompts/get`, `tasks/*`) — so none of them opens a
 * connection its own way.
 */
export const withInstanceMcpConnection = async <T>(
  input: OriginalMcpCall & {
    transport: McpTransportConfig
    managerFactory?: ManagerFactory
  },
  action: (manager: McpClientManager, connectionId: McpConnectionId) => Promise<T>,
): Promise<T> => {
  await recheckOriginalCall(input)
  await assertMcpTransportSafe(input.transport)
  await recheckOriginalCall(input)
  const fetchImpl = await createOriginalTeamMcpFetch(input)
  const manager = (input.managerFactory ?? defaultManagerFactory)()
  let connectionId: McpConnectionId | null = null
  try {
    const spec = transportToConnectionSpec(input.transport)
    connectionId = await manager.open(spec.transport === 'http' || spec.transport === 'sse'
      ? { ...spec, fetchImpl } : spec)
    await recheckOriginalCall(input)
    const result = await action(manager, connectionId)
    await recheckOriginalCall(input)
    return result
  } finally {
    if (connectionId) {
      await manager.close(connectionId).catch(() => undefined)
    }
    await manager.closeAll().catch(() => undefined)
    await recheckOriginalCall(input)
  }
}

/**
 * Open a one-shot connection to `transport` and call `toolName` with `args`,
 * returning the raw MCP tool result. The transport must already carry any auth
 * header (build it with {@link resolveInstanceMcpTransport}). The connection is
 * always closed, and the SSRF guard runs before any socket opens.
 *
 * `continuation` is the MRTR retry of an `input_required` answer: the answers
 * and the echoed `requestState` ride beside `args`, which stay the frozen
 * arguments the first call sent.
 */
export const callInstanceTool = async (input: OriginalMcpCall & {
  transport: McpTransportConfig
  toolName: string
  args: unknown
  timeoutMs?: number
  abort?: AbortSignal
  continuation?: McpToolCallContinuation
  managerFactory?: ManagerFactory
}): Promise<McpToolResult> =>
  withInstanceMcpConnection(input, (manager, connectionId) =>
    manager.callTool(connectionId, input.toolName, input.args, {
      timeoutMs: input.timeoutMs,
      abort: input.abort,
      ...(input.continuation ? { continuation: input.continuation } : {}),
    }))
