import { MessageReactionEventSchema } from '@nessie/schemas'
import type { Query, QueryClient } from '@tanstack/react-query'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { threadKeys } from './keys'
import type { ThreadMessagePages } from './queries'

/**
 * Reads to restart once the events being applied have all been applied.
 *
 * A thread stream replays its retained reactions on every connect, so opening a
 * conversation applies dozens of them back to back. Restarting a read per event
 * sent one request per event — fifty-four for one conversation — and the server
 * answered them in turn while the feed waited on the last.
 */
const pendingRestarts = new WeakMap<QueryClient, Set<string>>()

const restartAfterBurst = (client: QueryClient, queries: Query[]): void => {
  if (queries.length === 0) return
  let hashes = pendingRestarts.get(client)
  if (!hashes) {
    const scheduled = new Set<string>()
    hashes = scheduled
    pendingRestarts.set(client, scheduled)
    setTimeout(() => {
      pendingRestarts.delete(client)
      void client.invalidateQueries({ predicate: (query) => scheduled.has(query.queryHash) })
    }, 0)
  }
  for (const query of queries) hashes.add(query.queryHash)
}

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
  const matching = (): Query[] => keys.flatMap((queryKey) => client.getQueryCache().findAll({ queryKey }))
  if (!mutation) {
    // Durable events from before mutation payloads were deployed still replay.
    restartAfterBurst(client, matching())
    return
  }
  if (mutation.reaction.messageId !== messageId) return
  // A first read has nothing an older response could paint over, and cancelling
  // it would leave the feed with neither content nor a read in flight. Let it
  // land; the mutation is then applied to what it returned.
  await Promise.all(matching()
    .filter((query) => query.state.fetchStatus === 'fetching' && query.state.data === undefined)
    .map((query) => query.promise?.then(() => undefined, () => undefined)))
  if (!isCurrent()) return
  // A post-send refresh may be the only read that can replace an optimistic
  // row. Remember it before cancellation, even when older pages are cached.
  const fetching = new Set(matching()
    .filter((query) => query.state.fetchStatus === 'fetching').map((query) => query.queryHash))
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
  // Restart cancelled reads and fetch missing targets through the authorized
  // endpoint. The reaction itself never supplies or unhides message content.
  restartAfterBurst(client, matching().filter((query) => {
    if (fetching.has(query.queryHash) || query.state.data === undefined) return true
    const data = query.state.data as ThreadMessagePages | { message: ThreadMessageRecord }
    return 'pages' in data
      ? !data.pages.some((page) => page.data.some((message) => message.id === messageId))
      : data.message.id !== messageId
  }))
}
