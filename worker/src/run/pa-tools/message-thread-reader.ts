import type { Prisma } from '@prisma/client'
import type { MessageThreadAdmission } from '@nessie/retrieval'
import {
  messageThreadAdmissionWhere,
  resolveMessageThreadAdmission,
  type MessageThreadReader,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveAccessibleChannelIds, resolveActingMember, resolveEffectiveUserId } from './access.js'

/**
 * Who a run reads conversations as, for `message_history` and the message
 * searches (`message_search`, `team_search`, `authored_message_search`). Which
 * threads that reader may read is the one thread rule in `@nessie/team-admin`
 * (`resolveMessageThreadAdmission`); this module only says who is reading.
 *
 * A person is behind the run when it carries one (`resolveEffectiveUserId`):
 * a live requester, the Personal Assistant acting for its owner, or a private
 * trigger's fire, interactive or not. A private trigger's runs act as their
 * owner (docs/standards/trigger-visibility.md, "Who its automatic runs act
 * as"), as every other read resolves its principal, so `run.interactive` is
 * not asked here. The run reads as that person, with their live membership,
 * and a room's own thread is read through the run's own agent. Otherwise
 * nobody is behind it (a team-wide schedule, an event trigger, ticket work),
 * and it acts as the agent inside its page reach (`resolveAccessibleChannelIds`).
 */
export const resolveRunThreadReader = async (
  context: BuiltinToolRuntimeContext,
  /** The caller's room confinement, when it has one; a run with nobody behind it always has its page reach. */
  reach?: readonly string[],
): Promise<MessageThreadReader> => {
  if (!resolveEffectiveUserId(context)) {
    return { kind: 'agent', agentId: context.agentId, reach: reach ?? await resolveAccessibleChannelIds(context) }
  }
  const member = await resolveActingMember(context)
  return {
    kind: 'person', actor: member.actorContext, userId: member.userId,
    organizationId: member.organizationId, teamId: member.teamId, runAgentId: context.agentId,
    ...(reach ? { reach } : {}),
  }
}

/** Who the run reads as, as a key that seals its cursors: the person behind it, or the agent itself. */
export const runReaderKey = (context: Pick<BuiltinToolRuntimeContext, 'actorContext' | 'agentId'>): string => {
  const userId = resolveEffectiveUserId(context)
  return userId ? `person:${userId}` : `agent:${context.agentId}`
}

/** The threads a run's search may return, inside the tool's own reach. */
export const resolveRunMessageThreads = async (
  context: BuiltinToolRuntimeContext,
  reach: readonly string[],
): Promise<MessageThreadAdmission> =>
  resolveMessageThreadAdmission(context.prisma, await resolveRunThreadReader(context, reach))

const THREAD_SELECT = {
  id: true, channelId: true, agentId: true, agent: { select: { visibility: true } },
} as const

export type ReadableThread = Prisma.ThreadGetPayload<{ select: typeof THREAD_SELECT }>

/** The threads matching `where` that the reader may read: `message_history`'s thread and page reads. */
export const readableThreads = async (
  context: BuiltinToolRuntimeContext,
  reader: MessageThreadReader,
  where: Prisma.ThreadWhereInput,
): Promise<ReadableThread[]> => {
  const admission = await resolveMessageThreadAdmission(context.prisma, reader, { within: where })
  return context.prisma.thread.findMany({
    where: { AND: [where, messageThreadAdmissionWhere(admission)] },
    select: THREAD_SELECT,
  })
}

/**
 * The private agents among these threads. Reading one's conversation stamps
 * `agent:<id>`, which names only its owner, so the answer stays theirs.
 */
export const privateAgentIdsOf = (threads: readonly ReadableThread[]): string[] => [...new Set(threads.flatMap(
  (thread) => thread.agentId && thread.agent?.visibility === 'private' ? [thread.agentId] : [],
))]
