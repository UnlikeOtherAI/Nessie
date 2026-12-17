import type { PrismaClient } from '@prisma/client'
import {
  listConversationSources, loadAgentDirectRoom, triggerReportThreadId,
} from '@nessie/team-admin/agent-source-conversation'

import type { RunContext } from './types.js'

/** How many sources the note names; the rest are counted. */
const NAMED_SOURCES = 5

/**
 * Which runs hear where their conversation sits: a turn or routine that reads
 * this conversation as the room does. A run confined to its own input never
 * does (docs/standards/email-trigger-replies.md forbids foreign context): an
 * automatic email reply, Sentry triage, a customer's reply, an untrusted
 * event's wake and a customer service. Nor does a delegated child, which has
 * its own brief, or a DeepWater handoff turn, whose prompt is server-authored.
 */
export const hearsConversationPlace = (
  context: Pick<RunContext, 'emailTriggerReply' | 'sentryTriageScope' | 'run'>,
  run: { isHandoffTurn: boolean; clientsReply: boolean; confined: boolean },
): boolean => !run.isHandoffTurn && !run.clientsReply && !run.confined && !context.emailTriggerReply
  && !context.sentryTriageScope && !context.run.delegationInvocationId

/**
 * What a run in an agent DM is told about where its conversation sits
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors). It
 * is a run fact after the cached prefix (`buildModelPrompt`'s
 * `conversationPlace`), never part of the person's turn, and only for a run
 * that `hearsConversationPlace`. It is read before the person's own turn opens
 * (`openRunRequestedReads`), so a project it names is assembled context.
 *
 * - The routine's own run, in the conversation of its own it reports into now,
 *   is told it was set up in another conversation of this same room, by id, so
 *   it can read what its instructions refer to. Read from the admitted trigger;
 *   a target in another room is never named, and a run left in an old
 *   conversation by a move is not told this one is its own.
 * - What reports here is said only where it helps: on the routine's own run,
 *   and on the DM person's own turn in a conversation something reports into.
 *   Names are the DM person's projection, so a run that does not read as that
 *   person (a team routine acting as the agent) hears sources by kind only. A
 *   source the person may not read is named by its kind, without an id. A
 *   named project records its scope among the run's assembled sources; the
 *   name is not used without it.
 *
 * Null outside an agent's one-person DM, and when there is nothing to say.
 */
export const conversationPlaceFacts = async (
  prisma: PrismaClient,
  context: Pick<RunContext, 'agent' | 'channel' | 'run' | 'consumedSources' | 'emailTriggerReply' | 'sentryTriageScope'>,
  input: {
    interactive: boolean
    /** The live person whose turn this is, if any. */
    requesterUserId: string | null
    /** Who the run reads as (its disclosure viewer), if a person. */
    readerUserId: string | null
    run: { isHandoffTurn: boolean; clientsReply: boolean; confined: boolean }
  },
): Promise<string | null> => {
  if (!hearsConversationPlace(context, input.run)) return null
  const room = await loadAgentDirectRoom(prisma, context.channel.id)
  if (!room || room.agentId !== context.agent.id) return null
  const trigger = context.run.triggerId && !input.interactive ? await prisma.agentTrigger.findFirst({
    where: { id: context.run.triggerId, agentId: context.agent.id },
    select: { targetChannelId: true, targetThreadId: true, reportThreadId: true },
  }) : null
  const personTurn = input.interactive && input.requesterUserId === room.personUserId
  if (!trigger && !personTurn) return null
  const named = input.readerUserId === room.personUserId

  const lines: string[] = []
  if (trigger?.targetThreadId && trigger.targetChannelId === context.channel.id
    && trigger.targetThreadId !== context.run.threadId && triggerReportThreadId(trigger) === context.run.threadId) {
    lines.push('This routine reports into this conversation of its own. It was set up in another conversation '
      + `of this DM (threadId=${trigger.targetThreadId}), which is not in your context: read it with your `
      + 'conversation tools only when your instructions refer to something said there.')
  }
  const sources = (await listConversationSources(prisma, {
    viewer: { organizationId: room.organizationId, teamId: room.teamId, userId: room.personUserId },
    threadId: context.run.threadId,
  }))?.filter((source) => source.threadId === context.run.threadId) ?? []
  if (sources.length) {
    const projects = new Map(named ? (await prisma.agentConversationBinding.findMany({
      where: { id: { in: sources.filter((source) => source.kind === 'project').map((source) => source.id) } },
      select: { id: true, projectId: true },
    })).map((row) => [row.id, row.projectId]) : [])
    const listed = sources.slice(0, NAMED_SOURCES).map((source) => {
      if (source.kind === 'project') {
        const projectId = projects.get(source.id)
        if (!named || !source.name || !projectId) return 'this project\'s tickets'
        context.consumedSources.assembled().add({ scopeType: 'project', scopeId: projectId })
        return `"${source.name}" tickets (id ${source.id})`
      }
      return named && source.name ? `"${source.name}" (id ${source.id})` : `a ${source.kind} source`
    })
    const more = sources.length > NAMED_SOURCES ? ` and ${sources.length - NAMED_SOURCES} more` : ''
    lines.push(`Reporting into this conversation: ${listed.join(', ')}${more}.`)
  }
  return lines.length ? lines.join('\n') : null
}
