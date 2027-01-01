import { projectContentReadLevel } from '@nessie/runtime'
import {
  PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT,
  ProjectAutonomousDriveModeSchema,
  ScheduledTriggerLaunchOriginSchema,
  type ProjectAutonomousDriveSummary,
} from '@nessie/schemas'
import {
  canActorEditProjectBoards,
  listProjectAutonomousDrivesForAgent,
  projectInTeamWhere,
  readProjectAutonomousDrive,
  setProjectAutonomousDrive,
} from '@nessie/team-admin'
import { z } from 'zod'

import { sweepProjectAutonomousDrives } from '../control/project-autonomous-drive.js'
import { resolveActingMember } from './pa-tools/access.js'
import { personsOwnChatTurn } from './pa-tools/own-chat-turn.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

const GetSchema = z.object({
  projectId: z.string().uuid().optional(),
}).strict()

const SetSchema = z.object({
  projectId: z.string().uuid().optional(),
  mode: ProjectAutonomousDriveModeSchema,
  maxParallel: z.number().int().min(0).max(PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT).nullable().optional(),
  note: z.string().trim().max(400).nullable().optional(),
}).strict()

const formatSummary = (row: ProjectAutonomousDriveSummary, projectView = false): string => {
  const { inProgressWithoutWork, doneWithUncheckedEvals, uncheckedEvalsOnDone, reviewQuestionTaskIds } = row.followUp
  const cap = row.mode === 'off'
    ? 'off (0 autonomous pulls)'
    : `${row.mode} (cap=${row.effectiveMaxParallel}${row.maxParallel !== null ? ' custom' : ' default'})`
  const trigger = row.triggerId
    ? (row.triggerEnabled ? 'trigger=active' : 'trigger=paused')
    : 'trigger=none'
  return `- ${row.projectName} (projectId=${row.projectId}): drive=${cap}, `
    + `in_progress=${row.activeInProgress}, review=${row.activeReview}, `
    + `unblocked_backlog=${row.unblockedBacklog}, ${trigger}`
    + (projectView ? ` | assigned outside pickup: in_progress_without_work=${inProgressWithoutWork}, `
      + `done_with_unchecked_evals=${doneWithUncheckedEvals}, unchecked_evals_on_done=${uncheckedEvalsOnDone}` : '')
    + (projectView && reviewQuestionTaskIds.length ? ' | Review awaiting an answer (oldest first, up to 5): '
      + reviewQuestionTaskIds.join(', ') + '. Check the latest comments in that project room before acting.' : '')
    + (row.note ? ` | note: ${row.note}` : '')
}

const buildScheduledOrigin = (
  context: BuiltinToolRuntimeContext,
  member: { organizationId: string; teamId: string; userId: string },
  projectId: string,
) => {
  const uoa = context.actorContext.actionContext.uoaIdentity
  const parsed = ScheduledTriggerLaunchOriginSchema.safeParse({
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
    projectId,
    ...(uoa ? {
      uoaIdentity: {
        subject: uoa.subject,
        organizationId: uoa.organizationId,
        teamId: uoa.teamId,
        tokenVersion: uoa.tokenVersion,
        ...(uoa.assuranceCredentialId ? { assuranceCredentialId: uoa.assuranceCredentialId } : {}),
      },
    } : {}),
  })
  return parsed.success ? parsed.data : null
}

const resolveChannelProjectId = async (context: BuiltinToolRuntimeContext): Promise<string | null> => {
  const channel = await context.prisma.channel.findUnique({
    where: { id: context.channel.id },
    select: { projectId: true },
  })
  return channel?.projectId ?? null
}

const assertReadableProject = async (
  context: BuiltinToolRuntimeContext,
  member: { organizationId: string; teamId: string; userId: string; isOrganizationAdmin: boolean },
  projectId: string,
): Promise<boolean> => {
  const project = await context.prisma.project.findFirst({
    where: {
      id: projectId,
      organizationId: member.organizationId,
      deletedAt: null,
      archivedAt: null,
      channelRoot: false,
      AND: [projectInTeamWhere(member.teamId, member.userId)],
    },
    select: {
      visibility: true,
      members: { where: { userId: member.userId }, select: { userId: true }, take: 1 },
    },
  })
  if (!project) return false
  return projectContentReadLevel({
    visibility: project.visibility,
    isMember: project.members.length > 0,
    isOrganizationAdmin: member.isOrganizationAdmin,
  }) === 'full'
}

export const runProjectDriveGetTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const parsed = GetSchema.safeParse(args)
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Invalid project_drive_get arguments.')

  const ticketWorkId = context.actorContext.actionContext.ticketWorkId
  if (ticketWorkId) {
    const work = await context.prisma.agentTicketWork.findUnique({
      where: { id: ticketWorkId },
      select: { organizationId: true, projectId: true, agentId: true },
    })
    if (!work || work.agentId !== context.agentId) throw new Error('Ticket work context is unavailable.')
    if (parsed.data.projectId && parsed.data.projectId !== work.projectId) {
      throw new Error('Ticket work runs can only inspect autonomous drive for their own project.')
    }
    const summary = await readProjectAutonomousDrive(context.prisma, {
      viewer: null,
      organizationId: work.organizationId,
      projectId: work.projectId,
      agentId: context.agentId,
    })
    if (!summary) throw new Error('Project autonomous drive is unavailable.')
    context.consumedSources?.add({ scopeType: 'project', scopeId: work.projectId })
    return {
      toolName: 'project_drive_get',
      inputSummary: `projectId=${work.projectId}`,
      outputPreview: formatSummary(summary),
    }
  }

  const member = await resolveActingMember(context)
  const targetProjectId = parsed.data.projectId ?? await resolveChannelProjectId(context)
  if (targetProjectId) {
    const readable = await assertReadableProject(context, member, targetProjectId)
    if (!readable) throw new Error('No access to that project in the selected team.')
    const summary = await readProjectAutonomousDrive(context.prisma, {
      organizationId: member.organizationId,
      projectId: targetProjectId,
      viewer: { userId: member.userId, teamId: member.teamId,
        uoaMembershipVerified: Boolean(member.actorContext.actionContext.uoaIdentity) },
      agentId: context.agentId,
    })
    if (!summary) throw new Error('Project not found.')
    context.consumedSources?.add({ scopeType: 'project', scopeId: targetProjectId })
    return {
      toolName: 'project_drive_get',
      inputSummary: `projectId=${targetProjectId}`,
      outputPreview: formatSummary(summary, true),
    }
  }

  const rows = await listProjectAutonomousDrivesForAgent(context.prisma, {
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
    uoaMembershipVerified: Boolean(member.actorContext.actionContext.uoaIdentity),
    agentId: context.agentId,
  })
  const visible: ProjectAutonomousDriveSummary[] = []
  for (const row of rows) {
    if (await assertReadableProject(context, member, row.projectId)) {
      visible.push(row)
      context.consumedSources?.add({ scopeType: 'project', scopeId: row.projectId })
    }
  }
  const outputPreview = visible.length > 0
    ? `Autonomous drive across ${visible.length} project(s):\n${visible.map(row => formatSummary(row, true)).join('\n')}`
    : 'No active projects with board ticket triggers or autonomous drive configured for this agent in the selected team.'
  return {
    toolName: 'project_drive_get',
    inputSummary: 'all',
    outputPreview,
  }
}

export const runProjectDriveSetTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const parsed = SetSchema.safeParse(args)
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Invalid project_drive_set arguments.')

  const member = await resolveActingMember(context)
  const turn = await personsOwnChatTurn(context, member.userId)
  if (turn.kind !== 'own') {
    throw new Error('project_drive_set requires a person\'s own live chat message; ticket and background runs cannot change it.')
  }

  const projectId = parsed.data.projectId ?? await resolveChannelProjectId(context)
  if (!projectId) {
    throw new Error('Name the projectId to update. Call project_drive_get first to list eligible projects.')
  }

  const project = await context.prisma.project.findFirst({
    where: {
      id: projectId,
      organizationId: member.organizationId,
      deletedAt: null,
      archivedAt: null,
      channelRoot: false,
      AND: [projectInTeamWhere(member.teamId, member.userId)],
    },
    select: { id: true, teamId: true },
  })
  if (!project) throw new Error('Project not found in the selected team.')

  const canEdit = await canActorEditProjectBoards(context.prisma, member.actorContext, project.id)
  if (!canEdit) {
    throw new Error('Only someone who can edit this project\'s boards can change autonomous work drive.')
  }

  const origin = buildScheduledOrigin(context, member, project.id)
  const summary = await setProjectAutonomousDrive(context.prisma, {
    organizationId: member.organizationId,
    teamId: project.teamId ?? member.teamId,
    projectId: project.id,
    agentId: context.agentId,
    mode: parsed.data.mode,
    ...(parsed.data.maxParallel !== undefined ? { maxParallel: parsed.data.maxParallel } : {}),
    ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
    authorizedByUserId: member.userId,
    uoaMembershipVerified: Boolean(member.actorContext.actionContext.uoaIdentity),
    authorizedByMessageId: context.run.messageId,
    authorizedByOrigin: origin ?? undefined,
  })
  context.consumedSources?.add({ scopeType: 'project', scopeId: project.id })

  const lines = [
    `Updated autonomous drive: ${formatSummary(summary, true).replace(/^- /, '')}`,
  ]
  if (summary.effectiveMaxParallel === 0) {
    lines.push('Autonomous backlog pickup is paused. Running sessions continue unaffected.')
  } else if (!summary.triggerId || !summary.triggerEnabled) {
    lines.push('Saved, but this agent has no active board pickup trigger on this project yet, so nothing was pulled.')
  } else {
    const pull = await sweepProjectAutonomousDrives(context.prisma, {
      humanAuthorityAdmission: context.humanAuthorityAdmission,
      projectId: project.id,
      agentId: context.agentId,
    })
    if (pull.pulled.length > 0) {
      lines.push(`Immediately pulled ${pull.pulled.length} unblocked ticket(s): `
        + pull.pulled.map((t) => `${t.title ?? t.taskId} (ticketId=${t.taskId})`).join('; '))
    } else {
      const reason = pull.skipped[0]?.reason ?? 'none'
      lines.push(`No additional tickets pulled right now (${reason}). Running sessions continue unaffected.`)
    }
  }

  return {
    toolName: 'project_drive_set',
    inputSummary: `projectId=${project.id} mode=${summary.mode} cap=${summary.effectiveMaxParallel}`,
    outputPreview: lines.join('\n'),
  }
}

export const PROJECT_DRIVE_TOOL_RUNNERS: Readonly<Record<string,
  (context: BuiltinToolRuntimeContext, args: Record<string, unknown>) => Promise<ToolExecutionResult>>> = {
  project_drive_get: runProjectDriveGetTool,
  project_drive_set: runProjectDriveSetTool,
}
