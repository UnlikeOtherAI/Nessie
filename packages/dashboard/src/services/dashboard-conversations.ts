import type { Dashboard, Prisma, PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import {
  DASHBOARD_DESIGNER_BLUEPRINT, endStandingPoliciesForChannelInTransaction, ensureGlobalAgent, projectOwningTeamId,
} from '@nessie/team-admin'
import { mapTriggerRecord } from '@nessie/team-admin'
import { resolveLiveEntitlements } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'
import { assertDashboardAccess, resolveDashboardAccess } from '../access.js'
import { createDashboardMembership, resolveDashboardActor } from './dashboard-membership.js'
import { assertDashboardContentReadable } from './dashboard-source-access.js'
import { dashboardTransactionContext, DashboardServiceError, type DashboardContext } from './dashboards.js'

/** Called only while the owning dashboard is locked or newly inserted. */
export const provisionDashboardConversation = async (
  tx: Prisma.TransactionClient,
  dashboard: Dashboard,
  agentId: string,
  userId: string,
): Promise<{ channelId: string; threadId: string; agentId: string }> => {
  const teamId = await projectOwningTeamId(tx, dashboard.projectId)
  if (!teamId) throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  const channel = await tx.channel.upsert({
    where: { dashboardId: dashboard.id },
    create: {
      dashboardId: dashboard.id, organizationId: dashboard.organizationId, projectId: dashboard.projectId,
      teamId, label: dashboard.title, type: 'standard', visibility: 'public',
    },
    update: {},
  })
  let thread = await tx.thread.findFirst({ where: { channelId: channel.id }, orderBy: { createdAt: 'asc' } })
  if (!thread) thread = await tx.thread.create({ data: {
    channelId: channel.id, agentId, title: dashboard.title, metadata: { dashboardId: dashboard.id },
  } })
  const binding = await tx.agentBinding.findFirst({ where: { channelId: channel.id, agentId, principalUserId: null } })
  if (!binding) await tx.agentBinding.create({ data: { channelId: channel.id, agentId } })
  await tx.channelMember.upsert({
    where: { channelId_userId: { channelId: channel.id, userId } },
    create: { channelId: channel.id, userId }, update: {},
  })
  return { channelId: channel.id, threadId: thread.id, agentId }
}

/** Live inherited access: a stored ChannelMember is notification state, never a grant. */
export const canReadDashboardConversation = async (
  prisma: PrismaClient,
  input: {
    dashboardId: string
    userId: string
    organizationId: string
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    isOrganizationAdmin?: boolean
  },
): Promise<boolean> => {
  const actor = await resolveDashboardActor(prisma, input)
  if (!actor) return false
  // These are reads/rechecks, including stream delivery without a request.
  // A bound org is always judged by UOA, never the local role snapshot.
  const entitlements = await resolveLiveEntitlements(prisma, { ...input, allowStoredIdentity: true })
  if (entitlements.kind === 'denied') return false
  if (entitlements.kind === 'uoa') {
    if (!entitlements.teamIds.includes(input.teamId)) return false
    actor.role = isAdminRole(entitlements.organizationRole) ? 'admin' : 'member'
  } else if (input.isOrganizationAdmin !== undefined) {
    actor.role = input.isOrganizationAdmin ? 'admin' : 'member'
  }
  const membership = createDashboardMembership(prisma, { authority: {
    teamId: input.teamId, uoaIdentity: input.uoaIdentity, liveEntitlements: entitlements,
  } })
  const context = { actor, prisma, membership }
  const decision = await resolveDashboardAccess({
    actor,
    prisma,
    membership,
    resource: { type: 'dashboard', id: input.dashboardId },
    capability: 'view',
  })
  if (!decision.allowed) return false
  const dashboard = await prisma.dashboard.findUniqueOrThrow({ where: { id: input.dashboardId } })
  try {
    await assertDashboardContentReadable(context, dashboard)
    return true
  } catch (error) {
    if (!(error instanceof DashboardServiceError)) throw error
    return false
  }
}

/** One durable shared conversation, including for dashboards predating this feature. */
export const ensureDashboardConversation = async (
  context: DashboardContext,
  dashboardId: string,
): Promise<{ channelId: string; threadId: string; agentId: string }> => {
  await assertDashboardAccess({ ...context, resource: { type: 'dashboard', id: dashboardId }, capability: 'view' })
  const agentId = await ensureGlobalAgent(context.prisma, DASHBOARD_DESIGNER_BLUEPRINT, context.actor.organizationId)
  const provision = async (tx: Prisma.TransactionClient) => {
    const transactionContext = dashboardTransactionContext(context, tx)
    // Row lock orders lazy provisioning and deletion and prevents duplicate threads/bindings.
    await tx.$queryRaw`SELECT id FROM dashboards WHERE id = ${dashboardId}::uuid FOR UPDATE`
    await assertDashboardAccess({ ...transactionContext,
      resource: { type: 'dashboard', id: dashboardId }, capability: 'view' })
    const dashboard = await tx.dashboard.findUniqueOrThrow({ where: { id: dashboardId } })
    await assertDashboardContentReadable(transactionContext, dashboard)
    return provisionDashboardConversation(tx, dashboard, agentId, context.actor.userId)
  }
  const prisma = context.prisma
  return '$transaction' in prisma ? prisma.$transaction(provision) : provision(prisma)
}

/** Dashboard deletion is the sole conversation lifecycle doorway. */
export const deleteDashboard = async (context: DashboardContext, dashboardId: string): Promise<void> => {
  await assertDashboardAccess({ ...context, resource: { type: 'dashboard', id: dashboardId }, capability: 'archive' })
  const remove = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM dashboards WHERE id = ${dashboardId}::uuid FOR UPDATE`
    const channel = await tx.channel.findUnique({ where: { dashboardId }, select: { id: true } })
    if (channel) {
      await endStandingPoliciesForChannelInTransaction(tx, {
        actor: { userId: context.actor.userId }, channelId: channel.id,
      })
      // The generic FK is SetNull; an integrated schedule must die with its
      // destination instead of becoming an undirected future agent task.
      await tx.agentTrigger.deleteMany({ where: { targetChannelId: channel.id } })
    }
    await tx.dashboard.delete({ where: { id: dashboardId } })
  }
  const prisma = context.prisma
  return '$transaction' in prisma ? prisma.$transaction(remove) : remove(prisma)
}

/** Shared schedules are visible with their dashboard; intake keys and launch credentials never project. */
export const listDashboardTriggers = async (context: DashboardContext, dashboardId: string) => {
  await assertDashboardAccess({ ...context, resource: { type: 'dashboard', id: dashboardId }, capability: 'view' })
  const dashboard = await context.prisma.dashboard.findUniqueOrThrow({ where: { id: dashboardId } })
  await assertDashboardContentReadable(context, dashboard)
  const triggers = await context.prisma.agentTrigger.findMany({
    where: { targetChannel: { dashboardId }, agent: { systemSlug: DASHBOARD_DESIGNER_BLUEPRINT.slug } },
    orderBy: { createdAt: 'asc' },
  })
  return triggers.map((trigger) => mapTriggerRecord(trigger))
}
