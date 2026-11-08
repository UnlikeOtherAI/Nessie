import {
  EXECUTOR_CONCURRENT_COMMANDS_MAXIMUM,
  executorCommandCapacityKind,
  type ExecutorCommandCapacity,
} from '@nessie/schemas'

/**
 * Which queued commands one concurrent poll answer hands out
 * (`docs/sessions-and-concurrency.md`, "The answer" rule 1; contract §11.4).
 *
 * Each command counts against the free slots of its capacity kind; a
 * `sandbox.stop` counts against none and always goes. Within what fits, the
 * next command is the one whose person, then whose session, holds the fewest
 * commands on the computer so far — what the daemon already holds and what
 * this answer has given — and creation order breaks a tie, so one busy run
 * never starves another person's work.
 */

export type ExecutorCapacityCandidate = {
  commandId: string
  createdAt: Date
  operationKey: string
  /** The run's session on this computer. */
  sessionId: string
  /** Who the run acts for; null for a run no person started, which is its own session's share. */
  personKey: string | null
}

/** A command the daemon holds, for the shares the next answer starts from. */
export type ExecutorHeldShare = Pick<ExecutorCapacityCandidate, 'personKey' | 'sessionId'>

const personOf = (entry: ExecutorHeldShare): string => entry.personKey ?? `session:${entry.sessionId}`

export const selectExecutorCommandsForCapacity = <Candidate extends ExecutorCapacityCandidate>(
  candidates: readonly Candidate[],
  capacity: ExecutorCommandCapacity,
  held: readonly ExecutorHeldShare[] = [],
  maximum = EXECUTOR_CONCURRENT_COMMANDS_MAXIMUM,
): Candidate[] => {
  const free = { ...capacity }
  const people = new Map<string, number>()
  const sessions = new Map<string, number>()
  const count = (entry: ExecutorHeldShare): void => {
    people.set(personOf(entry), (people.get(personOf(entry)) ?? 0) + 1)
    sessions.set(entry.sessionId, (sessions.get(entry.sessionId) ?? 0) + 1)
  }
  for (const entry of held) count(entry)
  const remaining = [...candidates].sort((a, b) =>
    a.createdAt.getTime() - b.createdAt.getTime() || a.commandId.localeCompare(b.commandId))
  const chosen: Candidate[] = []
  while (chosen.length < maximum) {
    let best: Candidate | null = null
    let bestIndex = -1
    for (const [index, candidate] of remaining.entries()) {
      const kind = executorCommandCapacityKind(candidate.operationKey)
      if (kind !== null && free[kind] <= 0) continue
      if (!best || share(candidate, people, sessions) < share(best, people, sessions)) {
        best = candidate
        bestIndex = index
      }
    }
    if (!best) break
    remaining.splice(bestIndex, 1)
    const kind = executorCommandCapacityKind(best.operationKey)
    if (kind !== null) free[kind] -= 1
    count(best)
    chosen.push(best)
  }
  return chosen
}

/** Person first, then session; the candidates are already in creation order, so a tie keeps the older one. */
const share = (
  candidate: ExecutorCapacityCandidate, people: Map<string, number>, sessions: Map<string, number>,
): number => (people.get(personOf(candidate)) ?? 0) * 1_000_000 + (sessions.get(candidate.sessionId) ?? 0)
