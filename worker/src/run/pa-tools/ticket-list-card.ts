import type { Prisma } from '@prisma/client'
import type { ProjectTaskRecord } from '@nessie/team-admin'
import {
  TASK_LIST_PRESENTATION_MAX_TASKS,
  TASK_LIST_PRESENTATION_SCHEMA_VERSION,
  TaskListPresentationMessageMetadataSchema,
} from '@nessie/schemas'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/**
 * The message's text: the same list in words, for search, notifications, other
 * clients and the agent's own transcript. The feed renders the card instead.
 */
export const renderTicketListPlainText = (tickets: readonly ProjectTaskRecord[]): string =>
  [
    `Tickets (${tickets.length})`,
    ...tickets.map((ticket) => `- ${ticket.title ?? 'Untitled'} (${ticket.priority})`),
  ].join('\n')

/**
 * Post the tickets a `ticket_list` or `ticket_search` call just read into the
 * conversation as a ticket list card.
 *
 * The message holds their ids only (`taskListPresentation`); every reader's
 * card reads them back through their own access. The ids come from the rows the
 * call returned, in its order — never from the model — so a card cannot show a
 * ticket the tool did not find. The write path is `postWebSearchCard`'s: one
 * ordinary assistant message, the same reply bookkeeping, the same publish.
 */
export const postTicketListCard = async (
  context: BuiltinToolRuntimeContext,
  tickets: readonly ProjectTaskRecord[],
): Promise<{ messageId: string; shown: number }> => {
  const runContext = context.runContext
  if (!runContext) throw new Error('Unable to resolve the current conversation.')

  const shown = tickets.slice(0, TASK_LIST_PRESENTATION_MAX_TASKS)
  const content = renderTicketListPlainText(shown)
  const message = await createAgentMessage(context.prisma, runContext, {
    agentId: context.agentId,
    content,
    metadata: TaskListPresentationMessageMetadataSchema.parse({
      taskListPresentation: {
        schemaVersion: TASK_LIST_PRESENTATION_SCHEMA_VERSION,
        taskIds: shown.map((ticket) => ticket.id),
      },
    }) as unknown as Prisma.InputJsonValue,
    role: 'assistant',
    threadId: context.run.threadId,
    ...(runContext.replyRootMessageId ? { rootMessageId: runContext.replyRootMessageId } : {}),
  })

  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, message.createdAt)
    : undefined
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: message.content,
    messageId: message.id,
    role: 'assistant',
    ...(message.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })

  return { messageId: message.id, shown: shown.length }
}

/** What the model is told after presenting, appended to the tool's own listing. */
export const presentedTicketListNote = (shown: number): string =>
  `\n\nPosted ${shown === 1 ? 'this ticket' : `these ${shown} tickets`} to the conversation as a `
  + 'ticket list the person can page through and open. Do not repeat the list back to them; '
  + 'say what it means.'
