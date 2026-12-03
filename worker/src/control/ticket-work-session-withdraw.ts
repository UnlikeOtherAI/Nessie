import type { Prisma } from '@prisma/client'
import type { ObservedSessionTurn } from '@nessie/executor-manage'
import type { TicketWorkKickoffEvent } from '@nessie/schemas'

import { withdrawTicketKickoffEvents } from '@nessie/db'
import { findPendingKickoff, kickoffMetadata } from './ticket-work-run.js'

/**
 * A session wake the agent no longer needs (T5;
 * docs/standards/ticket-work-machine-access.md → "Session wakes"): a wait or a
 * review of its own read that turn end while the wake still pended behind the
 * run making it — or the agent closed the session itself, and its machine
 * reported the close before the close's own answer was recorded, so a closed
 * wake pends for what the agent did. The session job that wrote the wake read
 * the record before the agent's run had seen it; without this, the next run
 * would be told again what the agent already acted on.
 *
 * Called from the tools' observation, under the thread's run slot — the lock
 * every wake folds or pends under, and every drain claims under — so the
 * kickoff is either still pending here or not written yet (and the job, which
 * reads the observed turn under the same lock, then writes none). Each seen
 * event leaves the kickoff: its delivery is written `skipped`
 * (`no_longer_applies`) and its `woken` row leaves the thread. A kickoff left
 * with nothing goes whole — its message and the pending row with it — and the
 * wake it counted against `wakesPerTicket` is given back. Returns how many
 * events were withdrawn.
 */

const seenBy = (seen: ObservedSessionTurn) => (event: TicketWorkKickoffEvent): boolean =>
  event.session?.sessionId === seen.sessionId && (
    (event.reason === 'session_turn_ended' && event.session.turn <= seen.turn)
    || (event.session.questionId !== undefined && (seen.closed === true
      || event.session.turn <= seen.turn
        || seen.questions?.some(q => q.requestId === event.session!.questionId
          && q.turn === event.session!.turn) === true))
    || (seen.closed === true && event.reason === 'session_closed'))

export const withdrawSeenSessionWakes = async (
  tx: Prisma.TransactionClient,
  input: { agentId: string; seen: ObservedSessionTurn; threadId: string; workId: string },
): Promise<number> => {
  const pending = await findPendingKickoff(tx, input)
  const kickoff = pending ? kickoffMetadata(pending.metadata) : null
  if (!pending || !kickoff) return 0
  const withdrawn = kickoff.events.filter(seenBy(input.seen))
  if (withdrawn.length === 0) return 0
  await withdrawTicketKickoffEvents(tx, { ...input, ...pending, kickoff, withdrawn })
  return withdrawn.length
}
