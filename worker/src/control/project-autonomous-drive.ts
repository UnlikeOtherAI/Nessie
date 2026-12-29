import { readAgentFreeDevSessionSlots } from '@nessie/executor-manage'
import { consumePrivateTicketOwnerGrant, preparePrivateTicketOwnerGrant, type HumanAuthorityAdmission } from '@nessie/runtime'
import {
  CLOSED_DEPENDENCY_STATUSES,
  effectiveAutonomousDriveParallel,
  isAdminRole,
  ProjectAutonomousDriveModeSchema,
  ScheduledTriggerLaunchOriginSchema,
  TICKET_WORK_LIVE_STATUSES,
  TicketChangedStoredConfigSchema,
} from '@nessie/schemas'
import {
  canMemberEditProjectBoards,
  findEligibleAutonomousBacklogTasks,
  findProjectDriveTrigger,
  recordTaskEvent,
} from '@nessie/team-admin'
import type { PrismaClient, TaskStatus } from '@prisma/client'

import { createTicketWorkSeam } from './ticket-work.js'
import type { TicketWorkSeam, TicketWorkTrigger } from './ticket-work-seam.js'

const MAX_PULLS_PER_DRIVE_PER_TICK = 4

const CATEGORY_TO_STATUS: Record<string, TaskStatus> = {
  inbox: 'inbox',
  backlog: 'inbox',
  todo: 'inbox',
  in_progress: 'in_progress',
  review: 'review',
  done: 'done',
  cancelled: 'cancelled',
}

export type AutonomousDrivePullOutcome = {
  pulled: Array<{ projectId: string; taskId: string; title: string | null; workId: string }>
  skipped: Array<{ projectId: string; reason: string }>
}

const verifyDriveAuthorizer = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string
    projectId: string
    triggerId: string
    authorizedByUserId: string
    authorizedByOrigin: unknown
  },
  admission: HumanAuthorityAdmission | undefined,
): Promise<boolean> => {
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { externalOrgId: true },
  })
  if (!organization) return false
  const parsedOrigin = ScheduledTriggerLaunchOriginSchema.safeParse(input.authorizedByOrigin)
  if (organization.externalOrgId) {
    if (!parsedOrigin.success || !admission
      || parsedOrigin.data.organizationId !== input.organizationId
      || parsedOrigin.data.teamId !== input.teamId
      || parsedOrigin.data.userId !== input.authorizedByUserId) {
      return false
    }
    const prepared = await preparePrivateTicketOwnerGrant(admission, {
      origin: parsedOrigin.data,
      ownerUserId: parsedOrigin.data.userId,
      triggerId: input.triggerId,
    })
    if (prepared.decision.status !== 'allowed' || !prepared.grant) return false
    const consumed = await consumePrivateTicketOwnerGrant(prisma, prepared.grant, {
      origin: parsedOrigin.data,
      ownerUserId: parsedOrigin.data.userId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      triggerId: input.triggerId,
    })
    if (consumed.status !== 'allowed') return false
    const orgAdmin = consumed.entitlements.kind === 'uoa'
      ? isAdminRole(consumed.entitlements.organizationRole)
      : false
    return canMemberEditProjectBoards(prisma, {
      organizationId: input.organizationId,
      projectId: input.projectId,
      userId: input.authorizedByUserId,
      teamId: input.teamId,
      liveEntitlements: consumed.entitlements,
      isOrganizationAdmin: orgAdmin,
    })
  }
  const member = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.authorizedByUserId } },
    select: { role: true, deactivatedAt: true },
  })
  if (!member || !member.role || member.deactivatedAt) return false
  const inTeam = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId: input.teamId, userId: input.authorizedByUserId } },
    select: { userId: true },
  })
  if (!inTeam) return false
  return canMemberEditProjectBoards(prisma, {
    organizationId: input.organizationId,
    projectId: input.projectId,
    userId: input.authorizedByUserId,
    teamId: input.teamId,
    isOrganizationAdmin: isAdminRole(member.role),
  })
}

const pullOneBacklogTicket = async (
  prisma: PrismaClient,
  input: {
    drive: {
      id: string
      organizationId: string
      teamId: string
      projectId: string
      agentId: string
      authorizedByUserId: string
    }
    trigger: TicketWorkTrigger
    pickupColumn: { id: string; category: string }
    taskId: string
    fromColumnId: string | null
    cap: number
    seam: TicketWorkSeam
    now: Date
  },
): Promise<{ taskId: string; title: string | null; workId: string } | null> => {
  const targetStatus: TaskStatus = CATEGORY_TO_STATUS[input.pickupColumn.category] ?? 'in_progress'
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext(${`project-autonomous-drive:${input.drive.projectId}`}))
    `
    const lockedActive = await tx.agentTicketWork.count({
      where: {
        organizationId: input.drive.organizationId,
        projectId: input.drive.projectId,
        agentId: input.drive.agentId,
        status: { in: [...TICKET_WORK_LIVE_STATUSES] },
        task: { status: { not: 'review' } },
      },
    })
    if (lockedActive >= input.cap) return null
    const task = await tx.task.findFirst({
      where: {
        id: input.taskId,
        organizationId: input.drive.organizationId,
        projectId: input.drive.projectId,
        archivedAt: null,
        assigneeUserId: null,
        OR: [{ assigneeAgentId: null }, { assigneeAgentId: input.drive.agentId }],
        externalLink: null,
        agentWork: { none: { status: { in: [...TICKET_WORK_LIVE_STATUSES] } } },
        dependencies: {
          none: { dependsOn: { archivedAt: null, status: { notIn: [...CLOSED_DEPENDENCY_STATUSES] } } },
        },
      },
      select: { id: true, title: true, projectId: true },
    })
    if (!task || !task.projectId) return null

    await tx.task.update({
      where: { id: task.id },
      data: {
        status: targetStatus,
        assigneeAgentId: input.drive.agentId,
        assigneeUserId: null,
      },
    })
    await tx.taskBoardPlacement.upsert({
      where: { taskId_boardId: { taskId: task.id, boardId: input.trigger.config.boardId } },
      create: {
        taskId: task.id,
        boardId: input.trigger.config.boardId,
        columnId: input.pickupColumn.id,
        position: 0,
      },
      update: { columnId: input.pickupColumn.id },
    })

    const event = await recordTaskEvent(tx, {
      taskId: task.id,
      eventType: 'column_entered',
      payload: {
        origin: { kind: 'system' },
        by: input.drive.authorizedByUserId,
        fromColumnId: input.fromColumnId,
        toColumnId: input.pickupColumn.id,
        reason: 'autonomous_drive_pickup',
        autonomousDriveId: input.drive.id,
        triggerId: input.trigger.id,
      },
      scope: { organizationId: input.drive.organizationId, projectId: task.projectId },
    })

    const delivery = await tx.agentTriggerDelivery.create({
      data: {
        triggerId: input.trigger.id,
        dedupeKey: `autonomous-drive:${input.trigger.id}:${task.id}:${event.id}`,
        source: 'pickup',
        status: 'delivered',
        payload: {
          taskEventId: event.id,
          taskId: task.id,
          eventType: 'column_entered',
          originKind: 'system',
          autonomousDriveId: input.drive.id,
          authorizedByUserId: input.drive.authorizedByUserId,
        },
      },
      select: { id: true },
    })

    const started = await input.seam.startTicketWork(tx, {
      trigger: input.trigger,
      task: { id: task.id, projectId: task.projectId },
      event: {
        id: event.id,
        eventType: 'column_entered',
        createdAt: input.now,
        by: input.drive.authorizedByUserId,
      },
      startedByUserId: input.drive.authorizedByUserId,
      deliveryId: delivery.id,
    })

    if (started.outcome === 'refused') {
      throw new Error(`autonomous_drive_refused:${started.reason}`)
    }
    return { taskId: task.id, title: task.title, workId: started.workId }
  })
}

/**
 * Pull eligible unblocked backlog tickets for every project whose human-authorized
 * autonomous drive is active (`mode !== 'off'`), bounded by both the project's
 * parallel active ticket cap and available Computer coding-session slots.
 */
export const sweepProjectAutonomousDrives = async (
  prisma: PrismaClient,
  input: {
    now?: Date
    humanAuthorityAdmission?: HumanAuthorityAdmission
    seam?: TicketWorkSeam
    projectId?: string
    agentId?: string
    maxPullsPerDrive?: number
  } = {},
): Promise<AutonomousDrivePullOutcome> => {
  const now = input.now ?? new Date()
  const seam = input.seam ?? createTicketWorkSeam(prisma, input.humanAuthorityAdmission)
  const maxPerDrive = Math.max(1, input.maxPullsPerDrive ?? MAX_PULLS_PER_DRIVE_PER_TICK)
  const outcome: AutonomousDrivePullOutcome = { pulled: [], skipped: [] }

  const drives = await prisma.projectAutonomousDrive.findMany({
    where: {
      mode: { not: 'off' },
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.agentId ? { agentId: input.agentId } : {}),
      project: { deletedAt: null, archivedAt: null },
      agent: { deletedAt: null },
    },
    orderBy: { updatedAt: 'asc' },
    take: 100,
    select: {
      id: true,
      organizationId: true,
      teamId: true,
      projectId: true,
      agentId: true,
      mode: true,
      maxParallel: true,
      authorizedByUserId: true,
      authorizedByOrigin: true,
    },
  })

  for (const drive of drives) {
    const mode = ProjectAutonomousDriveModeSchema.safeParse(drive.mode)
    if (!mode.success) continue
    const cap = effectiveAutonomousDriveParallel(mode.data, drive.maxParallel)
    if (cap <= 0) continue

    const triggerInfo = await findProjectDriveTrigger(prisma, {
      organizationId: drive.organizationId,
      projectId: drive.projectId,
      agentId: drive.agentId,
    })
    if (!triggerInfo || !triggerInfo.enabled || triggerInfo.status !== 'active'
      || triggerInfo.pickupColumnIds.length === 0 || triggerInfo.boardResearch
      || triggerInfo.admission === 'manual' || triggerInfo.admission === 'assignment_and_column') {
      outcome.skipped.push({ projectId: drive.projectId, reason: 'no_eligible_trigger' })
      continue
    }

    const parsedConfig = TicketChangedStoredConfigSchema.safeParse(triggerInfo.config)
    if (!parsedConfig.success) continue

    const authorizerOk = await verifyDriveAuthorizer(prisma, {
      organizationId: drive.organizationId,
      teamId: drive.teamId,
      projectId: drive.projectId,
      triggerId: triggerInfo.id,
      authorizedByUserId: drive.authorizedByUserId,
      authorizedByOrigin: drive.authorizedByOrigin,
    }, input.humanAuthorityAdmission)
    if (!authorizerOk) {
      outcome.skipped.push({ projectId: drive.projectId, reason: 'authorizer_denied' })
      continue
    }

    const activeInProgress = await prisma.agentTicketWork.count({
      where: {
        organizationId: drive.organizationId,
        projectId: drive.projectId,
        agentId: drive.agentId,
        status: { in: [...TICKET_WORK_LIVE_STATUSES] },
        task: { status: { not: 'review' } },
      },
    })
    const needed = cap - activeInProgress
    if (needed <= 0) {
      outcome.skipped.push({ projectId: drive.projectId, reason: 'at_cap' })
      continue
    }

    const freeSlots = await readAgentFreeDevSessionSlots(prisma, {
      organizationId: drive.organizationId,
      teamId: drive.teamId,
      agentId: drive.agentId,
      now,
    })
    if (freeSlots !== null && freeSlots <= 0) {
      outcome.skipped.push({ projectId: drive.projectId, reason: 'no_free_computer_slots' })
      continue
    }

    const slotsToPull = Math.min(needed, maxPerDrive, freeSlots ?? needed)
    const pickupColumn = await prisma.boardColumn.findUnique({
      where: { id: triggerInfo.pickupColumnIds[0]! },
      select: { id: true, category: true, boardId: true },
    })
    if (!pickupColumn || pickupColumn.boardId !== triggerInfo.boardId) {
      outcome.skipped.push({ projectId: drive.projectId, reason: 'pickup_column_missing' })
      continue
    }

    const candidates = await findEligibleAutonomousBacklogTasks(prisma, {
      organizationId: drive.organizationId,
      projectId: drive.projectId,
      agentId: drive.agentId,
      trigger: triggerInfo,
      limit: slotsToPull,
    })
    if (candidates.length === 0) {
      outcome.skipped.push({ projectId: drive.projectId, reason: 'no_unblocked_backlog' })
      continue
    }

    const baseTrigger: TicketWorkTrigger = {
      id: triggerInfo.id,
      agentId: triggerInfo.agentId,
      organizationId: triggerInfo.organizationId,
      targetChannelId: triggerInfo.targetChannelId,
      config: parsedConfig.data,
    }
    const preparedTrigger = seam.prepare
      ? await seam.prepare({ trigger: baseTrigger })
      : baseTrigger
    if (preparedTrigger.ownerPreparationError) {
      outcome.skipped.push({ projectId: drive.projectId, reason: 'trigger_owner_denied' })
      continue
    }

    for (const candidate of candidates) {
      try {
        const started = await pullOneBacklogTicket(prisma, {
          drive,
          trigger: preparedTrigger,
          pickupColumn,
          taskId: candidate.id,
          fromColumnId: candidate.fromColumnId,
          cap,
          seam,
          now,
        })
        if (started) outcome.pulled.push({ projectId: drive.projectId, ...started })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (!message.startsWith('autonomous_drive_refused:')) {
          console.error('[worker.autonomous-drive] pull failed', JSON.stringify({
            projectId: drive.projectId, taskId: candidate.id,
          }), error)
        }
        outcome.skipped.push({ projectId: drive.projectId, reason: message })
      }
    }
  }

  return outcome
}
