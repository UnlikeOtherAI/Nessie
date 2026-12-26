import { ticketLinesFor } from './ticket-display.js'
import {
  listAccessibleProjectIds,
  listTicketRecipients,
  listUnmappedTicketPeople,
  searchProjectTasks,
  searchRemoteTickets,
} from '@nessie/team-admin'
import { canUserReadRunDerivedRecord, runIsSearchSafe } from '@nessie/runtime'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember, type ActingMember } from './access.js'
import {
  IdSchema,
  PrioritySchema,
  TicketStatusSchema,
  projectFor,
  recordProjectRead,
  result,
} from './ticket-context.js'
import { postTicketListCard, presentedTicketListNote } from './ticket-list-card.js'

/**
 * Finding tickets, and the people who hold them.
 *
 * Separate from `tickets.ts` for the reason `project-task-search.ts` is
 * separate from `project-tasks.ts`: that file is the ticket lifecycle, and
 * this one has to understand people the lifecycle never mentions — the
 * provider users a mirrored ticket names that Nessie has no account for.
 */

/**
 * The same project authority as the human Search route, resolved to a concrete list.
 *
 * A task result always names the board it opens, so projectless and personal
 * cross-project rows stay out of both the human and assistant searches.
 */
const searchableProjectIds = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  projectId?: string,
): Promise<string[]> => {
  if (context.agentKind === 'shared') {
    const boundProjectId = context.channel.projectId
    if (!boundProjectId) throw new Error('Search requires a bound project channel.')
    if (projectId && projectId !== boundProjectId) {
      throw new Error('This project agent can only search tickets in its own project.')
    }
    await projectFor(context, member, boundProjectId)
    return [boundProjectId]
  }
  if (projectId) {
    await projectFor(context, member, projectId)
    return [projectId]
  }
  // Every project of the run's team for an organisation owner or admin, their
  // own projects of it for anybody else.
  return listAccessibleProjectIds(context.prisma, member)
}

const SearchInput = z.object({
  text: z.string().optional(),
  projectId: IdSchema.optional(),
  boardId: IdSchema.optional(),
  status: TicketStatusSchema.optional(),
  priority: PrioritySchema.optional(),
  assigneeUserId: IdSchema.optional(),
  unmappedAssignee: z.string().min(1).optional(),
  unassigned: z.boolean().optional(),
  /** What the tickets are: a board's typeId, or `none` for untyped. */
  typeId: z.union([IdSchema, z.literal('none')]).optional(),
  isEpic: z.boolean().optional(),
  /** An epic's own tickets, or `none` for tickets in no epic. */
  parentTicketId: z.union([IdSchema, z.literal('none')]).optional(),
  includeArchived: z.boolean().optional(),
  limit: z.number().int().positive().optional(),
  present: z.boolean().optional(),
})

/**
 * The person's ticket list as the run's member reads it. `text` is the shared
 * ticket matcher's (`listTicketTextMatches`, the words the shared search
 * ranks), admitted inside its own query; the filters, the keyset order, the
 * shared agent's own-project confinement and the lines below are this tool's.
 */
export const runTicketSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { present, ...args } = SearchInput.parse(input)
  const member = await resolveActingMember(context)
  const { parentTicketId, ...filters } = args

  const projectIds = await searchableProjectIds(context, member, args.projectId)
  const admitted = new Set(projectIds)
  const page = await searchProjectTasks(
    context.prisma,
    member.organizationId,
    { ...filters, ...(parentTicketId ? { parentTaskId: parentTicketId } : {}) },
    {
      projectIds,
      ...(context.agentKind === 'shared' ? { boardProjectId: projectIds[0]! } : {}),
      teamId: member.teamId,
      viewer: member.userId,
      textMode: 'any',
      isReadable: async (task) => (
        // Hydration follows the keyset query. A ticket could have moved in between.
        task.projectId !== null && admitted.has(task.projectId)
        && await runIsSearchSafe(context.prisma, {
          runId: task.runId, organizationId: member.organizationId, teamId: member.teamId,
          viewer: member.userId,
        })
        && canUserReadRunDerivedRecord(context.prisma, {
          organizationId: member.organizationId,
          runId: task.runId,
          uoaIdentity: context.actorContext.actionContext.uoaIdentity,
          userId: member.userId,
        })
      ),
    },
  )
  const tickets = page.data

  // A search crosses projects, so the basis is every project it actually
  // answered from — not the one project a caller happened to name.
  for (const projectId of new Set(tickets.map((ticket) => ticket.projectId))) {
    if (projectId) recordProjectRead(context, member, projectId)
  }

  const summary = Object.entries(args)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ') || 'everything'
  const output = tickets.length
    ? `Tickets (${tickets.length})\n${(await ticketLinesFor(context, member, tickets)).join('\n')}`
    : 'No tickets matched.'
  const completeOutput = page.meta.hasMore
    ? `${output}\n\nThe search needs a narrower query before it can finish.`
    : output
  const presented = present && tickets.length ? await postTicketListCard(context, tickets) : null
  return result(
    'ticket_search',
    presented ? `${summary} (presented)` : summary,
    presented ? `${completeOutput}${presentedTicketListNote(presented.shown)}` : completeOutput,
  )
}

const PeopleInput = z.object({ projectId: IdSchema.optional() })

export const runTicketPeopleReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = PeopleInput.parse(input)
  const member = await resolveActingMember(context)
  if (args.projectId) {
    await projectFor(context, member, args.projectId)
    recordProjectRead(context, member, args.projectId)
  }

  let unmappedProjectIds: string[]
  if (context.agentKind === 'shared') {
    if (context.channel.projectId) {
      if (args.projectId && args.projectId !== context.channel.projectId) {
        throw new Error('This project agent can only inspect people in its own project.')
      }
      await projectFor(context, member, context.channel.projectId)
      unmappedProjectIds = [context.channel.projectId]
    } else {
      unmappedProjectIds = []
    }
  } else {
    unmappedProjectIds = args.projectId
      ? [args.projectId]
      : await listAccessibleProjectIds(context.prisma, member)
  }

  const contributingProjects = new Set<string>()
  const [people, unmapped] = await Promise.all([
    listTicketRecipients(context.prisma, { organizationId: member.organizationId, teamId: member.teamId,
      projectId: args.projectId, uoaIdentity: member.actorContext.actionContext.uoaIdentity },
    { assuranceResolver: context.uoaAssuranceResolver }),
    listUnmappedTicketPeople(context.prisma, member.organizationId, {
      onProject: (projectId) => contributingProjects.add(projectId),
      projectIds: unmappedProjectIds,
    }),
  ])
  for (const projectId of contributingProjects) {
    recordProjectRead(context, member, projectId)
  }

  const lines = [
    `In Nessie (${people.length})`,
    ...people.map((person) => `- ${person.displayName} | assigneeUserId=${person.id}`),
    `Not in Nessie (${unmapped.length})`,
    // Named as what they are: a provider's own user, with no account here. The
    // remedy is the same one the board card offers.
    ...unmapped.map(
      (person) =>
        `- ${person.displayName} | ${person.provider} user, no Nessie account` +
        ` | unmappedAssignee=${person.externalUserId ?? person.displayName}` +
        ` | tickets=${person.ticketCount}`,
    ),
  ]
  if (unmapped.length > 0) {
    lines.push(
      'Link a provider user to a colleague in Settings → Sources → People;' +
        ' until then they can only be searched with unmappedAssignee.',
    )
  }
  return result(
    'ticket_people_read',
    args.projectId ? `projectId=${args.projectId}` : 'organisation',
    lines.join('\n'),
  )
}

const RemoteInput = z.object({
  text: z.string().min(1),
  projectId: IdSchema.optional(),
  limit: z.number().int().positive().optional(),
})

/**
 * Ask the connected providers directly, for work Nessie has not mirrored.
 *
 * The mirror is still where a board's tickets come from, and everything this
 * returns is read-only: an item outside the sync window or newer than the last
 * sweep can be *found* here, but acting on it goes through the ticket tools
 * once the sync has it. Saying which items are already mirrored is what makes
 * that difference usable rather than confusing.
 */
export const runTicketSearchRemoteTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = RemoteInput.parse(input)
  const member = await resolveActingMember(context)
  if (!context.boardSourceEncryptionSecret) {
    throw new Error('This deployment cannot read source credentials, so I cannot search them.')
  }

  const projectIds = await searchableProjectIds(context, member, args.projectId)
  if (projectIds.length === 0) {
    return result(
      'ticket_search_remote',
      `text=${args.text}`,
      'You have no projects with a connected Jira, Linear, Trello or GitHub source.',
    )
  }

  const outcome = await searchRemoteTickets(context.prisma, {
    humanAuthority: context.humanAuthorityAdmission,
    organizationId: member.organizationId,
    projectIds,
    text: args.text,
    ...(args.limit === undefined ? {} : { limit: args.limit }),
    encryptionSecret: context.boardSourceEncryptionSecret,
  })

  // The basis is every project a match actually came from — a remote item is
  // still that project's work, and the reply quoting it is that project's read.
  for (const projectId of new Set(outcome.matches.map((match) => match.projectId))) {
    recordProjectRead(context, member, projectId)
  }

  const lines = outcome.matches.length
    ? [
        `Provider results (${outcome.matches.length})`,
        ...outcome.matches.map((match) =>
          [
            `- ${match.externalKey} ${match.title} | ${match.provider}: ${match.sourceName}`,
            `  state=${match.stateName} assignee=${match.assigneeDisplayName ?? 'unassigned'}` +
              ` updated=${match.updatedAt}`,
            match.taskId
              ? `  mirrored in Nessie as ticketId=${match.taskId}`
              : `  not mirrored in Nessie; open it at ${match.externalUrl}`,
          ].join('\n'),
        ),
      ]
    : ['No provider results.']

  // A partial answer must never read as a complete one.
  if (outcome.unavailable.length > 0) {
    lines.push(
      `Could not ask ${outcome.unavailable.length} source(s):`,
      ...outcome.unavailable.map((source) => `- ${source.sourceName}: ${source.reason}`),
    )
  }
  return result('ticket_search_remote', `text=${args.text}`, lines.join('\n'))
}
