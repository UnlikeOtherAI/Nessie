import { randomUUID } from 'node:crypto'
import { isSelectedTeam, OPERATION_RECEIPT_SCOPE, projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { getStoreApp, mcpRoleFromRoles, resolveMcpUserAccess, storeCatalogWhere } from '@nessie/mcp-manage'
import { isAdminRole, MandatoryScopeSchema, type AuthorizedActionContext, type PendingMandatoryAction } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const appParams = z.object({ id: z.string().uuid() })
const changeRule = z.object({
  scopeType: MandatoryScopeSchema,
  projectId: z.string().uuid().optional(),
  required: z.boolean(),
  sortOrder: z.number().int().min(0).max(10000).default(100),
}).strict()
const org = (actor: AuthorizedActionContext) => actor.tenant.organizationId

async function standing(prisma: PrismaClient, actor: AuthorizedActionContext, reply: FastifyReply) {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) {
    sendApiError(reply, 403, 'FORBIDDEN', 'Select a team to access its requirements.')
    return null
  }
  const access = await resolveMcpUserAccess(prisma, org(actor), actor.actor.actorId, teamId,
    mcpRoleFromRoles(actor.actor.roles), actor)
  if (!access.organizationAuthorized || !access.teamIds.includes(teamId)) {
    sendApiError(reply, 403, 'FORBIDDEN', 'Current team membership is required.')
    return null
  }
  return { teamId, access, manageOrganization: isAdminRole(access.role),
    manageTeam: access.managesSelectedTeam === true }
}

type StoredMandatoryAction = {
  id: string
  kind: string
  targetId: string
  catalogEntryId: string | null
  scopeType: string
  scopeId: string
  sortOrder: number
}

const parseMandatoryAction = (payload: unknown): StoredMandatoryAction | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const o = payload as Record<string, unknown>
  if (typeof o.kind !== 'string' || typeof o.targetId !== 'string'
    || typeof o.scopeType !== 'string' || typeof o.scopeId !== 'string') return null
  return {
    id: typeof o.id === 'string' ? o.id : '',
    kind: o.kind,
    targetId: o.targetId,
    catalogEntryId: typeof o.catalogEntryId === 'string' ? o.catalogEntryId : null,
    scopeType: o.scopeType,
    scopeId: o.scopeId,
    sortOrder: typeof o.sortOrder === 'number' ? o.sortOrder : 100,
  }
}

export function registerMandatoryActionsRoutes(app: FastifyInstance, { prisma, requireActorContext }: RouteDeps) {
  app.get('/api/mandatory-actions', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const who = await standing(prisma, actor, reply)
    if (!who) return reply
    // Only project members are assignees. Administrators may manage additional projects.
    const projects = await prisma.projectMember.findMany({
      where: { userId: actor.actor.actorId,
        project: { organizationId: org(actor), deletedAt: null, ...projectInTeamWhere(who.teamId) } },
      select: { projectId: true },
    })
    const projectIds = new Set(projects.map(p => p.projectId))
    const rawRows = await prisma.operationReceipt.findMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.MANDATORY_ACTION_REQUIREMENT,
        scopeId: org(actor),
      },
      select: { payload: true },
    })
    const matched = rawRows
      .map(row => parseMandatoryAction(row.payload))
      .filter((rule): rule is StoredMandatoryAction => Boolean(
        rule && rule.kind === 'connect_app' && (
          (rule.scopeType === 'organization' && rule.scopeId === org(actor))
          || (rule.scopeType === 'team' && rule.scopeId === who.teamId)
          || (rule.scopeType === 'project' && projectIds.has(rule.scopeId))
        ),
      ))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.targetId.localeCompare(b.targetId))
    if (!matched.length) return createApiResponse([])
    const catalogIds = [...new Set(matched.flatMap(r => r.catalogEntryId ? [r.catalogEntryId] : []))]
    const catalogEntries = catalogIds.length
      ? await prisma.mcpCatalogEntry.findMany({
          where: { id: { in: catalogIds }, ...storeCatalogWhere(actor) },
          select: { id: true, label: true, displayName: true },
        })
      : []
    const catalogById = new Map(catalogEntries.map(entry => [entry.id, entry]))
    const rules = matched
      .map(rule => ({ ...rule, catalogEntry: rule.catalogEntryId ? catalogById.get(rule.catalogEntryId) ?? null : null }))
      .filter((rule): rule is StoredMandatoryAction & { catalogEntry: { id: string; label: string; displayName: string | null } } =>
        Boolean(rule.catalogEntry))
    if (!rules.length) return createApiResponse([])
    const connections = await prisma.mcpServerInstance.findMany({
      where: { organizationId: org(actor), scopeType: 'user', scopeId: actor.actor.actorId,
        lifecycleState: 'active', catalogEntryId: { in: rules.map(r => r.targetId) } },
      select: { catalogEntryId: true }, distinct: ['catalogEntryId'],
    })
    const seen = new Set(connections.map(x => x.catalogEntryId))
    const pending: PendingMandatoryAction[] = []
    for (const rule of rules) {
      if (seen.has(rule.targetId)) continue
      seen.add(rule.targetId)
      pending.push({ kind: 'connect_app', targetId: rule.targetId, sortOrder: rule.sortOrder,
        title: rule.catalogEntry.displayName ?? rule.catalogEntry.label })
    }
    pending.sort((a, b) => a.sortOrder - b.sortOrder
      || a.title.localeCompare(b.title) || a.targetId.localeCompare(b.targetId))
    return createApiResponse(pending)
  })

  app.get('/api/apps/:id/mandatory-actions', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    const params = parseInput(appParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    const who = await standing(prisma, actor, reply)
    if (!who) return reply
    const { manageTeam, manageOrganization } = who
    if (!manageTeam && !manageOrganization) return createApiResponse({ manageTeam, manageOrganization, rules: [] })
    const catalog = await prisma.mcpCatalogEntry.findFirst({
      where: { id: params.id, ...storeCatalogWhere(actor) },
      select: { id: true },
    })
    if (!catalog) return createApiResponse({ manageTeam, manageOrganization, rules: [] })
    const rawRows = await prisma.operationReceipt.findMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.MANDATORY_ACTION_REQUIREMENT,
        scopeId: org(actor),
        status: params.id,
      },
      select: { payload: true },
    })
    const allowedProjects = new Set(who.access.projectIds)
    const rules = rawRows
      .map(row => parseMandatoryAction(row.payload))
      .filter((rule): rule is StoredMandatoryAction => Boolean(
        rule && rule.kind === 'connect_app' && rule.targetId === params.id && (
          (rule.scopeType === 'team' && rule.scopeId === who.teamId)
          || (manageOrganization && (
            (rule.scopeType === 'organization' && rule.scopeId === org(actor))
            || (rule.scopeType === 'project' && allowedProjects.has(rule.scopeId))
          ))
        ),
      ))
      .map(rule => ({ scopeType: rule.scopeType, scopeId: rule.scopeId, sortOrder: rule.sortOrder }))
    return createApiResponse({ manageTeam, manageOrganization, rules })
  })

  app.put('/api/apps/:id/mandatory-actions', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(appParams, request.params, reply, 'params')
    const body = parseInput(changeRule, request.body, reply, 'body')
    if (!params || !body) return reply
    const who = await standing(prisma, actor, reply)
    if (!who) return reply
    const allowed = body.scopeType === 'team' ? who.manageTeam : who.manageOrganization
    const scopeId = body.scopeType === 'team' ? who.teamId : body.scopeType === 'organization' ? org(actor) : body.projectId
    if (!allowed || !scopeId || (body.scopeType === 'project' && !who.access.projectIds.includes(scopeId))) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'You cannot set mandatory actions for this audience.')
    }
    const operationKey = `connect_app:${params.id}:${body.scopeType}:${scopeId}`
    if (body.required) {
      const target = await getStoreApp(prisma, actor, params.id)
      if (!target || target.managedByIntegration || target.nessieApp === 'builtin' || !target.availableForNewConnections) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'This app cannot be connected from the Apps picker.')
      }
      const payload = {
        id: randomUUID(),
        kind: 'connect_app',
        targetId: params.id,
        catalogEntryId: params.id,
        scopeType: body.scopeType,
        scopeId,
        sortOrder: body.sortOrder,
      }
      await prisma.operationReceipt.upsert({
        where: {
          scopeKind_scopeId_operationKey: {
            scopeKind: OPERATION_RECEIPT_SCOPE.MANDATORY_ACTION_REQUIREMENT,
            scopeId: org(actor),
            operationKey,
          },
        },
        create: {
          scopeKind: OPERATION_RECEIPT_SCOPE.MANDATORY_ACTION_REQUIREMENT,
          scopeId: org(actor),
          operationKey,
          organizationId: org(actor),
          status: params.id,
          payload,
        },
        update: { payload },
      })
    } else {
      await prisma.operationReceipt.deleteMany({
        where: {
          scopeKind: OPERATION_RECEIPT_SCOPE.MANDATORY_ACTION_REQUIREMENT,
          scopeId: org(actor),
          operationKey,
        },
      })
    }
    return createApiResponse({ required: body.required })
  })
}
