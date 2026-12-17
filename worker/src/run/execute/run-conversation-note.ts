import type { PrismaClient } from '@prisma/client'
import { listConversationSources, loadAgentDirectRoom } from '@nessie/team-admin/agent-source-conversation'

import type { RunContext } from './types.js'

/** How many sources the note names; the rest are counted. */
const NAMED_SOURCES = 5

/**
 * What a run in an agent DM is told about where its conversation sits
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors):
 *
 * - A routine that reports into a conversation of its own was set up somewhere
 *   else, whose words are not in this context; it is given that
 *   conversation's id so it can read it when its instructions refer to it.
 * - A conversation that routines report into names them, so a person asking
 *   "what posts here?" or "move this" is answered from facts.
 *
 * Null outside an agent's one-person DM, and when there is nothing to say. It
 * is appended to the run's own prompt, the last message, so the cached prefix
 * before it stays the same.
 */
export const conversationRoutingNote = async (
  prisma: PrismaClient,
  context: Pick<RunContext, 'agent' | 'channel' | 'run'>,
): Promise<string | null> => {
  const room = await loadAgentDirectRoom(prisma, context.channel.id)
  if (!room || room.agentId !== context.agent.id) return null
  const lines: string[] = []
  const trigger = context.run.triggerId ? await prisma.agentTrigger.findUnique({
    where: { id: context.run.triggerId }, select: { targetThreadId: true },
  }) : null
  if (trigger?.targetThreadId && trigger.targetThreadId !== context.run.threadId) {
    lines.push('This routine reports into this conversation of its own. It was set up in another conversation '
      + `(threadId=${trigger.targetThreadId}), which is not in your context: read it with your conversation tools `
      + 'only when your instructions refer to something said there.')
  }
  const sources = (await listConversationSources(prisma, {
    viewer: { organizationId: room.organizationId, teamId: room.teamId, userId: room.personUserId },
    threadId: context.run.threadId,
  }))?.filter((source) => source.threadId === context.run.threadId) ?? []
  if (sources.length) {
    const named = sources.slice(0, NAMED_SOURCES).map((source) =>
      `${source.name ? `"${source.name}"` : `a ${source.kind} source`} (id ${source.id})`)
    const more = sources.length > NAMED_SOURCES ? ` and ${sources.length - NAMED_SOURCES} more` : ''
    lines.push(`Reporting into this conversation: ${named.join(', ')}${more}.`)
  }
  return lines.length ? lines.join('\n') : null
}
