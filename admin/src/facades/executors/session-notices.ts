import type { ExecutorCodingSessionStatus, ExecutorSessionChanged } from '@nessie/schemas'

/**
 * When a coding session's change is worth interrupting its owner for,
 * wherever in Nessie they are: it started waiting on an answer they can give,
 * it finished what it was doing, or it failed. Decided from the change and
 * what this tab last heard about the same session, never from content — the
 * event carries none.
 */
export type SessionNotice = 'approval' | 'question' | 'secret' | 'turnEnded' | 'finished' | 'failed'

/** What a tab last heard about one session. */
export type SessionHeard = { pendingSince: string | null; status: ExecutorCodingSessionStatus }

const WORKING: ReadonlySet<ExecutorCodingSessionStatus> = new Set(['starting', 'working'])

export const sessionNotice = (
  previous: SessionHeard | undefined, change: ExecutorSessionChanged,
): SessionNotice | null => {
  // A new wait, told once: the same request re-reported with another status
  // keeps its `since`, and one Nessie cannot answer is not a call to act.
  if (change.pending) {
    return change.pending.answerable && change.pending.since !== previous?.pendingSince ? change.pending.kind : null
  }
  if (change.status === 'failed') return previous?.status === 'failed' ? null : 'failed'
  // Work that ended on its own: a turn, after which the agent waits for its
  // next message, or the session, which closed while it was working.
  if (!previous || !WORKING.has(previous.status)) return null
  if (change.status === 'waiting_for_input') return 'turnEnded'
  return change.status === 'closed' ? 'finished' : null
}

export const heardOf = (change: ExecutorSessionChanged): SessionHeard => ({
  pendingSince: change.pending?.since ?? null, status: change.status,
})

/** Whether `pathname` is already this session's page, at either of its two addresses. */
export const isSessionPage = (pathname: string, executorId: string, sessionId: string): boolean => {
  const [first, second, third, fourth, fifth] = pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (first === 'dev') return second === executorId && third === sessionId
  return first === 'admin' && second === 'computers' && third === executorId && fourth === 'sessions'
    && fifth === sessionId
}
