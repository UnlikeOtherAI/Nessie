// The thought-process dialog's timeline: the run's thinking, the messages it
// read where it read them, and the viewer's thought steers it has not read yet.
// React-free so its ordering rules are unit-testable.

import type { RunSteeringDropReason, RunSteeringInputView } from '../../../facades/runs/steering'
import type { ThinkingBlock, ThinkingLogEntry } from '../../../facades/threads/thinking'

/** A thought steer this dialog sent that the server has not listed, or one the run was too late for. */
export type LocalSteer = { content: string; createdAt: string; id: string; refused: boolean }

/**
 * Where an unread steer stands: waiting for the run's next step, dropped with
 * the reason the run ended first, or refused because it had already stopped.
 */
export type SteerOutcome = 'waiting' | RunSteeringDropReason | 'not_steerable'

type UnreadSteer = {
  content: string; createdAt: string; id: string; outcome: SteerOutcome; sentToChatAt: string | null
}

export type ThoughtTimelineItem =
  | { block: ThinkingBlock; kind: 'thought'; key: string }
  // A message the run read, where it read it: a chat message (`messageId`) or
  // a thought steer. `content` is null until the full log has been read.
  | { authorAgentId: string | null; authorUserId: string | null; content: string | null; key: string
      kind: 'read'; messageId: string | null }
  | { content: string; id: string; key: string; kind: 'steer'; outcome: SteerOutcome; sentToChatAt: string | null }

/**
 * The blocks in order, each `message` block as the person's row it stands for
 * — its words, author and pointer come from the full log's entry, never from
 * the block — followed by the steers the run has not read, oldest first. A
 * taken steer is its `message` row and nothing more; a steer this dialog sent
 * is drawn until the server lists it.
 */
export const toThoughtTimeline = (input: {
  blocks: readonly ThinkingBlock[]
  inputs: readonly RunSteeringInputView[]
  local: readonly LocalSteer[]
  logEntries: readonly ThinkingLogEntry[]
}): ThoughtTimelineItem[] => {
  const read = new Map(input.logEntries.flatMap((entry) => (entry.kind === 'message' ? [[entry.id, entry] as const] : [])))
  const timeline = input.blocks.map((block): ThoughtTimelineItem => {
    if (block.kind !== 'message') return { block, key: block.key, kind: 'thought' }
    const entry = block.chunkId ? read.get(block.chunkId) : undefined
    return {
      authorUserId: entry?.authorUserId ?? null,
      authorAgentId: entry?.authorAgentId ?? null,
      content: entry?.content ?? null,
      key: block.key,
      kind: 'read',
      messageId: entry?.messageId ?? null,
    }
  })
  const listed = new Set(input.inputs.map((steer) => steer.id))
  const unread: UnreadSteer[] = [
    ...input.inputs.flatMap((steer): UnreadSteer[] => steer.state === 'taken' ? [] : [{
      content: steer.content,
      createdAt: steer.createdAt,
      id: steer.id,
      outcome: steer.state === 'waiting' ? 'waiting' : steer.dropReason ?? 'finished',
      sentToChatAt: steer.sentToChatAt ?? null,
    }]),
    ...input.local.flatMap((steer): UnreadSteer[] => listed.has(steer.id) ? [] : [{
      content: steer.content,
      createdAt: steer.createdAt,
      id: steer.id,
      outcome: steer.refused ? 'not_steerable' : 'waiting',
      sentToChatAt: null,
    }]),
  ].sort((left, right) => left.createdAt.localeCompare(right.createdAt))
  return [
    ...timeline,
    ...unread.map((steer): ThoughtTimelineItem => ({
      content: steer.content, id: steer.id, key: `steer-${steer.id}`, kind: 'steer', outcome: steer.outcome,
      sentToChatAt: steer.sentToChatAt,
    })),
  ]
}
