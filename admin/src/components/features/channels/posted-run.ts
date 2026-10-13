// Which run's thought process a message reopens. React-free, so the rule for
// when a message offers it is unit-testable.

import { readPostedByRunId } from '@nessie/schemas'

import type { ThreadMessageRecord } from '../../../lib/api-client'

/**
 * A run reached from a message it posted: enough to open its thought process
 * when the run is no longer live, read through the thread the message is in.
 */
export type PostedRun = { agentId: string; runId: string; threadId: string }

/**
 * The run an agent's message reopens: the one the worker recorded as having
 * posted it (`metadata.postedByRunId`, written only for a run's posts into its
 * own thread). A person's message, one written before the record existed, and
 * a read-only projection — whose dialog would offer to send a steer into a
 * conversation it cannot post to — reopen nothing.
 */
export const postedRunOf = (
  message: Pick<ThreadMessageRecord, 'agentId' | 'metadata' | 'role' | 'threadId'>,
  readOnly: boolean,
): PostedRun | null => {
  const runId = readPostedByRunId(message.metadata)
  if (readOnly || !runId || message.role !== 'assistant' || !message.agentId) return null
  return { agentId: message.agentId, runId, threadId: message.threadId }
}
