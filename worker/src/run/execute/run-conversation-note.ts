import type { PrismaClient } from '@prisma/client'
import { listConversationSources, loadAgentDirectRoom } from '@nessie/team-admin/agent-source-conversation'

import type { RunContext } from './types.js'

/** How many sources the note names; the rest are counted. */
const NAMED_SOURCES = 5

/**
 * What a run in an agent DM is told about where its conversation sits
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors). It
 * is a run fact after the cached prefix (`buildModelPrompt`'s
 * `conversationPlace`), never part of the person's turn, and handoff turns get
 * none.
 *
 * - The routine's own run, in a conversation of its own, is told it was set
 *   up in another conversation of this same room, by id, so it can read what
 *   its instructions refer to. Read from the admitted trigger; a target in
 *   another room is never named.
 * - What reports here is said only where it helps: on the routine's own run,
 *   and on the DM person's own turn in a conversation something reports into.
 *   A source the person may not read is named by its kind, without an id. A
 *   named project records its scope among the run's consumed sources; the
 *   name is not used without it.
 *
 * Null outside an agent's one-person DM, and when there is nothing to say.
 */
export const conversationPlaceFacts = async (
  prisma: PrismaClient,
  context: Pick<RunContext, 'agent' | 'channel' | 'run' | 'consumedSources'>,
  input: { interactive: boolean; requesterUserId: string | null },
): Promise<string | null> => {
  const room = await loadAgentDirectRoom(prisma, context.channel.id)
  if (!room || room.agentId !== context.agent.id) return null
  const trigger = context.run.triggerId && !input.interactive ? await prisma.agentTrigger.findFirst({
    where: { id: context.run.triggerId, agentId: context.agent.id }, select: { targetChannelId: true, targetThreadId: true },
  }) : null
  const personTurn = input.interactive && input.requesterUserId === room.personUserId
  if (!trigger && !personTurn) return null

  const lines: string[] = []
  if (trigger?.targetThreadId && trigger.targetChannelId === context.channel.id
    && trigger.targetThreadId !== context.run.threadId) {
    lines.push('This routine reports into this conversation of its own. It was set up in another conversation '
      + `of this DM (threadId=${trigger.targetThreadId}), which is not in your context: read it with your `
      + 'conversation tools only when your instructions refer to something said there.')
  }
  const sources = (await listConversationSources(prisma, {
    viewer: { organizationId: room.organizationId, teamId: room.teamId, userId: room.personUserId },
    threadId: context.run.threadId,
  }))?.filter((source) => source.threadId === context.run.threadId) ?? []
  if (sources.length) {
    const projects = new Map((await prisma.agentConversationBinding.findMany({
      where: { id: { in: sources.filter((source) => source.kind === 'project').map((source) => source.id) } },
      select: { id: true, projectId: true },
    })).map((row) => [row.id, row.projectId]))
    const named = sources.slice(0, NAMED_SOURCES).map((source) => {
      if (source.kind === 'project') {
        const projectId = projects.get(source.id)
        if (!source.name || !projectId) return 'this project\'s tickets'
        context.consumedSources.add({ scopeType: 'project', scopeId: projectId })
        return `"${source.name}" tickets (id ${source.id})`
      }
      return source.name ? `"${source.name}" (id ${source.id})` : `a ${source.kind} source`
    })
    const more = sources.length > NAMED_SOURCES ? ` and ${sources.length - NAMED_SOURCES} more` : ''
    lines.push(`Reporting into this conversation: ${named.join(', ')}${more}.`)
  }
  return lines.length ? lines.join('\n') : null
}
