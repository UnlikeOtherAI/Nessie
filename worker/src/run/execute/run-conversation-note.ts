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
 * - What reports here is said only where it helps, in the order every reader
 *   of it uses (`listConversationSources`): on the routine's own run,
 *   and on the DM person's own turn in a conversation something reports into.
 *   Names are the DM person's projection, so a run that does not read as that
 *   person (a team routine acting as the agent) hears sources by kind only. A
 *   source the person may not read is named by its kind, without an id. A
 *   named project records its scope among the run's assembled sources; the
 *   name is not used without it.
 * - On the person's own turn, where something reports here and the run holds
 *   `agent_conversation_move`, the note says that tool moves it. Whether they
 *   asked is the model's judgement.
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
    /** `agent_conversation_move` survived toolset assembly for this run. */
    hasMoveTool: boolean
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

  const setUpIn = trigger?.targetThreadId && trigger.targetChannelId === context.channel.id
    && trigger.targetThreadId !== context.run.threadId && triggerReportThreadId(trigger) === context.run.threadId
    ? trigger.targetThreadId : null
  const sources = (await listConversationSources(prisma, {
    viewer: { organizationId: room.organizationId, teamId: room.teamId, userId: room.personUserId },
    threadId: context.run.threadId,
  }))?.filter((source) => source.threadId === context.run.threadId) ?? []
  const listed = sources.slice(0, NAMED_SOURCES).map((source): string => {
    if (source.kind === 'project') {
      if (!named || !source.name || !source.projectId) return 'this project\'s tickets'
      context.consumedSources.assembled().add({ scopeType: 'project', scopeId: source.projectId })
      return `"${source.name}" tickets (id ${source.id})`
    }
    return named && source.name ? `"${source.name}" (id ${source.id})` : `a ${source.kind} source`
  })
  return conversationPlaceNote({
    setUpIn,
    listed,
    more: Math.max(0, sources.length - NAMED_SOURCES),
    // Only the person can ask for a move, and only where the tool survived toolset assembly.
    offerMove: personTurn && input.hasMoveTool,
  })
}

/**
 * The note's words, from facts already read: where a routine was set up,
 * what reports here (already named or kinded for this reader), and, on the
 * person's own turn, the tool that moves it. No message content reaches it,
 * and whether the person asked for a move stays the model's judgement.
 */
export const conversationPlaceNote = (facts: {
  setUpIn: string | null
  listed: readonly string[]
  more: number
  offerMove: boolean
}): string | null => {
  const lines: string[] = []
  if (facts.setUpIn) {
    lines.push('This routine reports into this conversation of its own. It was set up in another conversation '
      + `of this DM (threadId=${facts.setUpIn}), which is not in your context: read it with your `
      + 'conversation tools only when your instructions refer to something said there.')
  }
  if (facts.listed.length) {
    const more = facts.more > 0 ? ` and ${facts.more} more` : ''
    lines.push(`Reporting into this conversation: ${facts.listed.join(', ')}${more}.`)
    if (facts.offerMove) {
      lines.push('If the person asks for these updates to arrive somewhere else, agent_conversation_move moves '
        + 'them to a new or another conversation of this DM; asked to post here, they stay.')
    }
  }
  return lines.length ? lines.join('\n') : null
}
