import { manualStartDeliveryWhere, ownManualStartDeliveryWhere, withoutManualStarts } from './manual-start-visibility.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { agentInTeamWhere, workflowInstallationInTeamWhere } from '@nessie/db'
import { buildPage, decodeKeysetCursor, resolvePageLimit,
  type AuthorizedActionContext, type PaginationParams } from '@nessie/schemas'
import { buildAgentVisibilityWhere, doneOneOffScheduleWhere, liveTriggerWhere,
  mailRoutingTriggerVisibility, mailRoutingTriggerWhere, personalAssistantTriggerAuthorWhere, visibleTriggerWhere } from '@nessie/team-admin'
import { mapTriggerRecord, TRIGGER_ADMIN_AUDIENCE } from './trigger-shared.js'

/** The caller's own Personal Assistant triggers (`personal-assistant-triggers.ts` in @nessie/team-admin). */
export const personalAssistantTriggersOf = (
  input: { organizationId: string; teamId: string; userId: string },
): Prisma.AgentTriggerWhereInput => ({
  AND: [
    { agent: { agentKind: 'personal_assistant', organizationId: input.organizationId } },
    personalAssistantTriggerAuthorWhere(input.userId, input.teamId),
  ],
})

type TriggerViewer = { organizationId: string; userId: string; teamId: string }
export type TriggerIndexQuery = PaginationParams & {
  status?: string; type?: string; agent?: string; project?: string; search?: string
}

/** The complete catalogue and index share the selected-team trigger entitlement. */
export const triggerIndexWhere = (
  { organizationId, userId, teamId }: TriggerViewer,
): Prisma.AgentTriggerWhereInput => ({
  crmWatchId: null,
  personalSmsAccessId: null,
  guestBookingAllocationId: null,
  retiredAt: null,
  admittedMailboxId: null,
  OR: [
    { type: 'manual', deliveries: { some: ownManualStartDeliveryWhere({ organizationId, teamId, userId }) } },
    { ...withoutManualStarts, OR: [
        {
          // The mailbox gate below checks shared mail audiences separately.
          AND: [{ OR: [visibleTriggerWhere(userId), mailRoutingTriggerWhere] }],
          agent: {
            AND: [agentInTeamWhere(teamId, userId), buildAgentVisibilityWhere({ organizationId, userId })],
            agentKind: 'shared',
            OR: [
              { organizationId },
              {
                bindings: {
                  some: {
                    channel: { organizationId },
                  },
                },
              },
            ],
          },
        },
        // One Personal Assistant row serves everybody, and each of its
        // triggers acts as the person who set it up: theirs alone to see.
        personalAssistantTriggersOf({ organizationId, teamId, userId }),
        // A workflow's triggers are its installation's team's.
        {
          workflowInstallation: {
            organizationId,
            ...workflowInstallationInTeamWhere(teamId),
          },
        },
    ] },
  ],
})

const receiptSelect = {
  agent: { select: { name: true } },
  deliveries: { where: manualStartDeliveryWhere, take: 1, select: { id: true } },
}

const mapIndexTrigger = (row: Parameters<typeof mapTriggerRecord>[0] & { deliveries: { id: string }[] }) => ({
  ...mapTriggerRecord(row, TRIGGER_ADMIN_AUDIENCE),
  ...(row.deliveries.length ? { privateManualStart: true } : {}),
})

export const listOrganizationTriggers = async (
  prisma: PrismaClient, organizationId: string, userId: string, teamId: string, actor?: AuthorizedActionContext,
) => {
  const viewer = { organizationId, userId, teamId }
  const base = triggerIndexWhere(viewer)
  return (await prisma.agentTrigger.findMany({
    where: { AND: [base, await mailRoutingTriggerVisibility(prisma, viewer, base, actor)] },
    include: receiptSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })).map(mapIndexTrigger)
}

/**
 * The status segment a list is narrowed to. A done one-off schedule is none of
 * On, Turned off or Error whatever status it is stored with, so each of those
 * leaves it out and `done` is a segment of its own, by the one shared rule.
 */
const statusWhere = (status: string | undefined): Prisma.AgentTriggerWhereInput[] => {
  if (!status || status === 'all') return []
  if (status === 'done') return [doneOneOffScheduleWhere]
  // A delivered receipt uses a disabled trigger internally and has no automation status.
  return [withoutManualStarts, { status: status as Prisma.EnumAgentTriggerStatusFilter['equals'] }, liveTriggerWhere]
}

export const listTriggerIndex = async (
  prisma: PrismaClient, viewer: TriggerViewer, query: TriggerIndexQuery, actor?: AuthorizedActionContext,
) => {
  const search = query.search?.trim()
  const base = triggerIndexWhere(viewer)
  const where: Prisma.AgentTriggerWhereInput = { AND: [base,
    await mailRoutingTriggerVisibility(prisma, viewer, base, actor),
    ...statusWhere(query.status),
    ...(query.type && query.type !== 'all' ? [{ type: query.type as Prisma.EnumAgentTriggerTypeFilter['equals'] }] : []),
    ...(query.agent ? [{ agentId: query.agent }] : []),
    ...(query.project ? [{ targetChannel: { projectId: query.project } }] : []),
    ...(search ? [{ OR: [
      { name: { contains: search, mode: 'insensitive' as const } },
      { description: { contains: search, mode: 'insensitive' as const } },
      { agent: { name: { contains: search, mode: 'insensitive' as const } } },
      { targetChannel: { label: { contains: search, mode: 'insensitive' as const } } },
      { workflowInstallation: { workflowTemplate: { name: { contains: search, mode: 'insensitive' as const } } } },
    ] }] : []),
  ] }
  const cursor = decodeKeysetCursor(query.cursor)
  const backward = query.direction === 'backward'
  const boundary: Prisma.AgentTriggerWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const limit = resolvePageLimit(query.limit)
  const [total, rows] = await prisma.$transaction([
    prisma.agentTrigger.count({ where }),
    prisma.agentTrigger.findMany({ where: { AND: [where, boundary] }, take: limit + 1, include: receiptSelect,
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }] }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return { meta: page.meta, data: page.data.map(mapIndexTrigger) }
}
