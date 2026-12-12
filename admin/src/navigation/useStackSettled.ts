import { useLayoutEffect, useSyncExternalStore } from 'react'
import { beginStackTransition, isStackTransitioning, subscribeStackTransition } from './transition-state'

/** The guard covers preparing and motion, and releases after the settled DOM commits. */
export const useStackTransitionGuard = (active: boolean): void => {
  useLayoutEffect(() => active ? beginStackTransition() : undefined, [active])
}

// True while no stack transition is in flight. A screen that must act after
// its slide has landed — focus its heading, open the keyboard, slide a card
// in — renders on this rather than guessing at a timer, so the rule "nothing
// moves during a transition" holds for every caller.
//
// Rulebook: docs/navigation/overview.md §4.
export const useStackSettled = (): boolean =>
  useSyncExternalStore(
    subscribeStackTransition,
    () => !isStackTransitioning(),
    () => true,
  )
