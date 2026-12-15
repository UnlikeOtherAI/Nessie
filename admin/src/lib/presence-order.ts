import type { PresenceState } from './api-client'

const PRESENCE_RANK: Record<PresenceState, number> = { online: 0, away: 1, offline: 2 }

/** Online before away before offline: who can answer now comes first. */
export const comparePresence = (left: PresenceState, right: PresenceState): number =>
  PRESENCE_RANK[left] - PRESENCE_RANK[right]

/** People in presence order; each group keeps the order the list arrived in. */
export const sortByPresence = <T>(items: readonly T[], stateOf: (item: T) => PresenceState): T[] =>
  [...items].sort((left, right) => comparePresence(stateOf(left), stateOf(right)))
