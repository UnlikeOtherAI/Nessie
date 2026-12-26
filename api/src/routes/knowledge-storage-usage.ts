import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { canReadSpace, isSpaceInViewerTeam } from '@nessie/knowledge'
import {
  actorHumanAssuranceResolver,
  checkStorageQuota,
  projectContentReadLevel,
  type FileService,
} from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import {
  listTeamMembers,
  projectInTeamWhere,
  resolveUoaRosterTeam,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion,
} from '@nessie/team-admin'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { isGuestActor } from '../lib/guest-api-access.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'

const StorageUsageQuerySchema = z.object({
  scopeType: z.enum(['organization', 'project', 'team', 'space', 'uploader']).default('organization'),
  scopeId: z.string().uuid().optional(),
})

const usageScopeId = (
  actorContext: AuthorizedActionContext,
  scopeType: string,
  scopeId: string | undefined,
): string | null => {
  if (scopeType === 'organization') return actorContext.tenant.organizationId
  return scopeId ?? null
}

const authorizeStorageScope = async (
  deps: KnowledgeRouteDeps,
  access: ReturnType<typeof createKnowledgeAccess>,
  actorContext: AuthorizedActionContext,
  scopeType: 'organization' | 'project' | 'team' | 'space' | 'uploader',
  scopeId: string,
  reply: FastifyReply,
): Promise<boolean> => {
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId
  const teamId = selectedTeamIdOf(actorContext.tenant)
  const guest = isGuestActor(actorContext)
  const admin = !guest && isAdminActor(actorContext)

  if (scopeType === 'organization') {
    if (!admin) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Organization administrator access required')
      return false
    }
    return true
  }
  if (scopeType === 'team') {
    if (guest) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Team storage usage is not available to guests')
      return false
    }
    if (!teamId || scopeId !== teamId) {
      sendApiError(reply, 404, 'TEAM_NOT_FOUND', 'Team not found')
      return false
    }
    return true
  }
  if (scopeType === 'project') {
    const project = await deps.prisma.project.findFirst({
      where: {
        id: scopeId,
        organizationId,
        deletedAt: null,
        AND: [projectInTeamWhere(teamId, userId)],
      },
      select: {
        id: true,
        isSecurityProject: true,
        visibility: true,
        members: { where: { userId }, select: { userId: true }, take: 1 },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return false
    }
    const isMember = project.members.length > 0
    if (guest && !isMember) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return false
    }
    const level = projectContentReadLevel({
      visibility: project.visibility,
      isMember,
      isOrganizationAdmin: project.isSecurityProject ? false : admin,
    })
    if (level !== 'full') {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return false
    }
    return true
  }
  if (scopeType === 'space') {
    const [space, viewer] = await Promise.all([
      access.provider.getSpace(organizationId, scopeId),
      access.buildViewer(actorContext),
    ])
    if (!space || !isSpaceInViewerTeam(space, viewer) || !canReadSpace(space, viewer)) {
      sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
      return false
    }
    return true
  }
  if (scopeId === userId) return true
  if (!admin) {
    sendApiError(reply, 403, 'FORBIDDEN', 'You can only view your own storage usage')
    return false
  }
  if (!teamId) {
    sendApiError(reply, 404, 'NOT_FOUND', 'Member not found')
    return false
  }
  const org = await deps.prisma.organization.findUnique({
    where: { id: organizationId },
    select: { externalOrgId: true },
  })
  if (org?.externalOrgId) {
    const targetUser = await deps.prisma.user.findUnique({
      where: { id: scopeId },
      select: { uoaSub: true },
    })
    const identity = actorContext.actionContext.uoaIdentity
    if (!targetUser?.uoaSub || !identity) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Member not found')
      return false
    }
    try {
      const rosterTeam = await resolveUoaRosterTeam(deps.prisma, { organizationId, teamId })
      if (!rosterTeam) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Member not found')
        return false
      }
      const proof = await withUoaRosterSubjectAssertion(rosterTeam, identity, {
        assuranceResolver: actorHumanAssuranceResolver(actorContext),
      })
      const page = await listTeamMembers(
        rosterTeam,
        { status: 'ACTIVE', subjectIds: [targetUser.uoaSub], limit: 1 },
        proof,
      )
      if (!page.items.some((person) => person.uoaSub === targetUser.uoaSub && person.status === 'ACTIVE')) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Member not found')
        return false
      }
    } catch (error) {
      if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterRejectedError) {
        sendApiError(reply, 403, 'FORBIDDEN', 'Organization administrator access required')
        return false
      }
      if (error instanceof UoaRosterUnavailableError) {
        sendApiError(reply, 503, 'UOA_ROSTER_UNAVAILABLE', 'Team membership could not be verified right now.')
        return false
      }
      throw error
    }
    return true
  }
  const teamMember = await deps.prisma.teamMember.findFirst({
    where: {
      teamId,
      userId: scopeId,
      user: { organizationMembers: { some: { organizationId, deactivatedAt: null } } },
    },
    select: { userId: true },
  })
  if (!teamMember) {
    sendApiError(reply, 404, 'NOT_FOUND', 'Member not found')
    return false
  }
  return true
}

const readScopeLimitBytes = async (
  deps: KnowledgeRouteDeps,
  scopeType: 'team' | 'project',
  scopeId: string,
): Promise<string | null> => {
  const row = await deps.prisma.budget?.findFirst({
    where: { scopeType, scopeId },
    select: { storageLimitBytes: true },
  })
  return row?.storageLimitBytes?.toString() ?? null
}

const readUsage = async (
  deps: KnowledgeRouteDeps,
  fileService: FileService,
  organizationId: string,
  teamId: string | undefined,
  scopeType: string,
  scopeId: string,
): Promise<{ usedBytes: string; limitBytes: string | null }> => {
  if (scopeType === 'project') {
    const [used, limitBytes] = await Promise.all([
      fileService.usageForScope({ organizationId, ...(teamId ? { teamId } : {}), projectId: scopeId }),
      readScopeLimitBytes(deps, 'project', scopeId),
    ])
    return { usedBytes: used.toString(), limitBytes }
  }
  if (scopeType === 'team') {
    const [used, limitBytes] = await Promise.all([
      fileService.usageForScope({ organizationId, teamId: scopeId }),
      readScopeLimitBytes(deps, 'team', scopeId),
    ])
    return { usedBytes: used.toString(), limitBytes }
  }
  if (scopeType === 'space') {
    const used = await fileService.usageForScope({ organizationId, spaceId: scopeId })
    return { usedBytes: used.toString(), limitBytes: null }
  }
  if (scopeType === 'uploader') {
    const used = await fileService.usageForScope({
      organizationId,
      ...(teamId ? { teamId } : {}),
      uploaderId: scopeId,
    })
    return { usedBytes: used.toString(), limitBytes: null }
  }
  const u = await fileService.currentUsage({ organizationId })
  return { usedBytes: u.usedBytes.toString(), limitBytes: u.limitBytes?.toString() ?? null }
}

export const registerKnowledgeStorageUsageRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const { requireActorContext, fileService } = deps
  const access = createKnowledgeAccess(deps)
  // ─── Storage usage (reporting) ────────────────────────────────────────────
  app.get('/api/v1/knowledge/storage-usage', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(StorageUsageQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'view')
    if (!decision) return reply
    const scopeType = query.scopeType ?? 'organization'
    const scopeId = usageScopeId(actorContext, scopeType, query.scopeId)
    if (!scopeId) {
      return sendApiError(reply, 400, 'SCOPE_ID_REQUIRED', 'scopeId is required for this scope')
    }
    if (!(await authorizeStorageScope(deps, access, actorContext, scopeType, scopeId, reply))) {
      return reply
    }
    const usage = await readUsage(
      deps,
      fileService,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      scopeType,
      scopeId,
    )
    return createApiResponse(usage)
  })

  // Coarse capacity band for any signed-in viewer's selected team so pre-upload
  // warnings work without exposing exact organisation-wide byte totals to non-admins.
  app.get('/api/v1/knowledge/storage-capacity', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'view')
    if (!decision) return reply
    const quota = await checkStorageQuota(
      deps.prisma,
      {
        organizationId: actorContext.tenant.organizationId,
        projectId: null,
        teamId: selectedTeamIdOf(actorContext.tenant) ?? null,
      },
      0,
    )
    let band: 'ok' | 'near_limit' | 'full' = 'ok'
    if (quota.limitBytes !== null && quota.limitBytes > 0n) {
      if (!quota.allowed || quota.usedBytes >= quota.limitBytes) band = 'full'
      else if (quota.usedBytes * 10n >= quota.limitBytes * 9n) band = 'near_limit'
    }
    return createApiResponse({ band })
  })
}
