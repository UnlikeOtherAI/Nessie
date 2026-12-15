import { captureWorkerRemoteFault } from '../instrument.js'
import { analyticsCredential, analyticsToolPermitted, connectorToolInMode,
  buildAuthorizedTransport,
  sameFirstPartySource,
  stripeKeyMode,
  loadMcpRunScopeContext,
  EnvSecretResolver,
  isMcpRegistryRowExposed,
  mcpAuthRequiresCredential,
  resolveCredentialRefWithSource,
  type FirstPartySource,
  type SecretResolver,
} from '@nessie/mcp-manage'
import type { LedgerAttribution, LedgerIdentityService } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { DeepWaterHandoffGuard } from './deepwater-handoff-guard.js'
import type { DeepWaterRunBinder } from './deepwater-run-binder.js'
import {
  isManagedDeepWaterCatalog,
} from './deepwater-ledger-transport.js'
import {
  descriptorFingerprint,
  extractOriginalToolName,
  isManagedDeepCrmRow,
  isManagedDeepWaterRow,
  loadFreshRegistryRow,
  mcpRegistryRowSelect,
  selectedCredentialScope,
  stringRecord,
  type RegistryRow,
} from './mcp-registry-row.js'
import {
  prepareDeepCrmRun,
  type DeepCrmEntryFacts,
  type DeepCrmRunOptions,
  type DeepCrmToolsetFacts,
} from './deepcrm-toolset.js'
import type { DeepCrmRowFreshness } from './deepcrm-continuation.js'
import { admitFirstPartyRow, type FirstPartyRunOptions } from './mcp-first-party.js'
import { createMcpToolNameAllocator, managedMcpToolNames } from './mcp-tool-names.js'
import { createMcpCredentialRecovery } from './mcp-credential-recovery.js'
import { recordMcpConnectorUsage } from './mcp-usage.js'
import { recordMcpSourceScope } from './mcp-disclosure.js'
import { isFatalToolExecutionError } from './tool-execution-errors.js'
import { dispatchTool } from './tool-dispatch.js'
import { coerceToolArgumentsToSchema, toolArgumentShapeFailure } from './tool-argument-coercion.js'
import { dispatchAuthorizedMcpTransport } from './mcp-transport-dispatch.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'
import type { ToolApprovalSuspension } from './tool-batch.js'
import type { ConsumedSourceSink } from './execute/disclosure-basis.js'
import { blocksPrivateMcpDestination, personalMcpCredentialOwner } from './mcp-private-destination.js'
import { requesterOwnsPrivateSources } from './execute/private-conversation-write-gate.js'

export type McpToolPolicy = Record<string, boolean> | null

export type McpToolEntry = {
  registryEntryId: string
  originalToolName: string
  exposedName: string
  /**
   * The registry row's `label`: the server's own `Tool.title`, or the tool's
   * name when it has none — what a person reads the call as.
   */
  title: string
  description: string
  inputSchema: Record<string, unknown>
  instanceId: string
  instanceCreatedAt?: Date
  accountLabel?: string
  connectorLabel: string
  scopeType: string
  scopeId: string
  personalCredentialOwnerUserId?: string | null
  /** Managed DeepWater: the brief keeps the run's sources (`blocksPrivateConversationWrite`'s `managedResearch`). */
  deepWater?: true
  purposeDescriptor?: unknown
  catalogueRevision?: string
  deepCrm?: DeepCrmEntryFacts
  /** The row's stored first-party effect is `write`: every call asks its person (`tool-standing-consent.ts`). */
  firstPartyWrite?: true
  advertisingApproverId?: string
  readAdvertisingReview?: (args: Record<string, unknown>, toolCallId: string) => Promise<Record<string, unknown> | null>
  verifyAdvertisingReceipt?: (args: Record<string, unknown>, toolCallId: string) => Promise<boolean>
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
    signal?: AbortSignal,
    approvedAdvertisingWrite?: boolean,
  ) => Promise<AgenticToolResult & { pendingApproval?: ToolApprovalSuspension }>
  timeoutErrorFor: (exposedName: string) => Error | null
}
const defaultSecretResolver = new EnvSecretResolver()
export { addDeepWaterIdentityHeaders, isManagedDeepWaterCatalog } from './deepwater-ledger-transport.js'
export const buildMcpToolset = async (
  prisma: PrismaClient,
  organizationId: string,
  toolPolicy: McpToolPolicy,
  actorContext: AuthorizedActionContext,
  runtimeContext: {
    agentId: string
    agentKind: 'personal_assistant' | 'shared'
    channelId: string
    selectedTeamId?: string | null
    isPersonalAssistantPresence?: boolean
  },
  // Attribution for operational connector telemetry — every dispatched MCP
  // tool call writes a cost-free row keyed to its org/agent/channel/run. Ledger
  // owns raw provider metering and UOA alone supplies customer billing.
  attribution: LedgerAttribution,
  options: {
    consumedSources?: ConsumedSourceSink
    recovery?: { triggerId: string | null; threadId: string; runId: string }
    /** Test seam for the one worker-side transport call. */
    dispatchMcpTool?: typeof dispatchTool
    deepWaterHandoffGuard?: DeepWaterHandoffGuard
    /** Binds every DeepWater call outside a launcher handoff turn to its product run. */
    deepWaterRunBinder?: DeepWaterRunBinder
    ledgerIdentity?: LedgerIdentityService | null
    secretResolver?: SecretResolver
    /** DeepCRM's caller, the run facts its approvals need, and any continuation this run carries. */
    deepCrm?: DeepCrmRunOptions
    /** What a first-party connector's in-process handlers need from the run (`mcp-first-party.ts`). */
    firstParty?: FirstPartyRunOptions
  } = {},
): Promise<McpToolset> => {
  const secretResolver = options.secretResolver ?? defaultSecretResolver
  const registrySelect = mcpRegistryRowSelect(runtimeContext.agentId)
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
  const credentialRecovery = createMcpCredentialRecovery(prisma, {
    realtime: options.deepCrm?.realtime, organizationId, agentId: runtimeContext.agentId,
    userId: runScope.effectiveUserId ?? null, run: options.recovery,
  })
  const deepCrm = await prepareDeepCrmRun(prisma, {
    organizationId, actorContext, agentId: runtimeContext.agentId, attribution,
    ...(options.consumedSources ? { consumedSources: options.consumedSources } : {}),
    rows: rows.filter(isManagedDeepCrmRow).flatMap((row) => {
      const originalToolName = extractOriginalToolName(row)
      return originalToolName && row.mcpInstanceId && row.mcpInstance
        ? [{ registryEntryId: row.id, teamId: row.mcpInstance.scopeId, instanceId: row.mcpInstanceId, originalToolName,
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
    /** A first-party connector's row: its calls run that provider's handler in-process. */
    firstParty: FirstPartySource | null
    inputSchema: Record<string, unknown>
    originalToolName: string
    instanceId: string
    scopeType?: string
    scopeId?: string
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

  // Full catalogues can have hundreds of rows using the same account. Dispatch always resolves afresh.
  const inventoryCredentials = new Map<string, {
    credential: Awaited<ReturnType<typeof resolveCredentialRefWithSource>>
    secret: string | null
  }>()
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
      entries.push({ registryEntryId: row.id, originalToolName, exposedName, title: row.label,
        description: row.description, inputSchema: stringRecord(row.inputSchema), instanceId: row.mcpInstanceId,
        connectorLabel: row.mcpInstance.catalogEntry.label, scopeType: row.mcpInstance.scopeType,
        scopeId: row.mcpInstance.scopeId, deepCrm: facts,
      })
      transportByExposedName.set(exposedName, { registryEntryId: row.id,
        fingerprint: descriptorFingerprint(row, originalToolName), deepWater: false,
        deepCrmTeamId: row.mcpInstance.scopeId, firstParty: null, inputSchema: stringRecord(row.inputSchema),
        originalToolName, instanceId: row.mcpInstanceId, userCredentialScopeId: null })
      continue
    }

    const { catalogEntryId, fullToolset } = row.mcpInstance
    if (!connectorToolInMode(catalogEntryId, fullToolset === true, originalToolName)) continue
    const admission = admitFirstPartyRow(row)
    if (admission.kind === 'malformed') continue
    const exposedName = allocateExposedName(originalToolName, deepWater)

    let resolved = inventoryCredentials.get(row.mcpInstanceId)
    if (!resolved) {
      const credential = deepWater
        ? { credentialRef: row.mcpInstance.credentialRef, source: 'instance_default' as const }
        : await resolveCredentialRefWithSource(prisma, row.mcpInstanceId, {
          userId: runScope.effectiveUserId, agentId: runtimeContext.agentId,
          ...selectedCredentialScope(row.mcpInstance), organizationId,
        })
      const secret = credential.credentialRef ? await secretResolver.resolve(credential.credentialRef) : null
      resolved = { credential, secret }
      inventoryCredentials.set(row.mcpInstanceId, resolved)
    }
    const { credential, secret } = resolved
    const credentialRef = credential.credentialRef
    // Never advertise a credential-backed tool without this person's usable secret.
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
    if (admission.kind === 'first_party' && admission.source.provider === 'google-analytics'
      && (!secret || !analyticsToolPermitted(originalToolName, analyticsCredential(secret)))) continue
    if (admission.kind === 'first_party' && admission.source.provider === 'stripe') {
      const mode = secret && stripeKeyMode(secret)
      if (!mode || (admission.effect === 'write' && mode === 'live')) continue
    }
    const userCredentialScopeId = personalMcpCredentialOwner({ managed: deepWater,
      userId: runScope.effectiveUserId, scopeType: row.mcpInstance.scopeType,
      credentialSource: credential.source, hasCredential: Boolean(credentialRef && secret) })

    try {
      // Merge + parse + apply auth once here so probe (API), the toolset, and
      // the external driver share the exact same header semantics.
      buildAuthorizedTransport({
        catalogDefaultTransportConfig: row.mcpInstance.catalogEntry.defaultTransportConfig,
        instanceTransportConfig: row.mcpInstance.transportConfig,
        authConfig: row.mcpInstance.catalogEntry.authConfig,
        secret,
      })
    } catch (error) {
      captureWorkerRemoteFault(error, 'mcp_dispatch', 'invalid_transport_config')
      // Skip malformed transport configs rather than failing the whole sub-agent.
      continue
    }

    entries.push({
      registryEntryId: row.id, originalToolName, exposedName, title: row.label,
      description: row.mcpInstance.accountLabel ? `[${row.mcpInstance.accountLabel}] ${row.description}` : row.description, inputSchema: stringRecord(row.inputSchema), instanceId: row.mcpInstanceId,
      ...(row.mcpInstance.createdAt ? { instanceCreatedAt: row.mcpInstance.createdAt } : {}),
      ...(row.mcpInstance.accountLabel ? { accountLabel: row.mcpInstance.accountLabel } : {}),
      connectorLabel: row.mcpInstance.catalogEntry.label,
      purposeDescriptor: row.mcpInstance.catalogEntry.purposeDescriptor,
      catalogueRevision: row.mcpInstance.catalogueRevision ?? undefined,
      scopeType: row.mcpInstance.scopeType, scopeId: row.mcpInstance.scopeId,
      personalCredentialOwnerUserId: userCredentialScopeId, ...(deepWater ? { deepWater: true as const } : {}),
      ...(admission.kind === 'first_party' && admission.effect === 'write' ? { firstPartyWrite: true as const } : {}),
    })
    transportByExposedName.set(exposedName, {
      registryEntryId: row.id,
      fingerprint: descriptorFingerprint(row, originalToolName),
      deepWater,
      deepCrmTeamId: null,
      firstParty: admission.kind === 'first_party' ? admission.source : null,
      inputSchema: stringRecord(row.inputSchema),
      originalToolName,
      instanceId: row.mcpInstanceId,
      scopeType: row.mcpInstance.scopeType,
      scopeId: row.mcpInstance.scopeId,
      userCredentialScopeId,
    })
  }

  inventoryCredentials.clear()
  deepCrm.complete(entries, allocateExposedName)

  const loadFresh = (expected: { registryEntryId: string; tool: string; fingerprint: string }) =>
    loadFreshRegistryRow(prisma, { organizationId, actorContext, runtimeContext, select: registrySelect }, expected)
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
      captureWorkerRemoteFault(error, 'mcp_dispatch', 'unexpected_dispatch_failure')
      const message = error instanceof Error ? error.message : String(error)
      return { inputSummary, output: `MCP dispatch error: ${message}`, success: false }
    }
  }

  const dispatch: McpToolset['dispatch'] = async (exposedName, rawArgs, toolCallId, signal) => {
    signal?.throwIfAborted()
    const ownSummary = summarizeToolInput(rawArgs)
    const own = await dispatchDeepCrm(ownSummary,
      () => deepCrm.dispatchOwn(exposedName, rawArgs, toolCallId, deepCrmFreshness))
    if (own) return own
    const target = transportByExposedName.get(exposedName)
    if (!target) {
      return { inputSummary: ownSummary, output: `Unknown MCP tool: ${exposedName}`, success: false }
    }
    let args: Record<string, unknown>
    try { args = coerceToolArgumentsToSchema(target.inputSchema, rawArgs) } catch (error) {
      const failure = toolArgumentShapeFailure(error)
      if (failure) return failure
      throw error
    }
    const inputSummary = summarizeToolInput(args)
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
    let usageRecorded = false
    let dispatchedToolCallId: string | undefined
    const recordUsage = async (success: boolean) => {
      if (!transportInvoked || usageRecorded) return
      usageRecorded = true
      await recordMcpConnectorUsage(prisma, attribution, {
        connectorId: target.instanceId, latencyMs: Date.now() - startedAt,
        operation: target.originalToolName, success,
        deepWater: target.deepWater, toolCallId: dispatchedToolCallId,
      })
    }
    let usedCredentialRef: string | null = null
    let userCredentialScopeId = target.userCredentialScopeId
    let sourceScope: { scopeType: string; scopeId: string } | null = null
    const recordMcpDisclosure = async () => {
      if (userCredentialScopeId) {
        options.consumedSources?.add({
          scopeId: userCredentialScopeId,
          scopeType: 'user',
        })
      }
      if (sourceScope) {
        await recordMcpSourceScope(prisma, options.consumedSources, sourceScope,
          { id: runtimeContext.channelId, organizationId })
      }
    }
    try {
      // Registry status, policy, consent fingerprint and credential are
      // checked again immediately before the external call.
      const { fresh, freshScope, exposed } = await loadFresh({ registryEntryId: target.registryEntryId,
        tool: target.originalToolName, fingerprint: target.fingerprint })
      if (!exposed || !fresh?.mcpInstance || fresh.mcpInstance.scopeType !== target.scopeType
        || fresh.mcpInstance.scopeId !== target.scopeId) {
        return { inputSummary, output: 'This connected operation changed or is no longer authorized. '
          + 'Open its capability guide again.', success: false }
      }
      const admission = admitFirstPartyRow(fresh)
      if (admission.kind === 'malformed' || (target.firstParty
        ? admission.kind !== 'first_party' || !sameFirstPartySource(target.firstParty, admission.source)
        : admission.kind !== 'remote')) {
        return { inputSummary, output: 'This connected operation changed. Open its capability guide again.', success: false }
      }
      const credential = target.deepWater
        ? { credentialRef: fresh.mcpInstance.credentialRef, source: 'instance_default' as const }
        : await resolveCredentialRefWithSource(prisma, fresh.mcpInstanceId!, {
          userId: freshScope.effectiveUserId, agentId: runtimeContext.agentId,
          ...selectedCredentialScope(fresh.mcpInstance), organizationId,
        })
      const secret = credential.credentialRef
        ? await secretResolver.resolve(credential.credentialRef) : null
      usedCredentialRef = credential.credentialRef
      if (!target.deepWater && usedCredentialRef && options.recovery) {
        await credentialRecovery.admit({ instanceId: target.instanceId, credentialRef: usedCredentialRef })
      }
      if (!target.deepWater && mcpAuthRequiresCredential(
        fresh.mcpInstance.catalogEntry.authMethod,
        fresh.mcpInstance.catalogEntry.authConfig,
      ) && !secret) {
        return { inputSummary, output: 'This connected operation needs a current credential.', success: false }
      }
      userCredentialScopeId = personalMcpCredentialOwner({ managed: target.deepWater,
        userId: freshScope.effectiveUserId, scopeType: fresh.mcpInstance.scopeType,
        credentialSource: credential.source, hasCredential: Boolean(usedCredentialRef && secret) })
      // DeepWater unions the run's sources into its brief, so it is the live asker's own while they wrote them all.
      const asker = actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null
      if (blocksPrivateMcpDestination({ agentKind: runtimeContext.agentKind, consumedSources: options.consumedSources,
        ownerUserId: !target.deepWater ? userCredentialScopeId : options.consumedSources
          && requesterOwnsPrivateSources({ consumedSources: options.consumedSources }, asker) ? asker : null })) {
        return { inputSummary, output: 'This run used a private conversation, so it cannot write to that destination.',
          success: false }
      }
      sourceScope = { scopeType: fresh.mcpInstance.scopeType, scopeId: fresh.mcpInstance.scopeId }
      const freshInstanceTransport = fresh.mcpInstance.transportConfig
      const currentTransport = buildAuthorizedTransport({
        catalogDefaultTransportConfig: fresh.mcpInstance.catalogEntry.defaultTransportConfig,
        instanceTransportConfig: fresh.mcpInstance.transportConfig,
        authConfig: fresh.mcpInstance.catalogEntry.authConfig, secret,
      })
      const dispatchTarget = async (
        stableToolCallId = toolCallId ?? '',
        stableArgs = args,
      ) => {
        return dispatchAuthorizedMcpTransport({ transport: currentTransport, toolName: target.originalToolName,
          args: stableArgs, toolCallId: stableToolCallId, deepWater: target.deepWater,
          ledgerIdentity: options.ledgerIdentity, attribution, firstParty: target.firstParty,
          secret, instanceTransportConfig: freshInstanceTransport, firstPartyOptions: options.firstParty ?? {},
          dispatch: options.dispatchMcpTool, signal,
          onDispatch: () => { transportInvoked = true; dispatchedToolCallId = stableToolCallId },
        })
      }
      // Launcher calls belong to the guard; other DeepWater calls to the binder.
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
      // Stamp personal output before every view (main and delegate) sees it.
      await recordUsage(result.success)
      await recordMcpDisclosure()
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
      const fatal = isFatalToolExecutionError(error)
      if (!fatal) captureWorkerRemoteFault(error, 'mcp_dispatch', 'unexpected_dispatch_failure')
      if (transportInvoked) {
        await recordUsage(false)
        await recordMcpDisclosure()
      }
      if (fatal) throw error
      if (!target.deepWater && usedCredentialRef && await credentialRecovery.reject({
        instanceId: target.instanceId, credentialRef: usedCredentialRef,
      }, error)) {
        return { inputSummary, output: 'This app rejected its sign-in. A recovery card was offered to its user; '
          + 'affected routines are paused. Reconnect, then choose Resume and catch up.', success: false }
      }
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
