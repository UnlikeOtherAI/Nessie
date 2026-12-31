import type { ManagedContextEdit } from '@deep/agent'
import { lockRecallApply, markRecallApplied, recallLedgerDbOf } from '@nessie/memory'
import { z } from 'zod'

import type { MemoryBlock } from './memory-budget.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Recalled memories in an Agent-managed working view
 * (docs/standards/working-context.md → "Recalled memories"). Each memory is a
 * group of its own whose id ends in the memory's id, so the agent's keep-list
 * names memories one by one, and a memory it kept through an edit is recorded
 * as applied. The id is the durable record: a run taken over by another
 * executor reads the same marks from its stored view.
 */

/** The text of a recalled thought is in the group, so keeping the group is using the memory. */
const APPLIES = 'memory'
/** Keeping the group records nothing: it points at a body read with `memory_read`, or is a learned entry. */
const INDEX = 'memory-index'
const MARKED = new RegExp(`^group:.*?:(${APPLIES}|${INDEX}):(.+)$`, 'su')

/** What the agent is told about these groups, where it is told how to edit its view. */
export const MEMORY_GROUPS = `A group whose id ends in :${APPLIES}:<id> or :${INDEX}:<id> is one recalled memory: `
  + 'retain only those this work still needs.'

/** The group id of one admitted group, naming the memory it holds when it holds one. */
export const memoryGroupId = (groupId: string, block: MemoryBlock | undefined): string =>
  block?.memoryId ? `${groupId}:${block.applies ? APPLIES : INDEX}:${block.memoryId}` : groupId

/** The memory a group holds, from its id; undefined for every other group. */
export const memoryOfGroup = (groupId: string): { applies: boolean; memoryId: string } | undefined => {
  const match = MARKED.exec(groupId)
  return match ? { applies: match[1] === APPLIES, memoryId: match[2]! } : undefined
}

/** The memories an accepted edit kept: a group it retained whole, or one it took an exact span of. */
export const keptMemories = (edit: ManagedContextEdit): string[] => [...new Set(edit.blocks.flatMap((block) => {
  const groupId = block.type === 'retain' ? block.id
    : block.type === 'span' && block.sourceId.startsWith('block:') ? block.sourceId.slice('block:'.length) : null
  const memory = groupId ? memoryOfGroup(groupId) : undefined
  return memory?.applies ? [memory.memoryId] : []
}))]

/**
 * Record what an accepted edit kept as applied, once per (run, thought)
 * (`markRecallApplied`). Only a recalled thought has a ledger row: a learned
 * entry that is not one is kept in the view and nothing is recorded. Best
 * effort: the edit is already durable, and a lost mark costs ranking alone.
 */
export const recordKeptMemories = async (
  prisma: ExecutionDependencies['prisma'],
  context: Pick<RunContext, 'channel' | 'consumedSources' | 'run'>,
  edit: ManagedContextEdit,
): Promise<void> => {
  const thoughtIds = keptMemories(edit).filter((id) => z.string().uuid().safeParse(id).success).sort()
  if (thoughtIds.length === 0) return
  for (const thoughtId of thoughtIds) {
    const scope = { organizationId: context.channel.organizationId, runId: context.run.id, thoughtId }
    await prisma.$transaction(async (tx) => {
      const db = recallLedgerDbOf(tx)
      await lockRecallApply(scope, db)
      await markRecallApplied({
        ...scope,
        channelId: context.channel.id,
        requesterUserId: context.consumedSources.requester()?.userId ?? null,
      }, db)
    }).catch((error: unknown) => {
      console.warn('[worker] kept memory was not recorded as applied:', error instanceof Error ? error.message : error)
    })
  }
}
