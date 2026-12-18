import { isSelectedTeam, projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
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

export function registerMandatoryActionsRoutes(app: FastifyInstance, { prisma, requireActorContext }: RouteDeps) {
  app.get('/api/v1/integrations/mandatory-actions', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const who = await standing(prisma, actor, reply)
    if (!who) return reply
    // Only project members are assignees. Administrators may manage additional projects.
    const projects = await prisma.projectMember.findMany({
      where: { userId: actor.actor.actorId,
        project: { organizationId: org(actor), deletedAt: null,
          ...projectInTeamWhere(who.teamId, teamViewerOf(actor)) } },
      select: { projectId: true },
    })
    const rules = await prisma.mandatoryActionRequirement.findMany({
      where: { organizationId: org(actor), kind: 'connect_app', OR: [
        { scopeType: 'organization', scopeId: org(actor) }, { scopeType: 'team', scopeId: who.teamId },
        { scopeType: 'project', scopeId: { in: projects.map(p => p.projectId) } },
      ], catalogEntry: { is: storeCatalogWhere(actor) } },
      select: { targetId: true, sortOrder: true, catalogEntry: { select: { label: true, displayName: true } } },
      orderBy: [{ sortOrder: 'asc' }, { targetId: 'asc' }],
    })
    if (!rules.length) return createApiResponse([])
    const connections = await prisma.mcpServerInstance.findMany({
      where: { organizationId: org(actor), scopeType: 'user', scopeId: actor.actor.actorId,
        lifecycleState: 'active', catalogEntryId: { in: rules.map(r => r.targetId) } },
      select: { catalogEntryId: true }, distinct: ['catalogEntryId'],
    })
    const seen = new Set(connections.map(x => x.catalogEntryId))
    const pending: PendingMandatoryAction[] = []
    for (const rule of rules) {
      if (!rule.catalogEntry || seen.has(rule.targetId)) continue
      seen.add(rule.targetId)
      pending.push({ kind: 'connect_app', targetId: rule.targetId, sortOrder: rule.sortOrder,
        title: rule.catalogEntry.displayName ?? rule.catalogEntry.label })
    }
    pending.sort((a, b) => a.sortOrder - b.sortOrder
      || a.title.localeCompare(b.title) || a.targetId.localeCompare(b.targetId))
    return createApiResponse(pending)
  })

  app.get('/api/v1/integrations/apps/:id/mandatory-actions', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    const params = parseInput(appParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    const who = await standing(prisma, actor, reply)
    if (!who) return reply
    const { manageTeam, manageOrganization } = who
    if (!manageTeam && !manageOrganization) return createApiResponse({ manageTeam, manageOrganization, rules: [] })
    const rules = await prisma.mandatoryActionRequirement.findMany({
      where: { organizationId: org(actor), kind: 'connect_app', targetId: params.id,
        catalogEntry: { is: storeCatalogWhere(actor) },
        OR: [{ scopeType: 'team', scopeId: who.teamId }, ...(manageOrganization ? [
          { scopeType: 'organization', scopeId: org(actor) }, { scopeType: 'project', scopeId: { in: who.access.projectIds } },
        ] : [])] },
      select: { scopeType: true, scopeId: true, sortOrder: true },
    })
    return createApiResponse({ manageTeam, manageOrganization, rules })
  })

  app.put('/api/v1/integrations/apps/:id/mandatory-actions', async (request, reply) => {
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
    const key = { organizationId: org(actor), kind: 'connect_app', targetId: params.id, scopeType: body.scopeType, scopeId }
    if (body.required) {
      const target = await getStoreApp(prisma, actor, params.id)
      if (!target || target.managedByIntegration || target.nessieApp === 'builtin' || !target.availableForNewConnections) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'This app cannot be connected from the Apps picker.')
      }
      await prisma.mandatoryActionRequirement.upsert({
        where: { organizationId_kind_targetId_scopeType_scopeId: key },
        create: { ...key, catalogEntryId: params.id, sortOrder: body.sortOrder },
        update: { sortOrder: body.sortOrder },
      })
    } else {
      await prisma.mandatoryActionRequirement.deleteMany({ where: key })
    }
    return createApiResponse({ required: body.required })
  })
}
