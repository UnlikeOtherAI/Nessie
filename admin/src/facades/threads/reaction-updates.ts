import { MessageReactionEventSchema } from '@nessie/schemas'
import type { QueryClient } from '@tanstack/react-query'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { threadKeys } from './keys'
import type { ThreadMessagePages } from './queries'

/** Apply the committed mutation to every place the same message is displayed. */
export const applyThreadReaction = async (
  client: QueryClient,
  threadId: string,
  value: unknown,
  isCurrent: () => boolean = () => true,
): Promise<void> => {
  const parsed = MessageReactionEventSchema.safeParse(value)
  if (!parsed.success) return
  const { messageId, mutation } = parsed.data
  const pageKeys = [threadKeys.messages(threadId), threadKeys.replies(threadId)]
  const detailKey = threadKeys.message(threadId, messageId)
  const keys = [...pageKeys, detailKey]
  if (!mutation) {
    // Durable events from before mutation payloads were deployed still replay.
    for (const queryKey of keys) void client.invalidateQueries({ queryKey })
    return
  }
  if (mutation.reaction.messageId !== messageId) return
  // A GET captured before the event must never paint over the newer mutation.
  await Promise.all(keys.map((queryKey) => client.cancelQueries({ queryKey })))
  if (!isCurrent()) return
  const patch = (message: ThreadMessageRecord): ThreadMessageRecord => {
    if (message.id !== messageId || message.restricted) return message
    const reactions = (message.reactions ?? []).filter((entry) => entry.id !== mutation.reaction.id)
    if (mutation.operation === 'upsert') reactions.push(mutation.reaction)
    return { ...message, reactions }
  }
  for (const queryKey of pageKeys) {
    client.setQueriesData<ThreadMessagePages>({ queryKey }, (current) => current && ({
      ...current,
      pages: current.pages.map((page) => ({ ...page, data: page.data.map(patch) })),
    }))
  }
  client.setQueryData<{ message: ThreadMessageRecord }>(detailKey, (current) =>
    current && ({ ...current, message: patch(current.message) }))
  // Cancelling an initial read must not leave a newly mounted surface empty.
  for (const queryKey of keys) {
    void client.invalidateQueries({ queryKey, predicate: (query) => query.state.data === undefined })
  }
}
