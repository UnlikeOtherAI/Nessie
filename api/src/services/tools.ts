import { Prisma, type PrismaClient } from '@prisma/client'
import { parseOrganizationId } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { mcpRegistryVisibilityWhere } from '@nessie/mcp-manage'
import { PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS, SYSTEM_TOOL_DEFINITIONS } from '@nessie/runtime'
import { ensureExecutorLogicalTools } from '@nessie/executor-manage'
export { ensureBuiltinToolsRegistered } from '@nessie/team-admin'
import { ensureBuiltinToolsRegistered } from '@nessie/team-admin'

// Builtin ids whose exposure requires an explicit per-agent grant (default off).
// The admin tool catalog reads this to render them off-by-default and to write
// an explicit allow when the operator enables them — mirroring the worker.
const EXPLICIT_GRANT_TOOL_IDS = new Set(
  SYSTEM_TOOL_DEFINITIONS.filter((tool) => tool.requiresExplicitGrant).map((tool) => tool.id),
)

const PROJECT_DELEGATED_TOOL_IDS = new Set(
  SYSTEM_TOOL_DEFINITIONS.filter((tool) => tool.projectDelegatedOnly).map((tool) => tool.id),
)

const BUILTIN_TOOL_DEFINITIONS_BY_ID = new Map(
  SYSTEM_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]),
)

// The tool's own declared category, read from the definitions rather than
// stored on the registry row: it is a property of the tool's code, so a
// re-categorised tool must not need a migration to move. Resolved here, beside
// the explicit-grant set, for exactly the same reason.
const BUILTIN_TOOL_CATEGORIES = new Map(
  SYSTEM_TOOL_DEFINITIONS.map((tool) => [tool.id, tool.category]),
)
import type { ToolDescriptor, ToolRegistryEntry } from '../contracts/tools.js'
import {
  toInputJsonObject,
  toJsonRecord,
} from './contract-helpers.js'

export const TOOL_REGISTRY_ERROR_CODES = {
  BUILTIN_TOOL_ID_RESERVED: 'BUILTIN_TOOL_ID_RESERVED',
} as const

export class ToolRegistryError extends Error {
  override readonly name = 'ToolRegistryError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

const BUILTIN_TOOL_SCOPE_KEY = 'builtin'

const toToolRegistryScopeKey = (
  organizationId: string,
  builtin: boolean,
): string => (builtin ? BUILTIN_TOOL_SCOPE_KEY : organizationId)

const mapToolRegistryEntry = (entry: {
  builtin: boolean
  createdAt: Date
  description: string
  enabled: boolean
  handlerKind: string
  id: string
  label: string
  metadata: unknown
  organizationId: string | null
  safe: boolean
  toolId: string
  updatedAt: Date
}): ToolRegistryEntry => ({
  id: entry.id,
  organizationId: entry.organizationId ? parseOrganizationId(entry.organizationId) : undefined,
  toolId: entry.toolId,
  label: entry.label,
  description: entry.description,
  safe: entry.safe,
  builtin: entry.builtin,
  enabled: entry.enabled,
  handlerKind: entry.handlerKind,
  metadata: toJsonRecord(entry.metadata),
  createdAt: entry.createdAt.toISOString(),
  updatedAt: entry.updatedAt.toISOString(),
})

const toToolDescriptor = (entry: ToolRegistryEntry): ToolDescriptor => ({
  id: entry.toolId,
  label: entry.label,
  description: entry.description,
  safe: entry.safe,
  builtin: entry.builtin,
  enabled: entry.enabled,
  handlerKind: entry.handlerKind,
  requiresExplicitGrant: EXPLICIT_GRANT_TOOL_IDS.has(entry.toolId) || undefined,
  projectDelegatedOnly: PROJECT_DELEGATED_TOOL_IDS.has(entry.toolId) || undefined,
  personalAssistantOnly: BUILTIN_TOOL_DEFINITIONS_BY_ID.get(entry.toolId)?.personalAssistantOnly || undefined,
  heldByPersonalAssistant: (entry.builtin && PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.has(entry.toolId)) || undefined,
  category: BUILTIN_TOOL_CATEGORIES.get(entry.toolId),
})

export const listToolRegistryEntries = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<ToolRegistryEntry[]> => {
  const organizationId = actorContext.tenant.organizationId
  await Promise.all([
    ensureBuiltinToolsRegistered(prisma, organizationId),
    ensureExecutorLogicalTools(prisma, organizationId),
  ])

  const entries = await prisma.toolRegistryEntry.findMany({
    where: await mcpRegistryVisibilityWhere(prisma, actorContext),
    orderBy: [{ builtin: 'desc' }, { label: 'asc' }],
  })

  return entries.map(mapToolRegistryEntry)
}

export const listAvailableTools = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<ToolDescriptor[]> => {
  const entries = await listToolRegistryEntries(prisma, actorContext)
  return entries.filter((entry) => entry.enabled).map(toToolDescriptor)
}

export const registerToolRegistryEntry = async (
  prisma: PrismaClient,
  organizationId: string,
  input: {
    builtin?: boolean
    description: string
    enabled?: boolean
    handlerKind?: string
    label: string
    metadata?: Record<string, unknown>
    safe?: boolean
    toolId: string
  },
): Promise<ToolRegistryEntry> => {
  const builtin = input.builtin ?? false
  const scopeKey = toToolRegistryScopeKey(organizationId, builtin)

  if (!builtin) {
    const builtinEntry = await prisma.toolRegistryEntry.findUnique({
      where: {
        organizationId_scopeKey_toolId: {
          organizationId,
          scopeKey: BUILTIN_TOOL_SCOPE_KEY,
          toolId: input.toolId,
        },
      },
      select: { id: true },
    })
    if (builtinEntry) {
      throw new ToolRegistryError(
        TOOL_REGISTRY_ERROR_CODES.BUILTIN_TOOL_ID_RESERVED,
        'Built-in tool ids are reserved and cannot be overridden by organization-local entries',
      )
    }
  }

  const entry = await prisma.toolRegistryEntry.upsert({
    where: {
      organizationId_scopeKey_toolId: {
        organizationId,
        scopeKey,
        toolId: input.toolId,
      },
    },
    create: {
      organizationId,
      scopeKey,
      toolId: input.toolId,
      label: input.label,
      description: input.description,
      // Spec §3.1 mandates a non-empty `overview`. The public
      // `registerToolRegistryEntry` API doesn't take one yet (callers only
      // know `description`), so mirror the description — it's a short caller-
      // supplied string and always non-empty by the surrounding contract.
      overview: input.description,
      safe: input.safe ?? false,
      builtin,
      enabled: input.enabled ?? true,
      handlerKind: input.handlerKind ?? 'builtin',
      metadata: (toInputJsonObject(input.metadata) ?? {}) as Prisma.InputJsonValue,
    },
    update: {
      organizationId,
      label: input.label,
      description: input.description,
      safe: input.safe ?? false,
      builtin,
      enabled: input.enabled ?? true,
      handlerKind: input.handlerKind ?? 'builtin',
      metadata: (toInputJsonObject(input.metadata) ?? {}) as Prisma.InputJsonValue,
    },
  })

  return mapToolRegistryEntry(entry)
}
