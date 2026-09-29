import {
  buildAuthorizedTransport,
  loadMcpRunScopeContext,
  EnvSecretResolver,
  fingerprintMcpToolDescriptor,
  isMcpRegistryRowExposed,
  mcpToolDescriptorAnnotationsFromMetadata,
  mcpAuthRequiresCredential,
  resolveCredentialRefWithSource,
  type SecretResolver,
} from '@nessie/mcp-manage'
import {
  type LedgerAttribution,
  type LedgerIdentityService,
} from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  McpCatalogAuthMethod,
} from '@nessie/schemas'
import type { DeepWaterHandoffGuard } from './deepwater-handoff-guard.js'
import type { DeepWaterRunBinder } from './deepwater-run-binder.js'
import {
  addDeepWaterIdentityHeaders,
  isManagedDeepWaterCatalog,
} from './deepwater-ledger-transport.js'
import { isManagedDeepCrmCatalog } from './deepcrm-transport.js'
import {
  prepareDeepCrmRun,
  type DeepCrmEntryFacts,
  type DeepCrmRunOptions,
  type DeepCrmToolsetFacts,
} from './deepcrm-toolset.js'
import type { DeepCrmRowFreshness } from './deepcrm-continuation.js'
import {
  createMcpToolNameAllocator,
  managedMcpToolNames,
} from './mcp-tool-names.js'
import { recordMcpConnectorUsage } from './mcp-usage.js'
import { recordMcpSourceScope } from './mcp-disclosure.js'
import { isFatalToolExecutionError } from './tool-execution-errors.js'
import { dispatchTool } from './tool-dispatch.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'
import type { ToolApprovalSuspension } from './tool-batch.js'
import type { ConsumedSourceSink } from './execute/disclosure-basis.js'

export type McpToolPolicy = Record<string, boolean> | null

type RegistryRow = {
  id: string
  toolId: string
  label: string
  description: string
  inputSchema: unknown
  outputSchema: unknown
  transportConfig: unknown
  metadata: unknown
  grants: Array<{ agentId: string | null; config: unknown; state: string }>
  mcpInstanceId: string | null
  mcpInstance: {
    credentialRef: string | null
    scopeType: string
    scopeId: string
    transportConfig: unknown
    catalogEntry: {
      label: string
      name: string
      visibility: string
      integratedProducts: Array<{ slug: string }>
      authMethod: McpCatalogAuthMethod
      authConfig: unknown
      defaultTransportConfig: unknown
    }
  } | null
}

const stringRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const isManagedDeepWaterRow = (row: RegistryRow): boolean =>
  Boolean(
    row.mcpInstance
    && isManagedDeepWaterCatalog(row.mcpInstance.catalogEntry),
  )

const isManagedDeepCrmRow = (row: RegistryRow): boolean =>
  Boolean(row.mcpInstance && isManagedDeepCrmCatalog(row.mcpInstance.catalogEntry))

const extractOriginalToolName = (row: RegistryRow): string | null => {
  const tc = stringRecord(row.transportConfig)
  if (typeof tc.toolName === 'string' && tc.toolName.length > 0) {
    return tc.toolName
  }
  // Fallback: toolId is `mcp:${instanceId}:${toolName}` — take everything after the last `:`.
  const idx = row.toolId.lastIndexOf(':')
  if (idx >= 0 && idx < row.toolId.length - 1) {
    return row.toolId.slice(idx + 1)
  }
  return null
}

const descriptorFingerprint = (row: RegistryRow, originalToolName: string): string =>
  fingerprintMcpToolDescriptor({
    annotations: mcpToolDescriptorAnnotationsFromMetadata(row.metadata),
    description: row.description, inputSchema: row.inputSchema,
    name: originalToolName, outputSchema: row.outputSchema,
  })

const selectedCredentialScope = (instance: { scopeType: string; scopeId: string }) => ({
  channelId: instance.scopeType === 'channel' ? instance.scopeId : null,
  teamId: instance.scopeType === 'team' ? instance.scopeId : null,
  projectId: instance.scopeType === 'project' ? instance.scopeId : null,
})

export type McpToolEntry = {
  registryEntryId: string
  originalToolName: string
  exposedName: string
  description: string
  inputSchema: Record<string, unknown>
  instanceId: string
  connectorLabel: string
  scopeType: string
  scopeId: string
  /** Present on DeepCRM's entries: its group and access class, or a Task follow-up. */
  deepCrm?: DeepCrmEntryFacts
}

export type McpToolset = {
  entries: McpToolEntry[]
  /**
   * The Ledger names of the managed DeepWater tools that actually reached
   * this run (granted AND in scope) — the structural fact behind the research
   * routing block in the system prompt, which names only these.
   */
  managedResearchToolNames: ReadonlySet<string>
  /** The DeepCRM tools this run holds, for the catalog and the routing block; absent when none. */
  deepCrm?: DeepCrmToolsetFacts | null
  /**
   * Why a run with DeepCRM tools in reach holds none (no person, another
   * team, not signed in), in the words the model repeats.
   */
  deepCrmRefusal?: string | null
  /**
   * Direct dispatch of a real MCP tool by exposed name (views wrap this). A
   * DeepCRM call DeepCRM answers with `input_required` parks the run on an
   * approval (`pendingApproval`), as the builtin gate does.
   */
  dispatch: (
    exposedName: string,
    args: Record<string, unknown>,
    toolCallId?: string,
  ) => Promise<AgenticToolResult & { pendingApproval?: ToolApprovalSuspension }>
  timeoutErrorFor: (exposedName: string) => Error | null
}

const defaultSecretResolver = new EnvSecretResolver()

export { addDeepWaterIdentityHeaders, isManagedDeepWaterCatalog }

export const buildMcpToolset = async (
  prisma: PrismaClient,
  organizationId: string,
  toolPolicy: McpToolPolicy,
  actorContext: AuthorizedActionContext,
  runtimeContext: {
    agentId: string
    agentKind: 'personal_assistant' | 'shared'
    channelId: string
    isPersonalAssistantPresence?: boolean
  },
  // Attribution for operational connector telemetry — every dispatched MCP
  // tool call writes a cost-free row keyed to its org/agent/channel/run. Ledger
  // owns raw provider metering and UOA alone supplies customer billing.
  attribution: LedgerAttribution,
  options: {
    consumedSources?: ConsumedSourceSink
    /** Test seam for the one worker-side transport call. */
    dispatchMcpTool?: typeof dispatchTool
    deepWaterHandoffGuard?: DeepWaterHandoffGuard
    /** Binds every DeepWater call outside a launcher handoff turn to its product run. */
    deepWaterRunBinder?: DeepWaterRunBinder
    ledgerIdentity?: LedgerIdentityService | null
    secretResolver?: SecretResolver
    /** DeepCRM's caller, the run facts its approvals need, and any continuation this run carries. */
    deepCrm?: DeepCrmRunOptions
  } = {},
): Promise<McpToolset> => {
  const secretResolver = options.secretResolver ?? defaultSecretResolver
  const registrySelect = {
      id: true,
      toolId: true,
      label: true,
      description: true,
      inputSchema: true,
      outputSchema: true,
      transportConfig: true,
      metadata: true,
      grants: {
        where: { agentId: runtimeContext.agentId, roleId: null, state: 'allowed' },
        select: { agentId: true, config: true, state: true },
      },
      mcpInstanceId: true,
      mcpInstance: {
        select: {
          credentialRef: true, scopeType: true, scopeId: true, transportConfig: true,
          catalogEntry: { select: { label: true, name: true, visibility: true,
            integratedProducts: { select: { slug: true } }, authMethod: true,
            authConfig: true, defaultTransportConfig: true } },
        },
      },
  } as const
  const rows = (await prisma.toolRegistryEntry.findMany({
    where: {
      organizationId,
      handlerKind: 'mcp',
      enabled: true,
      status: 'active',
    },
    select: registrySelect,
  })) as unknown as RegistryRow[]

  const runScope = await loadMcpRunScopeContext(prisma, actorContext, runtimeContext)
  const deepCrm = await prepareDeepCrmRun(prisma, {
    organizationId, actorContext, agentId: runtimeContext.agentId, attribution,
    ...(options.consumedSources ? { consumedSources: options.consumedSources } : {}),
    rows: rows.filter(isManagedDeepCrmRow).flatMap((row) => {
      const originalToolName = extractOriginalToolName(row)
      return originalToolName && row.mcpInstanceId && row.mcpInstance
        ? [{ teamId: row.mcpInstance.scopeId, instanceId: row.mcpInstanceId, originalToolName,
          metadata: row.metadata }]
        : []
    }),
    ...(options.deepCrm ? { options: options.deepCrm } : {}),
  })

  const entries: McpToolEntry[] = []
  type TransportTarget = {
    registryEntryId: string
    fingerprint: string
    deepWater: boolean
    /** The DeepCRM team whose row this is; its calls take the DeepCRM dispatch. */
    deepCrmTeamId: string | null
    originalToolName: string
    instanceId: string
    /** Present only when the returned tool output is bound to one user. */
    userCredentialScopeId: string | null
  }
  const transportByExposedName = new Map<string, TransportTarget>()
  const managedToolNames = managedMcpToolNames({
    deepWater: rows.some(isManagedDeepWaterRow),
    deepCrmNames: deepCrm.managedNames,
  })
  // Managed DeepWater and DeepCRM rows claim the canonical names first, then a
  // fixed key — Prisma reads unordered, and a reshuffle would re-suffix a
  // colliding tool.
  const allocationKey = (row: RegistryRow): string =>
    `${isManagedDeepWaterRow(row) || isManagedDeepCrmRow(row) ? 0 : 1}\u0000${row.toolId}\u0000${row.id}`
  const orderedRows = [...rows].sort((left, right) => (allocationKey(left) < allocationKey(right) ? -1 : 1))
  const allocateExposedName = createMcpToolNameAllocator(managedToolNames)

  for (const row of orderedRows) {
    if (!row.mcpInstanceId || !row.mcpInstance) continue
    const originalToolName = extractOriginalToolName(row)
    if (!originalToolName) continue
    const deepWater = isManagedDeepWaterCatalog(row.mcpInstance.catalogEntry)
    if (
      !isMcpRegistryRowExposed(
        toolPolicy,
        row.id,
        row.mcpInstance,
        runScope,
        row.metadata,
        row.grants,
        runtimeContext.agentId,
        descriptorFingerprint(row, originalToolName),
      )
    ) {
      continue
    }

    // DeepCRM's app key is the deployment's, never a person's: no credential
    // chain. The row is held only when the run has one person to act for.
    if (isManagedDeepCrmRow(row)) {
      const facts = deepCrm.admit({ teamId: row.mcpInstance.scopeId, instanceId: row.mcpInstanceId,
        originalToolName, metadata: row.metadata })
      if (!facts) continue
      const exposedName = allocateExposedName(originalToolName, true)
      deepCrm.hold(originalToolName, exposedName)
      entries.push({ registryEntryId: row.id, originalToolName, exposedName, description: row.description,
        inputSchema: stringRecord(row.inputSchema), instanceId: row.mcpInstanceId,
        connectorLabel: row.mcpInstance.catalogEntry.label, scopeType: row.mcpInstance.scopeType,
        scopeId: row.mcpInstance.scopeId, deepCrm: facts })
      transportByExposedName.set(exposedName, { registryEntryId: row.id,
        fingerprint: descriptorFingerprint(row, originalToolName), deepWater: false,
        deepCrmTeamId: row.mcpInstance.scopeId, originalToolName, instanceId: row.mcpInstanceId,
        userCredentialScopeId: null })
      continue
    }

    const exposedName = allocateExposedName(originalToolName, deepWater)

    const credential = deepWater
      ? { credentialRef: row.mcpInstance.credentialRef, source: 'instance_default' as const }
      : await resolveCredentialRefWithSource(prisma, row.mcpInstanceId, {
        userId: runScope.effectiveUserId,
        agentId: runtimeContext.agentId,
        ...selectedCredentialScope(row.mcpInstance),
        organizationId,
      })
    const credentialRef = credential.credentialRef
    const secret = credentialRef ? await secretResolver.resolve(credentialRef) : null
    // A connection requiring credentials is not a callable capability for a
    // person without a usable one. This is particularly important for shared
    // OAuth installs: another member must not even see a tool backed by
    // somebody else's personal override, or a stale secret reference whose
    // plaintext can no longer be resolved.
    if (
      !deepWater
      && mcpAuthRequiresCredential(
        row.mcpInstance.catalogEntry.authMethod,
        row.mcpInstance.catalogEntry.authConfig,
      )
      && !secret
    ) {
      continue
    }
    const userCredentialScopeId = !deepWater
      && runScope.effectiveUserId
      && (
        credential.source === 'user_override'
        || row.mcpInstance.scopeType === 'user'
      )
      ? runScope.effectiveUserId
      : null

    try {
      // Merge + parse + apply auth once here so probe (API), the toolset, and
      // the external driver share the exact same header semantics.
      buildAuthorizedTransport({
        catalogDefaultTransportConfig: row.mcpInstance.catalogEntry.defaultTransportConfig,
        instanceTransportConfig: row.mcpInstance.transportConfig,
        authConfig: row.mcpInstance.catalogEntry.authConfig,
        secret,
      })
    } catch {
      // Skip malformed transport configs rather than failing the whole sub-agent.
      continue
    }

    entries.push({
      registryEntryId: row.id,
      originalToolName,
      exposedName,
      description: row.description,
      inputSchema: stringRecord(row.inputSchema),
      instanceId: row.mcpInstanceId,
      connectorLabel: row.mcpInstance.catalogEntry.label,
      scopeType: row.mcpInstance.scopeType,
      scopeId: row.mcpInstance.scopeId,
    })
    transportByExposedName.set(exposedName, {
      registryEntryId: row.id,
      fingerprint: descriptorFingerprint(row, originalToolName),
      deepWater,
      deepCrmTeamId: null,
      originalToolName,
      instanceId: row.mcpInstanceId,
      userCredentialScopeId,
    })
  }

  deepCrm.complete(entries, allocateExposedName)

  /**
   * The row as it stands now, against the one the run was offered: still the
   * same tool, and still this agent's to call. An already loaded schema is
   * never an authorization cache.
   */
  const loadFresh = async (expected: { registryEntryId: string; tool: string; fingerprint: string }) => {
    const [freshRows, freshAgent, freshScope] = await Promise.all([
      prisma.toolRegistryEntry.findMany({
        where: { id: expected.registryEntryId, organizationId,
          handlerKind: 'mcp', enabled: true, status: 'active' },
        select: registrySelect,
      }),
      prisma.agent.findUnique({ where: { id: runtimeContext.agentId },
        select: { toolPolicy: true } }),
      loadMcpRunScopeContext(prisma, actorContext, runtimeContext),
    ])
    const fresh = (freshRows as unknown as RegistryRow[]).find(
      (row) => row.id === expected.registryEntryId,
    )
    const freshPolicy = freshAgent?.toolPolicy && typeof freshAgent.toolPolicy === 'object'
      ? freshAgent.toolPolicy as Record<string, boolean> : null
    const instance = fresh?.mcpInstance
    const current = Boolean(fresh && instance && freshAgent
      && extractOriginalToolName(fresh) === expected.tool
      && descriptorFingerprint(fresh, expected.tool) === expected.fingerprint)
    const exposed = Boolean(current && fresh && instance && isMcpRegistryRowExposed(freshPolicy, fresh.id,
      instance, freshScope, fresh.metadata, fresh.grants, runtimeContext.agentId, expected.fingerprint))
    return { fresh, freshScope, current, exposed }
  }
  const deepCrmFreshness = async (
    expected: { registryEntryId: string; tool: string; fingerprint: string },
  ): Promise<DeepCrmRowFreshness> => {
    const { current, exposed } = await loadFresh(expected)
    return !current ? 'changed' : exposed ? 'current' : 'not_granted'
  }

  /** DeepCRM's own dispatch: an unexpected failure is the model's to read, as for any connector. */
  const dispatchDeepCrm = async (
    inputSummary: string,
    work: () => Promise<Awaited<ReturnType<McpToolset['dispatch']>> | null>,
  ) => {
    try {
      return await work()
    } catch (error) {
      if (isFatalToolExecutionError(error)) throw error
      const message = error instanceof Error ? error.message : String(error)
      return { inputSummary, output: `MCP dispatch error: ${message}`, success: false }
    }
  }

  const dispatch: McpToolset['dispatch'] = async (exposedName, args, toolCallId) => {
    const inputSummary = summarizeToolInput(args)
    const own = await dispatchDeepCrm(inputSummary,
      () => deepCrm.dispatchOwn(exposedName, args, toolCallId, deepCrmFreshness))
    if (own) return own
    const target = transportByExposedName.get(exposedName)
    if (!target) {
      return { inputSummary, output: `Unknown MCP tool: ${exposedName}`, success: false }
    }
    const deepCrmTeamId = target.deepCrmTeamId
    if (deepCrmTeamId) {
      const answer = await dispatchDeepCrm(inputSummary, () => deepCrm.dispatchRow({
        registryEntryId: target.registryEntryId, originalToolName: target.originalToolName, exposedName,
        fingerprint: target.fingerprint, teamId: deepCrmTeamId,
      }, args, toolCallId, deepCrmFreshness))
      return answer ?? { inputSummary, output: `Unknown MCP tool: ${exposedName}`, success: false }
    }
    const startedAt = Date.now()
    let transportInvoked = false
    let userCredentialScopeId = target.userCredentialScopeId
    let sourceScope: { scopeType: string; scopeId: string } | null = null
    const recordMcpDisclosure = async () => {
      if (userCredentialScopeId) {
        options.consumedSources?.add({
          scopeId: userCredentialScopeId,
          scopeType: 'user',
        })
      }
      if (sourceScope) await recordMcpSourceScope(prisma, options.consumedSources, sourceScope)
    }
    try {
      // Registry status, policy, consent fingerprint and credential are
      // checked again immediately before the external call.
      const { fresh, freshScope, exposed } = await loadFresh({ registryEntryId: target.registryEntryId,
        tool: target.originalToolName, fingerprint: target.fingerprint })
      if (!exposed || !fresh?.mcpInstance) {
        return { inputSummary, output: 'This connected operation changed or is no longer authorized. '
          + 'Open its capability guide again.', success: false }
      }
      const credential = target.deepWater
        ? { credentialRef: fresh.mcpInstance.credentialRef, source: 'instance_default' as const }
        : await resolveCredentialRefWithSource(prisma, fresh.mcpInstanceId!, {
          userId: freshScope.effectiveUserId, agentId: runtimeContext.agentId,
          ...selectedCredentialScope(fresh.mcpInstance), organizationId,
        })
      const secret = credential.credentialRef
        ? await secretResolver.resolve(credential.credentialRef) : null
      if (!target.deepWater && mcpAuthRequiresCredential(
        fresh.mcpInstance.catalogEntry.authMethod,
        fresh.mcpInstance.catalogEntry.authConfig,
      ) && !secret) {
        return { inputSummary, output: 'This connected operation needs a current credential.', success: false }
      }
      userCredentialScopeId = !target.deepWater && freshScope.effectiveUserId
        && (credential.source === 'user_override' || fresh.mcpInstance.scopeType === 'user')
        ? freshScope.effectiveUserId : null
      sourceScope = { scopeType: fresh.mcpInstance.scopeType, scopeId: fresh.mcpInstance.scopeId }
      const currentTransport = buildAuthorizedTransport({
        catalogDefaultTransportConfig: fresh.mcpInstance.catalogEntry.defaultTransportConfig,
        instanceTransportConfig: fresh.mcpInstance.transportConfig,
        authConfig: fresh.mcpInstance.catalogEntry.authConfig, secret,
      })
      const dispatchTarget = async (
        stableToolCallId = toolCallId ?? '',
        stableArgs = args,
      ) => {
        let transport = currentTransport
        if (target.deepWater) {
          if (!stableToolCallId) {
            throw new Error('LEDGER_TOOL_CALL_ID_REQUIRED')
          }
          transport = await addDeepWaterIdentityHeaders(
            transport,
            options.ledgerIdentity,
            attribution,
            stableToolCallId,
          )
        }
        transportInvoked = true
        return (options.dispatchMcpTool ?? dispatchTool)({
          spec: { transport: 'mcp', connection: transport, toolName: target.originalToolName },
          args: stableArgs,
          secret: null,
        })
      }
      // A launcher handoff turn belongs to its guard; every other DeepWater
      // call to the run binder (N9.2). The two never see the same call.
      const guarded = target.deepWater && options.deepWaterHandoffGuard?.bound
        ? await options.deepWaterHandoffGuard.dispatchDeepWater(
            target.originalToolName,
            toolCallId,
            args,
            dispatchTarget,
          )
        : target.deepWater && options.deepWaterRunBinder
          ? {
              deliveryToken: null,
              result: (await options.deepWaterRunBinder.dispatch(
                target.originalToolName,
                toolCallId,
                args,
                dispatchTarget,
              )).result,
            }
          : {
              deliveryToken: null,
              result: await dispatchTarget(toolCallId, args),
            }
      const { deliveryToken, result } = guarded
      // A user-specific credential can make its tool result private even when
      // the agent and destination are shared. Record this immediately before
      // returning model-visible output; every view (main and delegate) shares
      // this dispatch closure.
      await recordMcpDisclosure()
      if (transportInvoked) {
        await recordMcpConnectorUsage(prisma, attribution, {
          connectorId: target.instanceId,
          latencyMs: Date.now() - startedAt,
          operation: target.originalToolName,
          success: result.success,
        })
      }
      return {
        ...(target.deepWater && deliveryToken && options.deepWaterHandoffGuard
          ? {
              acknowledgeDelivery: () =>
                options.deepWaterHandoffGuard?.markDelivered(deliveryToken),
            }
          : {}),
        inputSummary,
        output: result.output,
        success: result.success,
      }
    } catch (error) {
      if (transportInvoked) {
        await recordMcpDisclosure()
        await recordMcpConnectorUsage(prisma, attribution, {
          connectorId: target.instanceId,
          latencyMs: Date.now() - startedAt,
          operation: target.originalToolName,
          success: false,
        })
      }
      if (isFatalToolExecutionError(error)) throw error
      const message = error instanceof Error ? error.message : String(error)
      return { inputSummary, output: `MCP dispatch error: ${message}`, success: false }
    }
  }

  return {
    entries,
    deepCrm: deepCrm.facts(),
    deepCrmRefusal: deepCrm.refusalSentence(),
    managedResearchToolNames: new Set(
      [...transportByExposedName.values()].filter((t) => t.deepWater).map((t) => t.originalToolName),
    ),
    dispatch,
    timeoutErrorFor: (exposedName) => {
      const target = transportByExposedName.get(exposedName)
      return target?.deepWater
        ? options.deepWaterHandoffGuard?.timeoutErrorFor(target.originalToolName) ?? null
        : null
    },
  }
}
