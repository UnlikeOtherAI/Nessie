import type { Prisma, PrismaClient } from '@prisma/client'
import type {
  ToolGrantSource,
  ToolGrantState,
  ToolRegistryEntryStatus,
  ToolRegistrySource,
  ToolRegistryTransport,
} from '@nessie/schemas'
import { agentWorkingInTeamWhere, buildAgentVisibilityWhere } from '@nessie/db'
import { PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS } from '@nessie/runtime'
import { suspendStandingPoliciesForAgentChangeInTransaction } from '@nessie/executor-manage'

import {
  fromPrismaToolGrantSource,
  fromPrismaToolRegistrySource,
  toPrismaToolGrantSource,
  toPrismaToolRegistrySource,
} from '@nessie/mcp-manage'
import {
  registryEntryPolicyKey,
  registryEntryRequiresExplicitPolicy,
} from './agent-tool-policy.js'

/**
 * Tool grant service.
 *
 * Spec: `docs/tool-registry-spec.md` §3.1/§11.1 + plan §6/D9.
 *
 * A `ToolGrant` row authorizes a tool for a principal: exactly one of
 * `roleId` or `agentId` is set (enforced at write time here and via partial
 * unique indexes in Postgres). Granting a tool does NOT auto-approve a
 * `pending_review` registry row — that's a separate explicit transition so
 * admins always sign off before agents can call.
 */

export const TOOL_GRANT_ERROR_CODES = {
  TOOL_NOT_FOUND: 'TOOL_REGISTRY_ENTRY_NOT_FOUND',
  GRANT_NOT_FOUND: 'TOOL_GRANT_NOT_FOUND',
  PRINCIPAL_REQUIRED: 'TOOL_GRANT_PRINCIPAL_REQUIRED',
  PRINCIPAL_AMBIGUOUS: 'TOOL_GRANT_PRINCIPAL_AMBIGUOUS',
  AGENT_NOT_FOUND: 'TOOL_GRANT_AGENT_NOT_FOUND',
} as const

export class ToolGrantError extends Error {
  override readonly name = 'ToolGrantError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

export type ToolGrantRow = {
  id: string
  toolId: string
  state: ToolGrantState
  config: unknown
  source: ToolGrantSource
  roleId: string | null
  agentId: string | null
  createdAt: Date
  updatedAt: Date
}

export type ToolRegistryRow = {
  id: string
  organizationId: string | null
  scopeKey: string
  toolId: string
  label: string
  description: string
  source: ToolRegistrySource
  transport: ToolRegistryTransport
  transportConfig: unknown
  bundleId: string | null
  mcpInstanceId: string | null
  inputSchema: unknown
  outputSchema: unknown
  tags: string[]
  status: ToolRegistryEntryStatus
  version: string
  createdBy: string
  enabled: boolean
  builtin: boolean
  managedProductSlug: string | null
  policyKey: string
  requiresExplicitGrant: boolean
  /**
   * A builtin the Personal Assistant holds whatever its policy says
   * (`PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS`), so an explicit tool's per-agent
   * list shows its row on and not switchable.
   */
  heldByPersonalAssistant: boolean
  createdAt: Date
  updatedAt: Date
}

export type ToolListFilters = {
  status?: ToolRegistryEntryStatus
  source?: ToolRegistrySource
  scopeKey?: string
  visibilityWhere?: Prisma.ToolRegistryEntryWhereInput
}

type PrismaToolRegistryRow = Prisma.ToolRegistryEntryGetPayload<{
  include: {
    mcpInstance: {
      select: {
        catalogEntry: {
          select: {
            integratedProducts: { select: { slug: true } }
            name: true
            organizationId: true
            visibility: true
          }
        }
      }
    }
  }
}>

const resolveManagedProductSlug = (
  row: NonNullable<PrismaToolRegistryRow>,
): string | null => {
  const catalog = row.mcpInstance?.catalogEntry
  if (
    !catalog
    || catalog.organizationId !== null
    || catalog.visibility !== 'public'
  ) {
    return null
  }
  return catalog.integratedProducts.some(
    (product) => product.slug === catalog.name,
  )
    ? catalog.name
    : null
}

const toToolRegistryRow = (row: NonNullable<PrismaToolRegistryRow>): ToolRegistryRow => ({
  id: row.id,
  organizationId: row.organizationId,
  scopeKey: row.scopeKey,
  toolId: row.toolId,
  label: row.label,
  description: row.description,
  source: fromPrismaToolRegistrySource(row.source),
  transport: row.transport as ToolRegistryTransport,
  transportConfig: row.transportConfig,
  bundleId: row.bundleId,
  mcpInstanceId: row.mcpInstanceId,
  inputSchema: row.inputSchema,
  outputSchema: row.outputSchema,
  tags: row.tags,
  status: row.status as ToolRegistryEntryStatus,
  version: row.version,
  createdBy: row.createdBy,
  enabled: row.enabled,
  builtin: row.builtin,
  managedProductSlug: resolveManagedProductSlug(row),
  policyKey: registryEntryPolicyKey(row),
  requiresExplicitGrant: registryEntryRequiresExplicitPolicy(row),
  heldByPersonalAssistant: row.builtin && PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.has(row.toolId),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
})

export const listToolRegistry = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: ToolListFilters = {},
): Promise<ToolRegistryRow[]> => {
  const rows = await prisma.toolRegistryEntry.findMany({
    include: {
      mcpInstance: {
        select: {
          catalogEntry: {
            select: {
              integratedProducts: { select: { slug: true } },
              name: true,
              organizationId: true,
              visibility: true,
            },
          },
        },
      },
    },
    where: {
      OR: [{ organizationId: null }, { organizationId }],
      ...(filters.visibilityWhere ? { AND: [filters.visibilityWhere] } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.source ? { source: toPrismaToolRegistrySource(filters.source) as never } : {}),
      ...(filters.scopeKey ? { scopeKey: filters.scopeKey } : {}),
    },
    orderBy: [{ status: 'asc' }, { label: 'asc' }],
  })
  return rows.map(toToolRegistryRow)
}

export type CreateGrantInput = (
  /** A human request names its person and the team they stand in; bootstrap grants have no viewer. */
  | { actorUserId: string; actorTeamId: string }
  | { actorUserId?: undefined; actorTeamId?: undefined }
) & {
  toolRegistryEntryId: string
  organizationId: string
  state?: ToolGrantState
  config?: Record<string, unknown>
  roleId?: string | null
  agentId?: string | null
  visibilityWhere?: Prisma.ToolRegistryEntryWhereInput
}

export const createGrant = async (
  prisma: PrismaClient,
  input: CreateGrantInput,
): Promise<ToolGrantRow> => {
  const hasRole = !!input.roleId
  const hasAgent = !!input.agentId
  if (!hasRole && !hasAgent) {
    throw new ToolGrantError(
      TOOL_GRANT_ERROR_CODES.PRINCIPAL_REQUIRED,
      'Grant requires exactly one of roleId or agentId',
    )
  }
  if (hasRole && hasAgent) {
    throw new ToolGrantError(
      TOOL_GRANT_ERROR_CODES.PRINCIPAL_AMBIGUOUS,
      'Grant requires exactly one of roleId or agentId, not both',
    )
  }

  const state = input.state ?? 'allowed'
  const agentId = input.agentId

  // Serialize grant writes against concurrent connection audience changes by
  // locking the backing MCP instance row (matching `setAppConnectionAudience`)
  // and re-checking registry + agent visibility inside one transaction.
  const created = await prisma.$transaction(async (tx) => {
    const toolWhere: Prisma.ToolRegistryEntryWhereInput = {
      id: input.toolRegistryEntryId,
      OR: hasRole
        ? [{ organizationId: input.organizationId }]
        : [{ organizationId: null }, { organizationId: input.organizationId }],
      ...(input.visibilityWhere ? { AND: [input.visibilityWhere] } : {}),
    }
    let tool = await tx.toolRegistryEntry.findFirst({
      where: toolWhere,
      select: { id: true, mcpInstanceId: true, organizationId: true },
    })
    if (!tool || (hasRole && tool.organizationId !== input.organizationId)) {
      throw new ToolGrantError(
        TOOL_GRANT_ERROR_CODES.TOOL_NOT_FOUND,
        `Tool registry entry ${input.toolRegistryEntryId} not found`,
      )
    }
    if (tool.mcpInstanceId) {
      await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${tool.mcpInstanceId}::uuid FOR UPDATE`
      tool = await tx.toolRegistryEntry.findFirst({
        where: toolWhere,
        select: { id: true, mcpInstanceId: true, organizationId: true },
      })
      if (!tool || (hasRole && tool.organizationId !== input.organizationId)) {
        throw new ToolGrantError(
          TOOL_GRANT_ERROR_CODES.TOOL_NOT_FOUND,
          `Tool registry entry ${input.toolRegistryEntryId} not found`,
        )
      }
    }

    if (agentId) {
      const agent = await tx.agent.findFirst({
        where: {
          id: agentId,
          deletedAt: null,
          organizationId: input.organizationId,
          ...(input.actorUserId !== undefined
            ? {
                AND: [
                  agentWorkingInTeamWhere(input.actorTeamId, input.actorUserId),
                  buildAgentVisibilityWhere({
                    organizationId: input.organizationId,
                    userId: input.actorUserId,
                  }),
                ],
              }
            : {}),
        },
        select: { id: true },
      })
      if (!agent) {
        throw new ToolGrantError(
          TOOL_GRANT_ERROR_CODES.AGENT_NOT_FOUND,
          'Agent not found',
        )
      }
    }

    // Idempotent: a grant for the same (tool, principal, state) already conveys
    // the permission, so a double-submit returns the existing row instead of
    // stacking a duplicate the UI can't see and a single revoke wouldn't clear.
    const existing = await tx.toolGrant.findFirst({
      where: {
        toolId: input.toolRegistryEntryId,
        state,
        roleId: input.roleId ?? null,
        agentId: agentId ?? null,
      },
    })
    if (existing) {
      return existing
    }

    const grant = await tx.toolGrant.create({
      data: {
        toolId: input.toolRegistryEntryId,
        state,
        config: (input.config ?? {}) as object,
        source: toPrismaToolGrantSource(hasAgent ? 'agent-override' : 'role') as never,
        roleId: input.roleId ?? null,
        agentId: agentId ?? null,
      },
    })
    // An agent's connectors are part of what a standing policy's author agreed
    // to: a grant of one suspends the agent's live policies in its transaction.
    if (agentId) {
      await suspendStandingPoliciesForAgentChangeInTransaction(tx, {
        actor: { userId: input.actorUserId ?? null }, agentId,
      })
    }
    return grant
  })
  return toToolGrantRow(created)
}

export const deleteGrant = async (
  prisma: PrismaClient,
  organizationId: string,
  toolRegistryEntryId: string,
  grantId: string,
  /** A human request names its person and the team they stand in; maintenance names neither. */
  actor?: { userId: string; teamId: string; visibilityWhere?: Prisma.ToolRegistryEntryWhereInput },
): Promise<boolean> => {
  const actorUserId = actor?.userId
  return prisma.$transaction(async (tx) => {
    const toolWhere: Prisma.ToolRegistryEntryWhereInput = {
      id: toolRegistryEntryId,
      OR: [{ organizationId: null }, { organizationId }],
      ...(actor?.visibilityWhere ? { AND: [actor.visibilityWhere] } : {}),
    }
    // Re-scope the registry lookup so org B cannot delete grants belonging to
    // org A's tool even if it knows the grant id. Same OR rule as createGrant.
    let tool = await tx.toolRegistryEntry.findFirst({
      where: toolWhere,
      select: { id: true, mcpInstanceId: true, organizationId: true },
    })
    if (!tool) return false

    if (tool.mcpInstanceId) {
      await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${tool.mcpInstanceId}::uuid FOR UPDATE`
      tool = await tx.toolRegistryEntry.findFirst({
        where: toolWhere,
        select: { id: true, mcpInstanceId: true, organizationId: true },
      })
      if (!tool) return false
    }

    const existing = await tx.toolGrant.findFirst({
      where: {
        id: grantId,
        toolId: toolRegistryEntryId,
        OR: [
          ...(tool.organizationId === organizationId ? [{ agentId: null, tool: { organizationId } }] : []),
          {
            agent: {
              organizationId,
              ...(actor
                ? {
                    AND: [
                      agentWorkingInTeamWhere(actor.teamId, actor.userId),
                      buildAgentVisibilityWhere({ organizationId, userId: actor.userId }),
                    ],
                  }
                : {}),
            },
          },
        ],
      },
      select: { agentId: true, id: true },
    })
    if (!existing) return false
    await tx.toolGrant.delete({ where: { id: grantId } })
    if (existing.agentId) {
      await suspendStandingPoliciesForAgentChangeInTransaction(tx, {
        actor: { userId: actorUserId ?? null }, agentId: existing.agentId,
      })
    }
    return true
  })
}

type PrismaToolGrantRow = Awaited<
  ReturnType<PrismaClient['toolGrant']['findFirst']>
>

const toToolGrantRow = (row: NonNullable<PrismaToolGrantRow>): ToolGrantRow => ({
  id: row.id,
  toolId: row.toolId,
  state: row.state as ToolGrantState,
  config: row.config,
  source: fromPrismaToolGrantSource(row.source),
  roleId: row.roleId,
  agentId: row.agentId,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
})

/**
 * Find every effective grant for the given principal chain on a tool. Used by
 * the dispatcher to short-circuit unauthorized calls before resolving secrets.
 */
export const findGrantsForPrincipals = async (
  prisma: PrismaClient,
  toolRegistryEntryId: string,
  principals: { roleIds?: string[]; agentIds?: string[] },
): Promise<ToolGrantRow[]> => {
  const roleIds = principals.roleIds ?? []
  const agentIds = principals.agentIds ?? []
  if (roleIds.length === 0 && agentIds.length === 0) {
    return []
  }
  const rows = await prisma.toolGrant.findMany({
    where: {
      toolId: toolRegistryEntryId,
      OR: [
        ...(roleIds.length > 0 ? [{ roleId: { in: roleIds } }] : []),
        ...(agentIds.length > 0 ? [{ agentId: { in: agentIds } }] : []),
      ],
    },
  })
  return rows.map(toToolGrantRow)
}

export const hasAllowedGrantForPrincipals = async (
  prisma: PrismaClient,
  toolRegistryEntryId: string,
  principals: { roleIds?: string[]; agentIds?: string[] },
): Promise<boolean> => {
  const grants = await findGrantsForPrincipals(prisma, toolRegistryEntryId, principals)
  return grants.some((grant) => grant.state === 'allowed')
}
