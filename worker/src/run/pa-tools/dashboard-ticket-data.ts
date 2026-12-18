/** Read the entitled ticket pool as scalar dashboard data, without ticket mutation powers. */
import { z } from 'zod'
import { listAccessibleProjectIds, searchProjectTasks } from '@nessie/team-admin'
import { canUserReadRunDerivedRecord, runIsSearchSafe } from '@nessie/runtime'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { TicketStatusSchema } from './ticket-context.js'

const Input = z.object({
  projectId: z.string().uuid().optional(), boardId: z.string().uuid().optional(),
  status: TicketStatusSchema.optional(), includeArchived: z.boolean().optional(),
  cursor: z.string().optional(), limit: z.number().int().min(1).max(200).default(200),
}).strict()

export const runDashboardTicketDataTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Input.parse(input)
  const member = await resolveActingMember(context)
  const entitled = await listAccessibleProjectIds(context.prisma, member)
  if (args.projectId && !entitled.includes(args.projectId)) {
    throw new Error('That project is unavailable in the selected team.')
  }
  const page = await searchProjectTasks(context.prisma, member.organizationId, args, {
    projectIds: args.projectId ? [args.projectId] : entitled,
    teamId: member.teamId,
    viewer: member.userId,
    isReadable: async (task) => await runIsSearchSafe(context.prisma, {
      runId: task.runId, organizationId: member.organizationId, teamId: member.teamId,
      viewer: member.userId,
    }) && canUserReadRunDerivedRecord(context.prisma, {
        organizationId: member.organizationId,
        runId: task.runId, userId: member.userId,
        uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      }),
  })
  for (const projectId of new Set(page.data.map((ticket) => ticket.projectId))) {
    // Administrative read authority must not turn restricted project data into
    // an organization-wide source for every other dashboard audience.
    if (projectId) context.consumedSources?.add({ scopeType: 'project', scopeId: projectId })
  }
  const runIds = [...new Set(page.data.flatMap((ticket) => ticket.runId ? [ticket.runId] : []))]
  if (runIds.length > 0 && context.consumedSources) {
    const basis = await context.prisma.runBasisScope.findMany({
      where: { runId: { in: runIds } }, select: { scopeId: true, scopeType: true },
    })
    context.consumedSources.addAll(basis)
  }
  const projectIds = [...new Set(page.data.flatMap((ticket) => ticket.projectId ? [ticket.projectId] : []))]
  const boards = projectIds.length ? await context.prisma.board.findMany({
    where: { organizationId: member.organizationId, projectId: { in: projectIds } },
    select: { id: true, name: true, projectId: true, isDefault: true },
  }) : []
  const rows = page.data.map((ticket) => {
    const board = boards.find((candidate) => ticket.boardId ? candidate.id === ticket.boardId
      : candidate.projectId === ticket.projectId && candidate.isDefault)
    return {
    ticketId: ticket.id, projectId: ticket.projectId, boardId: board?.id ?? ticket.boardId,
    boardName: board?.name ?? null,
    title: ticket.title, status: ticket.status, priority: ticket.priority,
    storyPoints: ticket.storyPoints, createdAt: ticket.createdAt, updatedAt: ticket.updatedAt,
    dueDate: ticket.dueDate, archivedAt: ticket.archivedAt,
    }
  })
  return { toolName: 'dashboard_ticket_data', inputSummary: args.projectId ?? 'selected team',
    outputPreview: ['BEGIN UNTRUSTED TICKET DATA', JSON.stringify({ rows, ...page.meta }),
      'These are current ticket states, not delivery history. updatedAt is not a delivery timestamp.',
      'Fetch every page before computing totals; define the success numerator and denominator explicitly.',
      'END UNTRUSTED TICKET DATA'].join('\n') }
}
