import { CONNECTOR_CREDENTIAL_CAPTURE_INSTRUCTION } from '@nessie/runtime'
import {
  canManageInstanceScope,
  discoverMcpEndpoint,
  listInstancesVisibleToUser,
  isManagedIntegrationInstance,
  loadCatalogLocks,
  searchMcpLibrary,
  type CatalogLock,
  type McpInstanceRow,
  type McpLibraryEntry,
} from '@nessie/mcp-manage'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  buildConnectorContext,
  describeAuth,
  runTestAndDescribe,
  type ConnectorToolContext,
} from './connector-runtime.js'
import { formatSection, truncate } from './tool-output.js'

export {
  runConnectorAuthorizeTool,
  runConnectorInstallTool,
} from './connector-provisioning.js'

/**
 * Personal-assistant MCP connector management tools.
 *
 * The PA acts as its owner, so every operation here re-derives the acting
 * user's rights from the database via the same `@nessie/mcp-manage` helpers
 * the `/api/v1/integrations/mcp/*` routes use: members self-serve at their own user scope,
 * owners/admins can additionally install at the shared scopes ("make this
 * available to the whole team/org"). Credentials enter through the masked
 * card or Settings form, never a model tool argument.
 */

const formatLibraryEntry = (entry: McpLibraryEntry): string =>
  [
    `- ${entry.label} (${entry.name}) [${entry.source}] catalogEntryId=${entry.catalogEntryId ?? 'custom'}`,
    `  url=${entry.url} transport=${entry.transport} | ${describeAuth(entry.authMethod, entry.authHint)}`,
    `  Current Nessie approval: ${entry.nessieApproved === true ? 'yes' : 'no'}; `
      + `made by Nessie: ${entry.madeByNessie === true ? 'yes' : 'no'}`,
    entry.description ? `  ${truncate(entry.description, 160)}` : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n')

/**
 * Who locked it, in the words the refusal at install will use: the instance
 * administrator's lock reaches every organisation, the organisation's own
 * reaches only it. The instance lock is named when both hold.
 */
const lockedLine = (locks: readonly CatalogLock[]): string | null => {
  const [inForce] = locks
  if (!inForce) return null
  return inForce.scope === 'instance'
    ? '  LOCKED for every organisation on this Nessie — members cannot install this'
    : "  LOCKED by your organisation's admins — members cannot install this"
}

const discoveredToolCount = (instance: McpInstanceRow): number =>
  Array.isArray(instance.discoveredTools) ? instance.discoveredTools.length : 0

const formatInstanceLine = (
  instance: McpInstanceRow,
  catalogLabel: string,
  authMethod: string | null,
): string => {
  const needsCredential =
    authMethod !== null
    && authMethod !== 'none'
    && !instance.credentialRef
    && instance.lifecycleState !== 'active'
  return [
    `- ${catalogLabel}${instance.accountLabel ? ` (${instance.accountLabel})` : ''} | scope=${instance.scopeType} | state=${instance.lifecycleState}`
    + ` | tools=${discoveredToolCount(instance)} | instanceId=${instance.id}`,
    needsCredential ? `  ${authMethod === 'oauth2'
      ? 'Use connector_authorize for provider consent.'
      : CONNECTOR_CREDENTIAL_CAPTURE_INSTRUCTION}` : null,
    instance.lastError ? `  last error: ${truncate(instance.lastError, 140)}` : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
}

// ─── connector_list ─────────────────────────────────────────────────────────

export const runConnectorListTool = async (
  context: BuiltinToolRuntimeContext,
): Promise<ToolExecutionResult> => {
  const ctx = await buildConnectorContext(context)
  const instances = await listInstancesVisibleToUser(
    context.prisma,
    ctx.organizationId,
    ctx.userId,
    ctx.access,
  )
  const catalogEntries = await context.prisma.mcpCatalogEntry.findMany({
    where: { id: { in: instances.map((i) => i.catalogEntryId) } },
    select: { id: true, label: true, authMethod: true },
  })
  const catalogById = new Map(catalogEntries.map((entry) => [entry.id, entry]))
  const lines = instances.map((instance) => {
    const entry = catalogById.get(instance.catalogEntryId)
    return formatInstanceLine(
      instance,
      entry?.label ?? 'Unknown connector',
      entry?.authMethod ?? null,
    )
  })
  return {
    inputSummary: '',
    outputPreview:
      formatSection(`Connectors (${lines.length})`, lines)
      || 'No connectors installed or shared with you yet. Use connector_library_search or connector_discover to add one.',
    toolName: 'connector_list',
  }
}

// ─── connector_library_search ───────────────────────────────────────────────

export const runConnectorLibrarySearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: { query: string },
): Promise<ToolExecutionResult> => {
  const ctx = await buildConnectorContext(context)
  const query = input.query.trim()

  const catalogHits = await context.prisma.mcpCatalogEntry.findMany({
    where: {
      OR: [{ organizationId: ctx.organizationId }, { organizationId: null }],
      AND: [
        {
          OR: [
            { visibility: 'public', status: 'published' },
            { ownerUserId: ctx.userId },
          ],
        },
        {
          OR: [
            { name: { contains: query, mode: 'insensitive' } },
            { label: { contains: query, mode: 'insensitive' } },
            { description: { contains: query, mode: 'insensitive' } },
          ],
        },
      ],
    },
    select: {
      id: true,
      organizationId: true,
      name: true,
      label: true,
      description: true,
      authMethod: true,
      locked: true,
      lockedAt: true,
      lockedBy: true,
    },
    take: 10,
  })
  // Locked for this organisation: the entry's flag or the organisation's own lock.
  const locks = await loadCatalogLocks(context.prisma, ctx.organizationId, catalogHits)
  const catalogLines = catalogHits.map((entry) =>
    [
      `- ${entry.label} (${entry.name}) [org catalog] catalogEntryId=${entry.id}`,
      lockedLine(locks.get(entry.id) ?? [])
        ?? `  ${describeAuth(entry.authMethod, null)} | install with connector_install`,
    ].join('\n'),
  )

  const { entries, registryError } = await searchMcpLibrary(context.prisma, ctx.actorContext, query)
  const libraryLines = entries.slice(0, 10).map(formatLibraryEntry)

  const sections = [
    formatSection(`Organisation catalog (${catalogLines.length})`, catalogLines),
    formatSection(`Public library (${libraryLines.length})`, libraryLines),
    registryError ? `Note: public registry search unavailable (${registryError}).` : '',
  ].filter((section) => section.length > 0)

  return {
    inputSummary: `query="${query}"`,
    outputPreview:
      sections.join('\n\n')
      || `No connectors found for "${query}". If the user has a URL, try connector_discover.`,
    toolName: 'connector_library_search',
  }
}

// ─── connector_discover ─────────────────────────────────────────────────────

export const runConnectorDiscoverTool = async (
  _context: BuiltinToolRuntimeContext,
  input: { url: string },
): Promise<ToolExecutionResult> => {
  const result = await discoverMcpEndpoint(input.url)
  const attemptLines = result.attempts.map(
    (attempt) =>
      `- ${attempt.url} (${attempt.transport}): ${attempt.outcome}`
      + (attempt.detail ? ` — ${truncate(attempt.detail, 120)}` : ''),
  )

  let summary: string
  if (result.proposal && result.proposal.authMethod === 'none') {
    summary =
      `Found a working MCP endpoint at ${result.proposal.url} `
      + `(transport=${result.proposal.transport}, no credential needed, `
      + `${result.proposal.toolNames.length} tool(s): `
      + `${result.proposal.toolNames.slice(0, 15).join(', ') || 'none listed'}). `
      + 'Install it with connector_install '
      + `(url=${result.proposal.url}, transport=${result.proposal.transport}, authMethod=none).`
  } else if (result.proposal) {
    summary =
      `Found an MCP endpoint at ${result.proposal.url} `
      + `(transport=${result.proposal.transport}) that requires credentials. `
      + `${result.proposal.note ?? ''} `
      + 'Install it with connector_install '
      + `(url=${result.proposal.url}, transport=${result.proposal.transport}, authMethod=bearer), `
      + CONNECTOR_CREDENTIAL_CAPTURE_INSTRUCTION
  } else {
    summary =
      'No MCP endpoint found at that address. It may not host an MCP server, '
      + 'or it may live on a different path — try connector_library_search '
      + 'with the service name instead.'
  }

  return {
    inputSummary: `url="${input.url}"`,
    outputPreview: [summary, '', formatSection('Attempts', attemptLines)].join('\n').trim(),
    toolName: 'connector_discover',
  }
}

// ─── connector_test ─────────────────────────────────────────────────────────

const loadManageableInstance = async (
  context: BuiltinToolRuntimeContext,
  ctx: ConnectorToolContext,
  instanceId: string,
): Promise<{ instance: McpInstanceRow } | { error: string }> => {
  const instance = await context.prisma.mcpServerInstance.findFirst({
    where: { id: instanceId, organizationId: ctx.organizationId },
  })
  if (!instance) return { error: 'Connector instance not found.' }
  if (
    !canManageInstanceScope(ctx.access, ctx.userId, instance.scopeType, instance.scopeId)
  ) {
    return {
      error:
        'You can only manage your own connectors; this one is managed by the '
        + 'organisation owners/admins.',
    }
  }
  return { instance }
}

export const runConnectorTestTool = async (
  context: BuiltinToolRuntimeContext,
  input: { instanceId: string },
): Promise<ToolExecutionResult> => {
  const ctx = await buildConnectorContext(context)
  const loaded = await loadManageableInstance(context, ctx, input.instanceId)
  if ('error' in loaded) {
    return {
      inputSummary: `instanceId=${input.instanceId}`,
      outputPreview: loaded.error,
      toolName: 'connector_test',
    }
  }
  if (
    await isManagedIntegrationInstance(
      context.prisma,
      ctx.organizationId,
      loaded.instance.id,
    )
  ) {
    return {
      inputSummary: `instanceId=${input.instanceId}`,
      outputPreview:
        'This first-party connector is provisioned and monitored by its product. '
        + 'Its connection requires signed per-user identity, so verify it through '
        + 'the product surface instead of probing it here.',
      toolName: 'connector_test',
    }
  }
  const summary = await runTestAndDescribe(context, ctx.organizationId, input.instanceId,
    ctx.userId, ctx.access.selectedTeamId ?? '', ctx.actorContext)
  return {
    inputSummary: `instanceId=${input.instanceId}`,
    outputPreview: summary,
    toolName: 'connector_test',
  }
}

// ─── connector_uninstall ────────────────────────────────────────────────────

export const runConnectorUninstallTool = async (
  context: BuiltinToolRuntimeContext,
  input: { instanceId: string },
): Promise<ToolExecutionResult> => {
  const ctx = await buildConnectorContext(context)
  const loaded = await loadManageableInstance(context, ctx, input.instanceId)
  if ('error' in loaded) {
    return {
      inputSummary: `instanceId=${input.instanceId}`,
      outputPreview: loaded.error,
      toolName: 'connector_uninstall',
    }
  }
  if (
    await isManagedIntegrationInstance(
      context.prisma,
      ctx.organizationId,
      loaded.instance.id,
    )
  ) {
    return {
      inputSummary: `instanceId=${input.instanceId}`,
      outputPreview:
        'This first-party connector lifecycle is managed by its product. '
        + 'Use its product controls to deactivate it.',
      toolName: 'connector_uninstall',
    }
  }
  // Registered tools cascade via the registry's mcpInstanceId FK (SetNull) —
  // sweep them explicitly so stale entries don't linger as orphans.
  await context.prisma.$transaction([
    context.prisma.toolRegistryEntry.deleteMany({
      where: { mcpInstanceId: loaded.instance.id },
    }),
    context.prisma.mcpServerInstance.delete({ where: { id: loaded.instance.id } }),
  ])
  return {
    inputSummary: `instanceId=${input.instanceId}`,
    outputPreview: 'Connector uninstalled and its registered tools removed.',
    toolName: 'connector_uninstall',
  }
}
