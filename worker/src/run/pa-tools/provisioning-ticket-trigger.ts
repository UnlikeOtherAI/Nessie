import { projectSetupTools } from '@nessie/team-admin'
import { TicketChangedStoredConfigSchema, type AgentTriggerRecord } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { ActingMember } from './access.js'
import { recordProjectRead } from './ticket-context.js'
import { formatBoardMarkdownLink } from './tool-output.js'

const PROVIDER_NAMES: Record<string, string> = { github: 'GitHub', jira: 'Jira', linear: 'Linear', trello: 'Trello' }

/**
 * A mirrored project's line: a ticket moved on the connected board never
 * starts work here (docs/plans/2026-09-23-ticket-driven-agents/triggers.md →
 * "Board watchers"), so a trigger set up on such a board says so, and says
 * what the connected board's own changes can still do. Null when nothing is
 * mirrored.
 */
export const describeMirroredSources = (
  sources: readonly { name: string; provider: string }[],
  includeSourceEvents: boolean,
): string | null => {
  if (sources.length === 0) return null
  const named = sources.map((source) => `${PROVIDER_NAMES[source.provider] ?? source.provider} "${source.name}"`)
  return `This project mirrors ${named.join(', ')}: a ticket moved there never starts work; only a person `
    + 'moving it on this board does. '
    + (includeSourceEvents
      ? 'Its own changes wake live work, and reach the agent marked untrusted.'
      : 'Its own changes wake nothing unless the trigger includes source events.')
}

/**
 * The board tools a ticket trigger's agent needs to do anything with a wake:
 * read the ticket, comment on it, move it. Board tools are off unless the
 * agent's policy says true, and a `ticket.work` run is lent only those its
 * policy grants, so a trigger whose agent lacks them wakes an agent that can
 * do nothing — said at once, with the verb that fixes it.
 */
const describeMissingTicketTools = (agentName: string, missing: string[]): string | null => {
  return missing.length === 0
    ? null
    : `${agentName} cannot use ${missing.join(', ')} yet, so a wake would give it no way to work the ticket: `
      + `set ${missing.length === 1 ? 'it' : 'them'} true with agent_tool_access_set before a ticket is moved.`
}

/**
 * What a `ticket_changed` trigger resolved to, said back after
 * `agent_trigger_create` or `agent_trigger_update`: the board as a link, and
 * the start-work and end columns it stored by id, by name and category. A
 * person or the Designer named them by name or category; this is where they
 * see which columns those words became. A column has no page of its own, so
 * it is named on its board, with the columnId a later edit may take.
 *
 * The acting member is an organisation owner (both tools require it), so the
 * board and its columns are theirs to read; the names still stamp the
 * project, as `ticket_board_read` stamps them.
 */
export const describeTicketTriggerScope = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  trigger: AgentTriggerRecord,
): Promise<string[]> => {
  if (trigger.type !== 'ticket_changed') return []
  const parsed = TicketChangedStoredConfigSchema.safeParse(trigger.config)
  if (!parsed.success) return []
  const config = parsed.data
  const board = await context.prisma.board.findFirst({
    where: { id: config.boardId, organizationId: member.organizationId },
    select: {
      columns: { orderBy: { position: 'asc' }, select: { category: true, id: true, name: true } },
      id: true,
      name: true,
      projectId: true,
      taskTypes: { select: { id: true, name: true } },
    },
  })
  if (!board) return []
  recordProjectRead(context, member, board.projectId)
  const mirrored = describeMirroredSources(
    await context.prisma.boardSource.findMany({
      where: { organizationId: member.organizationId, projectId: board.projectId },
      orderBy: { name: 'asc' },
      select: { name: true, provider: true },
    }),
    config.follow.includeSourceEvents,
  )
  const agent = trigger.agentId
    ? await context.prisma.agent.findUnique({
        where: { id: trigger.agentId },
        select: { name: true, toolPolicy: true },
      })
    : null
  const missingTools = agent ? describeMissingTicketTools(agent.name,
    (await projectSetupTools(context.prisma, member.organizationId, agent.toolPolicy)).missingTools) : null
  const column = (candidate: { category: string; id: string; name: string }) =>
    `${candidate.name} (${candidate.category}, columnId=${candidate.id})`
  const pickup = board.columns.filter((candidate) => config.pickup?.columnIds.includes(candidate.id))
  const ends = board.columns.filter((candidate) =>
    config.endOn.some((end) => ('id' in end ? end.id === candidate.id : end.category === candidate.category)))
  return [
    config.admission === 'manual'
      ? `On ${formatBoardMarkdownLink(board)}, only a board editor confirming Run now on an assigned ticket `
        + 'starts work. Saving and moving tickets start nothing. Epics are excluded.'
      : config.admission === 'assignment_and_column'
      ? `On ${formatBoardMarkdownLink(board)}, board editors must both assign the ticket to ${agent?.name ?? 'the agent'} `
        + `and place it in ${pickup.map(column).join(' or ')}. Either order works. Epics are excluded.`
      : pickup.length > 0
      ? `Starts work when a person who can edit ${formatBoardMarkdownLink(board)} moves a ticket into `
        + `${pickup.map(column).join(' or ')}`
        + (config.pickup?.assignOnPickup ? ', and assigns an unassigned ticket to the agent' : '')
      : `Board: ${formatBoardMarkdownLink(board)}`,
    ...(config.admission !== 'assignment_and_column' && config.onAssignment
      ? [`Also starts when a board editor assigns a ticket to ${agent?.name ?? 'the agent'}`] : []),
    ...(config.typeIds.length > 0
      ? [`Ticket types: ${board.taskTypes.filter((type) => config.typeIds.includes(type.id)).map((type) => type.name).join(', ')}`]
      : []),
    `Ends the work in ${ends.length > 0 ? ends.map(column).join(', ') : 'no column on this board'}`,
    `Wakes the agent on: ${config.follow.kinds.join(', ')}`
    + (config.follow.includeSourceEvents ? ' (the connected board\'s own changes too)' : ''),
    ...(mirrored ? [mirrored] : []),
    ...(missingTools ? [missingTools] : []),
  ]
}
