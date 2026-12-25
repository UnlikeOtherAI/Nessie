import { AgentCardMessageMetadataSchema } from '@nessie/schemas'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'
import { type FeedItem, transcriptTime } from './channel-feed'

// A durable post can arrive over WebSocket before stream.done. An intermediate
// card from this run only retires its own preview, never the whole run.
export const pendingFeedRuns = (items: FeedItem[], runs: PendingStreamMessage[]) => {
  if (!runs.length) return runs
  const finished = new Set<string>()
  const cards = new Set<string>()
  for (const item of items) {
    if (item.kind !== 'message' || item.message.role !== 'assistant') continue
    const metadata = item.message.metadata
    if (metadata?.replyStartedAt && typeof metadata.postedByRunId === 'string') finished.add(metadata.postedByRunId)
    if (!metadata?.agentCard) continue
    const card = AgentCardMessageMetadataSchema.shape.agentCard.safeParse(metadata.agentCard)
    if (card.success) cards.add(card.data.cardId)
  }
  if (!cards.size && !finished.size) return runs
  return runs.filter((run) => !finished.has(run.runId)).map((run) =>
    run.cardPreviews?.some((event) => cards.has(event.cardId))
      ? { ...run, cardPreviews: run.cardPreviews.filter((event) => !cards.has(event.cardId)) } : run)
}

type TranscriptItem = FeedItem | { kind: 'stream'; entry: PendingStreamMessage }

export const withLiveReplies = (items: FeedItem[], runs: PendingStreamMessage[]): TranscriptItem[] => {
  const replies = runs.filter((run) => run.content)
  if (!replies.length) return items
  const result: TranscriptItem[] = [...items]
  for (const entry of replies) {
    const time = Date.parse(entry.replyStartedAt ?? '')
    let index = result.length
    while (index > 0) {
      const item = result[index - 1]!
      if (item.kind !== 'date') {
        const stamp = item.kind === 'message' ? transcriptTime(item.message) : item.entry.replyStartedAt
        if (!stamp || !(Date.parse(stamp) > time)) break
      }
      index--
    }
    result.splice(index, 0, { kind: 'stream', entry })
  }
  return result
}
