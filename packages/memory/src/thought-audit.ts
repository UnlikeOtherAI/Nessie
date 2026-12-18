import type { SaveVerdict } from './save-check.js'

/**
 * A memory's own history: who did what to it, oldest first, beside the memory
 * and never in it. No recall, search or memory page reads these rows, and a
 * corrected memory starts without them. Ids, codes and numbers only.
 */

type Queryable = { query: (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[] }> }

export const auditThought = async (db: Queryable, entry: {
  action: string; actorId: string; actorType: string; diff?: Record<string, unknown>; thoughtId: string
}): Promise<void> => {
  await db.query(
    `INSERT INTO thought_audit_logs (id, thought_id, action, actor_type, actor_id, diff, created_at)
     VALUES (gen_random_uuid(), $1::uuid, $2, $3, $4, $5::jsonb, now())`,
    [entry.thoughtId, entry.action, entry.actorType, entry.actorId, entry.diff ? JSON.stringify(entry.diff) : null],
  )
}

/**
 * What Jev answered about a save, kept with the memory the save ended in. The
 * threshold was set on labelled cases, so this is what shows whether it holds
 * for what people really say. `askedWhetherItLasts`: the agent was asked, and
 * settled it.
 */
export const auditSaveCheck = async (db: Queryable, input: {
  agentId: string; askedWhetherItLasts?: boolean; outcome: 'held' | 'kept_both' | 'new' | 'replaced'
  runId: string; thoughtId: string; verdict: SaveVerdict
}): Promise<void> => auditThought(db, { action: 'save_checked', actorId: input.agentId, actorType: 'agent',
  diff: { ...input.verdict, outcome: input.outcome, runId: input.runId,
    ...(input.askedWhetherItLasts ? { askedWhetherItLasts: true } : {}) }, thoughtId: input.thoughtId })

/** A memory is asked for again because a reply went without it: counted over the last month. */
const ASKED_AGAIN_WINDOW_DAYS = 30

/**
 * Somebody said a reply went without something held. Kept once for each
 * message that says so, so a retried job counts nothing twice, and counted for
 * that person alone: one colleague's complaint is not another's habit. Under
 * the caller's lock on the memory.
 */
export const recordAskedAgain = async (db: Queryable, input: {
  cause: string; messageId: string; runId: string; thoughtId: string; userId: string
  /** The memory this one replaced: what was said about it counts too. */
  replaced?: string | null
}): Promise<{ recorded: boolean; times: number }> => {
  const { cause, messageId, runId, thoughtId, userId } = input
  const { rows } = await db.query(
    `SELECT diff->>'messageId' AS message FROM thought_audit_logs
     WHERE thought_id = ANY($1::uuid[]) AND action = 'asked_again' AND actor_id = $2
       AND created_at > now() - make_interval(days => ${ASKED_AGAIN_WINDOW_DAYS})`,
    [[thoughtId, ...(input.replaced ? [input.replaced] : [])], userId])
  const before = new Set((rows as { message: string | null }[]).map(({ message }) => message))
  if (before.has(messageId)) return { recorded: false, times: before.size }
  await auditThought(db, { action: 'asked_again', actorId: userId, actorType: 'user',
    diff: { cause, messageId, runId }, thoughtId })
  return { recorded: true, times: before.size + 1 }
}
