import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'

export type WorkflowInstallationScopeRow = {
  channelId: string | null
  id: string
  organizationId: string
}

export const isWorkflowAdmin = (actorContext: AuthorizedActionContext): boolean =>
  Boolean(
    actorContext.actor.roles?.includes('owner') ||
      actorContext.actor.roles?.includes('admin'),
  )

/**
 * The selected team, asked before any role or channel arm: an installation of
 * another team — installed from it, or in its channel — is answered as a
 * missing one, for an admin too (`workflowInstallationInTeamWhere`).
 */
const installationInTeamWhere = (actorContext: AuthorizedActionContext): Prisma.WorkflowInstallationWhereInput =>
  workflowInstallationInTeamWhere(selectedTeamIdOf(actorContext.tenant))

const loadInstallationScope = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  installationId: string,
): Promise<WorkflowInstallationScopeRow | null> =>
  prisma.workflowInstallation.findFirst({
    where: {
      id: installationId,
      organizationId: actorContext.tenant.organizationId,
      ...installationInTeamWhere(actorContext),
    },
    select: { channelId: true, id: true, organizationId: true },
  })

const canSeeChannel = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  channelId: string,
): Promise<boolean> => {
  const channel = await prisma.channel.findFirst({
    where: { id: channelId, organizationId: actorContext.tenant.organizationId },
    select: {
      visibility: true,
      members: {
        where: { userId: actorContext.actor.actorId },
        select: { id: true },
        take: 1,
      },
    },
  })
  return Boolean(channel && (channel.visibility === 'public' || channel.members.length > 0))
}

const canActInChannel = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  channelId: string,
): Promise<boolean> => {
  const channel = await prisma.channel.findFirst({
    where: { id: channelId, organizationId: actorContext.tenant.organizationId },
    select: {
      members: {
        where: { userId: actorContext.actor.actorId },
        select: { id: true },
        take: 1,
      },
    },
  })
  return Boolean(channel && channel.members.length > 0)
}

/** Read access is scoped by the installation's channel entitlement. */
export const canActorReadWorkflowInstallation = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  installationId: string,
): Promise<boolean> => {
  const installation = await loadInstallationScope(prisma, actorContext, installationId)
  if (!installation) return false
  if (isWorkflowAdmin(actorContext)) return true
  if (actorContext.actor.actorType !== 'user') return false
  return !installation.channelId || canSeeChannel(prisma, actorContext, installation.channelId)
}

/** Manual start is scoped by the ability to act in the installation channel. */
export const canActorStartWorkflowRun = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  installationId: string,
): Promise<boolean> => {
  const installation = await loadInstallationScope(prisma, actorContext, installationId)
  if (!installation) return false
  if (isWorkflowAdmin(actorContext)) return true
  if (actorContext.actor.actorType !== 'user' || !installation.channelId) return false
  return canActInChannel(prisma, actorContext, installation.channelId)
}

/** Read gate for an individual run, matching GET /api/workflow-runs/:id. */
export const canActorReadWorkflowRun = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  workflowRunId: string,
): Promise<boolean> => {
  const run = await prisma.workflowRun.findFirst({
    where: { id: workflowRunId, organizationId: actorContext.tenant.organizationId },
    select: { installationId: true },
  })
  if (!run) return false
  return canActorReadWorkflowInstallation(prisma, actorContext, run.installationId)
}

export const workflowInstallationEntitlementFilter = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<Prisma.WorkflowInstallationWhereInput> => {
  const visibleChannels = await prisma.channel.findMany({
    where: {
      organizationId: actorContext.tenant.organizationId,
      ...channelInTeamWhere(selectedTeamIdOf(actorContext.tenant)),
      ...(isWorkflowAdmin(actorContext)
        ? {}
        : {
            OR: [
              { visibility: 'public' },
              { members: { some: { userId: actorContext.actor.actorId } } },
            ],
          }),
    },
    select: { id: true },
  })
  // A visible channel cannot grant another installing team's records. Reuse
  // the exact installation boundary checked by the canonical history gate.
  return {
    AND: [
      installationInTeamWhere(actorContext),
      { OR: [
        { channelId: null, teamId: selectedTeamIdOf(actorContext.tenant) },
        { channelId: { in: visibleChannels.map((channel) => channel.id) } },
      ] },
    ],
  }
}
