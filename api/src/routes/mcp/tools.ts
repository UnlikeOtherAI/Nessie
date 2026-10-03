import type { PrismaClient } from '@prisma/client'
import {
  AgentToolPolicyTargetSchema,
  SetAgentToolPolicyEntriesRequestSchema,
  SetAgentToolPolicyEntryRequestSchema,
  SetToolRegistryStatusRequestSchema,
  SetToolRegistryStatusResponseSchema,
  ToolGrantStateSchema,
  ToolRegistryEntryStatusSchema,
  ToolRegistrySourceSchema,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import {
  createGrant,
  deleteGrant,
  listToolRegistry,
  TOOL_GRANT_ERROR_CODES,
  type ToolGrantRow,
  type ToolRegistryRow,
} from '../../services/tool-grants.js'
import {
  fromPrismaToolGrantSource,
  setAgentToolPoliciesForRegistryEntries,
  setToolRegistryEntriesStatus,
} from '@nessie/mcp-manage'
import { ensureExecutorLogicalTools } from '@nessie/executor-manage'
import { agentRealtimeScopes, agentWorkingInTeamWhere, buildAgentVisibilityWhere, selectedTeamIdOf } from '@nessie/db'
import { ensureBuiltinToolsRegistered } from '../../services/tools.js'
import {
  listAgentToolPolicyTargets,
} from '../../services/agent-tool-policy.js'
import { setAgentToolPolicyForRegistryEntry } from '../../services/agent-tool-policy-registry.js'
import { emitAuditEvent } from '../../services/audit.js'

import { JsonRecordSchema, sendMcpError, type McpSubRegistrarContext } from './shared.js'

/**
 * Tool-registry + grants sub-registrar (plan §6, `docs/tool-registry-spec.md` §3.1).
 *
 * The tool listing and grant CRUD are intentionally co-located:
 * `attachGrantsToRegistryEntries` joins the two on every list response so the
 * admin matrix has grant ids on first paint (task #25).
 */

// `toolRegistryEntryId` is intentionally NOT in the body — it comes from the
// route param (`POST /api/mcp/tools/:toolRegistryEntryId/grants`). Including
// it in the body schema as well caused the admin facade to 400 (E2E BUG-1)
// because it strips the id into the URL and never sends it in the JSON body.
//
// Exported for regression coverage (task #21): principal IDs (`roleId` /
// `agentId`) MUST be validated as UUIDs at the route boundary so malformed
// strings cannot reach Prisma — Prisma's own UUID coercion only fails at
// query time, after the row is already partially constructed.
export const CreateGrantBodySchema = z
  .object({
    state: ToolGrantStateSchema.optional(),
    config: JsonRecordSchema.optional(),
    roleId: z.string().uuid().nullable().optional(),
    agentId: z.string().uuid().nullable().optional(),
  })
  .refine(
    (value) => Boolean(value.roleId) !== Boolean(value.agentId),
    {
      message: 'Provide exactly one of roleId or agentId',
      path: ['roleId'],
    },
  )

const ToolPolicyParamsSchema = z.object({
  agentId: z.string().uuid(),
  toolRegistryEntryId: z.string().uuid(),
})

const AgentParamsSchema = z.object({ agentId: z.string().uuid() })

/**
 * Tool registry entry with its associated grants attached. The admin
 * `AgentGrantMatrix` (task #25) needs grant IDs alongside the tool list on
 * initial render so cross-session unchecks can DELETE without first POSTing
 * to capture the id.
 *
 * The grant read carries its own tenant clause. `ToolGrant` has no
 * `organizationId` column, and the tool row's tenancy is not a substitute for
 * one: `listToolRegistry` deliberately returns `organizationId: null` globals
 * as well as the caller's rows, and every tenant's grants hang off those same
 * global tools. Tenancy runs through the grant's principal instead — an agent
 * grant through `agent.organizationId`, a role grant through the granted
 * tool, since `roleId` is a free-form RBAC identifier with no row of its own
 * to carry an organisation.
 */
export type ToolRegistryEntryWithGrants = ToolRegistryRow & {
  grants: ToolGrantRow[]
}

export const attachGrantsToRegistryEntries = async (
  prisma: PrismaClient,
  organizationId: string,
  actorUserId: string,
  /** The selected team: a grant to another team's agent is not listed. */
  teamId: string,
  entries: ToolRegistryRow[],
): Promise<ToolRegistryEntryWithGrants[]> => {
  if (entries.length === 0) return []
  const toolIds = entries.map((entry) => entry.id)
  const grants = await prisma.toolGrant.findMany({
    where: {
      toolId: { in: toolIds },
      OR: [
        {
          agent: {
            organizationId,
            AND: [
              agentWorkingInTeamWhere(teamId),
              buildAgentVisibilityWhere({ organizationId, userId: actorUserId }),
            ],
          },
        },
        { agentId: null, tool: { organizationId } },
      ],
    },
    orderBy: { createdAt: 'asc' },
  })
  const grantsByToolId = new Map<string, ToolGrantRow[]>()
  for (const grant of grants) {
    const mapped: ToolGrantRow = {
      id: grant.id,
      toolId: grant.toolId,
      state: grant.state as ToolGrantRow['state'],
      config: grant.config,
      source: fromPrismaToolGrantSource(grant.source),
      roleId: grant.roleId,
      agentId: grant.agentId,
      createdAt: grant.createdAt,
      updatedAt: grant.updatedAt,
    }
    const bucket = grantsByToolId.get(grant.toolId)
    if (bucket) {
      bucket.push(mapped)
    } else {
      grantsByToolId.set(grant.toolId, [mapped])
    }
  }
  return entries.map((entry) => ({
    ...entry,
    grants: grantsByToolId.get(entry.id) ?? [],
  }))
}

const isExecutorManagedTool = async (
  prisma: PrismaClient,
  organizationId: string,
  toolRegistryEntryId: string,
): Promise<boolean> => Boolean(await prisma.toolRegistryEntry.findFirst({
  where: {
    id: toolRegistryEntryId,
    OR: [{ organizationId }],
    source: 'executor',
  },
  select: { id: true },
}))

const rejectExecutorManagedTool = (
  reply: FastifyReply,
): void => {
  sendApiError(
    reply,
    409,
    'EXECUTOR_LOGICAL_TOOL_MANAGED',
    'Executor logical tools are managed from the Executors access controls.',
  )
}

export const registerMcpToolsRoutes = (
  app: FastifyInstance,
  ctx: McpSubRegistrarContext,
): void => {
  const { prisma, realtimeHub, requireActorContext, requireOrgAdmin } = ctx

  app.get('/api/mcp/tools', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const query = request.query as {
      status?: string
      source?: string
      scopeKey?: string
    }
    const statusParsed = query.status
      ? ToolRegistryEntryStatusSchema.safeParse(query.status)
      : null
    if (statusParsed && !statusParsed.success) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid status filter', 'status')
      return reply
    }
    const sourceParsed = query.source
      ? ToolRegistrySourceSchema.safeParse(query.source)
      : null
    if (sourceParsed && !sourceParsed.success) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid source filter', 'source')
      return reply
    }

    // Builtin tools are upserted into the registry on demand; ensure they exist
    // so the canonical /admin/advanced/tools surface always lists them (the legacy
    // /api/tools path is no longer guaranteed to run first).
    await Promise.all([
      ensureBuiltinToolsRegistered(prisma, actorContext.tenant.organizationId),
      ensureExecutorLogicalTools(prisma, actorContext.tenant.organizationId),
    ])

    const tools = await listToolRegistry(prisma, actorContext.tenant.organizationId, {
      status: statusParsed?.success ? statusParsed.data : undefined,
      source: sourceParsed?.success ? sourceParsed.data : undefined,
      scopeKey: query.scopeKey,
    })
    const withGrants = await attachGrantsToRegistryEntries(
      prisma,
      actorContext.tenant.organizationId,
      actorContext.actor.actorId,
      selectedTeamIdOf(actorContext.tenant),
      tools,
    )
    return createApiResponse(withGrants)
  })

  /**
   * Owner review verdict on discovered MCP tools.
   *
   * Registered before the `:toolRegistryEntryId` routes below because
   * `status` would otherwise be a candidate id segment. Bulk by design: one
   * connector routinely projects dozens of tools, so approving them one HTTP
   * call at a time is not a usable surface. Ids are explicit — the body can
   * never say "approve everything matching my filter", because the reviewer
   * must have had each destructive tool on screen to approve it.
   */
  app.post('/api/mcp/tools/status', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(SetToolRegistryStatusRequestSchema, request.body, reply)
    if (!body) return reply

    if ((await prisma.toolRegistryEntry.count({
      where: {
        id: { in: body.toolRegistryEntryIds },
        organizationId: actorContext.tenant.organizationId,
        source: 'executor',
      },
    })) > 0) {
      rejectExecutorManagedTool(reply)
      return reply
    }

    try {
      const result = await setToolRegistryEntriesStatus(prisma, {
        organizationId: actorContext.tenant.organizationId,
        status: body.status,
        toolRegistryEntryIds: body.toolRegistryEntryIds,
      })
      return createApiResponse(SetToolRegistryStatusResponseSchema.parse(result))
    } catch (error) {
      if (sendMcpError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/mcp/tools/policy-targets', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const targets = await listAgentToolPolicyTargets(
      prisma,
      actorContext.tenant.organizationId,
      actorContext.actor.actorId,
      selectedTeamIdOf(actorContext.tenant),
    )
    return createApiResponse(AgentToolPolicyTargetSchema.array().parse(targets))
  })

  /**
   * Several explicit-grant rows for one agent, all or nothing: a DeepCRM group
   * switch (grants-and-picker.md → "PATCH …/policy-targets/:agentId"). Each
   * entry is decided by the single-row writer, so a DeepWater row keeps its
   * guards; a refused entry is named in `details.toolRegistryEntryId` and
   * nothing is written. Organisation-management, as the single-row route.
   */
  app.patch('/api/mcp/tools/policy-targets/:agentId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(SetAgentToolPolicyEntriesRequestSchema, request.body, reply)
    if (!body) return reply
    const params = parseInput(AgentParamsSchema, request.params, reply, 'params')
    if (!params) return reply

    const ids = body.entries.map((entry) => entry.toolRegistryEntryId)
    const executorRow = await prisma.toolRegistryEntry.findFirst({
      where: { id: { in: ids }, organizationId: actorContext.tenant.organizationId, source: 'executor' },
      select: { id: true },
    })
    if (executorRow) {
      sendApiError(
        reply,
        409,
        'EXECUTOR_LOGICAL_TOOL_MANAGED',
        'Executor logical tools are managed from the Executors access controls.',
        undefined,
        { toolRegistryEntryId: executorRow.id },
      )
      return reply
    }

    try {
      const target = await setAgentToolPoliciesForRegistryEntries(prisma, {
        agentId: params.agentId,
        actorUserId: actorContext.actor.actorId,
        actorTeamId: selectedTeamIdOf(actorContext.tenant),
        organizationId: actorContext.tenant.organizationId,
        entries: body.entries,
      })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'agent.tool_policy.batch_set',
        resourceType: 'agent',
        resourceId: target.id,
        outcome: 'success',
        metadata: { entries: body.entries },
      })
      await realtimeHub?.publishWs(
        [
          ...await agentRealtimeScopes(prisma, {
            agentId: target.id, organizationId: actorContext.tenant.organizationId,
          }),
        ],
        { data: { agentId: target.id }, event: 'agent.updated' },
      )
      return createApiResponse(AgentToolPolicyTargetSchema.parse(target))
    } catch (error) {
      if (sendMcpError(reply, error)) return reply
      throw error
    }
  })

  app.patch(
    '/api/mcp/tools/:toolRegistryEntryId/policy-targets/:agentId',
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      if (!requireOrgAdmin(actorContext, reply)) return reply

      const body = parseInput(
        SetAgentToolPolicyEntryRequestSchema,
        request.body,
        reply,
      )
      if (!body) return reply
      const params = parseInput(
        ToolPolicyParamsSchema,
        request.params,
        reply,
        'params',
      )
      if (!params) return reply

      if (await isExecutorManagedTool(
        prisma,
        actorContext.tenant.organizationId,
        params.toolRegistryEntryId,
      )) {
        rejectExecutorManagedTool(reply)
        return reply
      }

      try {
        const target = await setAgentToolPolicyForRegistryEntry(prisma, {
          agentId: params.agentId,
          actorUserId: actorContext.actor.actorId,
          actorTeamId: selectedTeamIdOf(actorContext.tenant),
          enabled: body.enabled,
          organizationId: actorContext.tenant.organizationId,
          toolRegistryEntryId: params.toolRegistryEntryId,
        })
        await realtimeHub?.publishWs(
          [
            ...await agentRealtimeScopes(prisma, {
              agentId: target.id, organizationId: actorContext.tenant.organizationId,
            }),
          ],
          { data: { agentId: target.id }, event: 'agent.updated' },
        )
        return createApiResponse(AgentToolPolicyTargetSchema.parse(target))
      } catch (error) {
        if (sendMcpError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post('/api/mcp/tools/:toolRegistryEntryId/grants', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const { toolRegistryEntryId } = request.params as { toolRegistryEntryId: string }
    const body = parseInput(CreateGrantBodySchema, request.body, reply)
    if (!body) return reply
    if (await isExecutorManagedTool(prisma, actorContext.tenant.organizationId, toolRegistryEntryId)) {
      rejectExecutorManagedTool(reply)
      return reply
    }

    try {
      const grant = await createGrant(prisma, {
        actorUserId: actorContext.actor.actorId,
        actorTeamId: selectedTeamIdOf(actorContext.tenant),
        toolRegistryEntryId,
        organizationId: actorContext.tenant.organizationId,
        state: body.state,
        config: body.config,
        roleId: body.roleId,
        agentId: body.agentId,
      })
      return reply.code(201).send(createApiResponse(grant))
    } catch (error) {
      if (sendMcpError(reply, error)) return reply
      throw error
    }
  })

  app.delete(
    '/api/mcp/tools/:toolRegistryEntryId/grants/:grantId',
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      if (!requireOrgAdmin(actorContext, reply)) return reply

      const { toolRegistryEntryId, grantId } = request.params as {
        toolRegistryEntryId: string
        grantId: string
      }
      if (await isExecutorManagedTool(prisma, actorContext.tenant.organizationId, toolRegistryEntryId)) {
        rejectExecutorManagedTool(reply)
        return reply
      }
      const deleted = await deleteGrant(
        prisma,
        actorContext.tenant.organizationId,
        toolRegistryEntryId,
        grantId,
        { teamId: selectedTeamIdOf(actorContext.tenant), userId: actorContext.actor.actorId },
      )
      if (!deleted) {
        sendApiError(
          reply,
          404,
          TOOL_GRANT_ERROR_CODES.GRANT_NOT_FOUND,
          'Grant not found',
        )
        return reply
      }
      return reply.code(204).send()
    },
  )
}
