import { resolveOriginalReaderEntitlements } from '../services/original-reader-authority.js'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import type { HumanAuthorityAdmission, UoaDeepTestComplianceClient } from '@nessie/runtime'
import { createChannelViewerAccess } from '../services/channel-viewer-access.js'
import { isAdminActor, isAdminRole } from '@nessie/schemas'
// Executor inventory scopes expose presence only after a per-machine delivery check.
import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import {
  parseOrganizationId,
  parseUserId,
  type AuthorizedActionContext,
  type WsScope,
} from '@nessie/schemas'
import { isPersonalAssistantChannelType, loadPersonalAssistantStateRecord } from '../services/personal-assistant-state.js'
import {
  canModifyProject,
  canActorReadWorkflowInstallation,
  isAgentAccessibleToActor as isAgentAccessibleToActorShared,
  isAgentTriggerAccessibleToActor,
  isAgentVisibleToUser as isAgentVisibleToUserShared,
  isProjectAccessibleToUser,
  listAccessibleProjectIds as listAccessibleProjectIdsShared,
  projectTaskVisibilityFor,
  resolveAgentTriggerHolder as resolveAgentTriggerHolderShared,
  type ProjectTaskVisibility,
} from '@nessie/team-admin'
import { buildChannelRealtimeScopes, withSessionTeamScope } from '../services/realtime-events.js'
import { requestAdmissionFactsOf } from '../services/request-admission-cache.js'

/**
 * Request-scoped authorization + visibility helpers. These all close over the
 * shared Prisma client and were previously inlined in `index.ts`/`server-context`.
 * Extracted into their own factory so neither file breaches the 500-line cap
 * (AGENTS.md). Behaviour is unchanged — pure code movement.
 */
export const createRequestHelpers = (
  prisma: PrismaClient,
  humanAuthority?: HumanAuthorityAdmission,
  uoaDeepTestCompliance?: UoaDeepTestComplianceClient | null,
) => {
  const loadPersonalAssistantState = (
    actorContext: Parameters<typeof loadPersonalAssistantStateRecord>[1],
  ) => loadPersonalAssistantStateRecord(prisma, actorContext)

  const isAgentVisibleToUser = async (
    userId: string, organizationId: string, teamId: string | null, agentId: string,
    sourceActor?: AuthorizedActionContext,
  ): Promise<boolean> => {
    if (!teamId) return false
    const current = await resolveOriginalReaderEntitlements(prisma, { userId, organizationId, teamId,
      uoaIdentity: sourceActor?.actionContext.uoaIdentity }, sourceActor)
    if (current.kind === 'denied') return false
    return isAgentVisibleToUserShared(prisma, { agentId, organizationId, teamId, userId,
      uoaMembershipVerified: current.kind === 'uoa' })
  }

  const isAgentAccessibleToActor = (
    actorContext: AuthorizedActionContext,
    agentId: string,
  ): Promise<boolean> =>
    isAgentAccessibleToActorShared(prisma, actorContext, agentId)

  const { getVisibleChannel, isChannelMember, getChannelIfMember,
    canAccessChannelRealtimeEvent, canAccessDashboardRealtimeEvent } = createChannelViewerAccess(prisma, humanAuthority)

  const isWorkflowInstallationAccessibleToActor = (
    actorContext: AuthorizedActionContext,
    workflowInstallationId: string,
  ): Promise<boolean> => canActorReadWorkflowInstallation(prisma, actorContext, workflowInstallationId)

  const isTriggerTargetWritableByActor = async (
    actorContext: AuthorizedActionContext,
    trigger: {
      targetChannelId?: string
      workflowInstallationId?: string
    },
  ): Promise<boolean> => {
    if (isAdminActor(actorContext)) {
      // An admin reaches the selected team's channels only.
      return !trigger.targetChannelId || (await prisma.channel.count({ where: {
        id: trigger.targetChannelId, organizationId: actorContext.tenant.organizationId, deletedAt: null,
        ...channelInTeamWhere(selectedTeamIdOf(actorContext.tenant), teamViewerOf(actorContext)),
      } })) > 0
    }

    if (trigger.workflowInstallationId) {
      return false
    }

    if (actorContext.actor.actorType !== 'user' || !trigger.targetChannelId) {
      return false
    }

    if (
      !(await getVisibleChannel(
        actorContext.actor.actorId,
        actorContext.tenant.organizationId,
        trigger.targetChannelId,
        selectedTeamIdOf(actorContext.tenant), actorContext,
      ))
    ) {
      return false
    }

    return isChannelMember(actorContext.actor.actorId, trigger.targetChannelId)
  }

  // Whose triggers on an agent the caller may manage — on the Personal
  // Assistant only their own (`@nessie/team-admin` personal-assistant-triggers).
  const resolveAgentTriggerHolder = (
    actorContext: AuthorizedActionContext,
    agentId: string,
  ) => resolveAgentTriggerHolderShared(prisma, actorContext, agentId)

  const isTriggerAccessibleToActor = async (
    actorContext: AuthorizedActionContext,
    trigger: { agentId?: string; id: string; workflowInstallationId?: string },
  ): Promise<boolean> => {
    if (trigger.agentId) {
      return isAgentTriggerAccessibleToActor(prisma, actorContext, { agentId: trigger.agentId, id: trigger.id })
    }
    if (trigger.workflowInstallationId) {
      return isWorkflowInstallationAccessibleToActor(
        actorContext,
        trigger.workflowInstallationId,
      )
    }
    return false
  }

  const createAgentVisibilityScope = async (actorContext: AuthorizedActionContext) => {
    const scope = { organizationId: actorContext.tenant.organizationId, sourceActor: actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant), uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId }
    const current = await resolveOriginalReaderEntitlements(prisma, scope, actorContext)
    if (current.kind === 'denied') throw new UoaRosterIdentityError('The original reader authority is no longer active.')
    return { ...scope, includeAllOrgChannels: current.kind === 'uoa'
      ? isAdminRole(current.organizationRole) : isAdminActor(actorContext), uoaMembershipVerified: current.kind === 'uoa' }
  }

  const filterAuthorizedScopes = async (
    userId: string,
    tenantOrganizationId: string,
    scopes: WsScope[],
    teamId: string,
    sourceActor?: AuthorizedActionContext,
  ): Promise<WsScope[]> => {
    const parsedOrgId = parseOrganizationId(tenantOrganizationId)
    const parsedUserId = parseUserId(userId)
    const normalized = withSessionTeamScope(scopes, teamId)
    const results = await Promise.all(
      normalized.map(async (scope): Promise<WsScope | null> => {
        if (scope.kind === 'organization' || scope.kind === 'executor_inventory' || scope.kind === 'team') {
          return scope.organizationId === parsedOrgId ? scope : null
        }
        if (scope.kind === 'channel') {
          return (await getVisibleChannel(userId, tenantOrganizationId, scope.channelId, teamId, sourceActor))
            ? scope
            : null
        }
        if (scope.kind === 'user') {
          return scope.userId === parsedUserId && scope.organizationId === parsedOrgId ? scope : null
        }
        if (scope.kind === 'dashboard') {
          return (await canAccessDashboardRealtimeEvent({
            dashboardId: scope.dashboardId,
            sourceActor,
            organizationId: tenantOrganizationId,
            teamId,
            userId,
          }))
            ? scope
            : null
        }
        // A connection carries its session's team: an agent's events reach only
        // a viewer who sees that agent inside it (docs/standards/team-model.md).
        if (scope.kind === 'agent') {
          return (await isAgentVisibleToUser(userId, tenantOrganizationId, teamId, scope.agentId, sourceActor))
            ? scope
            : null
        }
        return null
      }),
    )

    return results.filter((scope): scope is WsScope => scope !== null)
  }

  // Project access, inside the session's selected team: an org owner or admin
  // reaches every project of that team; everyone else only projects of it they
  // are an explicit ProjectMember of. Another team's project is not reached by
  // anybody from here — that is what keeps one team's tickets, board and
  // iterations off another team's screen.
  //
  // The predicate itself lives in `@nessie/team-admin` so the worker's
  // `project_list` tool asks exactly this question; these wrappers only unpack
  // the actor context. `actor.roles` is re-resolved from the live membership
  // row on every request, so a demoted admin loses the reach on the next call.
  const projectViewer = (actorContext: AuthorizedActionContext) => {
    const teamId = selectedTeamIdOf(actorContext.tenant)
    const admitted = requestAdmissionFactsOf(actorContext)
    const viewerIsGuest = admitted && admitted.teamId === teamId && admitted.userId === actorContext.actor.actorId
      ? admitted.isGuest
      : undefined
    return {
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
      ...(viewerIsGuest !== undefined ? { viewerIsGuest } : {}),
    }
  }

  const verifySecurityProjectKycRow = async (
    actorContext: AuthorizedActionContext,
    row: { isSecurityProject: boolean } | null,
  ): Promise<boolean> => {
    if (!row?.isSecurityProject) return true
    if (actorContext.actor.actorType !== 'user') return false
    const uoaIdentity = actorContext.actionContext.uoaIdentity
    if (!uoaDeepTestCompliance || !uoaIdentity || uoaIdentity.tokenVersion === null) return false
    try {
      const status = await uoaDeepTestCompliance.getKycStatus({
        ...uoaIdentity,
        tokenVersion: uoaIdentity.tokenVersion,
      })
      return status.self.state === 'verified'
    } catch {
      return false
    }
  }

  const isProjectAccessibleToActor = async (
    actorContext: AuthorizedActionContext,
    projectId: string,
  ): Promise<boolean> => {
    const [accessible, row] = await Promise.all([
      isProjectAccessibleToUser(prisma, projectViewer(actorContext), projectId),
      prisma.project.findUnique({ where: { id: projectId }, select: { isSecurityProject: true } }),
    ])
    if (!accessible) return false
    return verifySecurityProjectKycRow(actorContext, row)
  }

  // Who may change a project — rename, members, lifecycle, boards, fields,
  // sources, iterations, watchers: any member of it, or an organisation owner
  // or admin. See `@nessie/team-admin` `canModifyProject`. Security projects
  // require explicit membership and live verified UOA KYC.
  const canActorModifyProject = async (
    actorContext: AuthorizedActionContext,
    projectId: string,
  ): Promise<boolean> => {
    const [modifiable, row] = await Promise.all([
      canModifyProject(prisma, projectViewer(actorContext), projectId),
      prisma.project.findUnique({ where: { id: projectId }, select: { isSecurityProject: true } }),
    ])
    if (!modifiable) return false
    return verifySecurityProjectKycRow(actorContext, row)
  }

  const admittedSecurityProjectIds = async (
    actorContext: AuthorizedActionContext, where: Prisma.ProjectWhereInput,
  ): Promise<string[]> => {
    const project = await prisma.project.findFirst({
      where: { ...where, isSecurityProject: true, organizationId: actorContext.tenant.organizationId },
      select: { id: true },
    })
    return project && await isProjectAccessibleToActor(actorContext, project.id) ? [project.id] : []
  }

  // Every project of the selected team for owners and admins, otherwise the
  // projects of it the actor belongs to.
  const listAccessibleProjectIds = async (
    actorContext: AuthorizedActionContext,
  ): Promise<string[]> =>
    listAccessibleProjectIdsShared(prisma, projectViewer(actorContext))

  // Every ticket read's visibility (`projectTaskVisibilityWhere`), team first.
  // Lists leave security projects out. A read of one named ticket passes its id,
  // and its security project opens to a member whose identity is confirmed now.
  const taskVisibilityFor = async (actorContext: AuthorizedActionContext, taskId?: string):
    Promise<ProjectTaskVisibility & { sourceActor: AuthorizedActionContext }> => {
    const [visibility, securityProjectIds] = await Promise.all([
      projectTaskVisibilityFor(prisma, projectViewer(actorContext)),
      taskId ? admittedSecurityProjectIds(actorContext, { tasks: { some: { id: taskId } } }) : [],
    ])
    return { ...visibility, securityProjectIds, sourceActor: actorContext }
  }

  // The projects a ticket search covers: those of every list, and the security
  // project the search itself names, asked the same way as one named ticket.
  const searchableProjectIds = async (
    actorContext: AuthorizedActionContext, named: { projectId?: string; boardId?: string },
  ): Promise<string[]> => {
    const where = [
      ...(named.projectId ? [{ id: named.projectId }] : []),
      ...(named.boardId ? [{ boards: { some: { id: named.boardId } } }] : []),
    ]
    const [listed, security] = await Promise.all([
      listAccessibleProjectIds(actorContext),
      where.length ? admittedSecurityProjectIds(actorContext, { AND: where }) : [],
    ])
    return [...listed, ...security]
  }

  return {
    isPersonalAssistantChannelType,
    buildChannelRealtimeScopes,
    loadPersonalAssistantState,
    isAgentAccessibleToActor,
    isProjectAccessibleToActor,
    canActorModifyProject,
    listAccessibleProjectIds,
    searchableProjectIds,
    taskVisibilityFor,
    getVisibleChannel,
    getChannelIfMember,
    isWorkflowInstallationAccessibleToActor,
    isTriggerTargetWritableByActor,
    isTriggerAccessibleToActor,
    resolveAgentTriggerHolder,
    canAccessChannelRealtimeEvent,
    canAccessDashboardRealtimeEvent,
    createAgentVisibilityScope,
    filterAuthorizedScopes,
  }
}
