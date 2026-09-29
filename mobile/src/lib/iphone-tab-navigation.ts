import type { NativeTabNavigationState } from './native-shell-layout'

export const IPHONE_MORE_TAB_INDEX = 4

const badgeCount = (value: string | undefined): number => {
  const count = Number(value)
  return Number.isFinite(count) && count > 0 ? count : 0
}

/** Keep the fifth UIKit tab a control; its two destinations use the shared tab ledger. */
export const iphoneTabNavigationState = (
  state: NativeTabNavigationState,
  moreTitle: string,
): NativeTabNavigationState => {
  const overflowCount = state.routes.slice(IPHONE_MORE_TAB_INDEX)
    .reduce((total, route) => total + badgeCount(route.badge), 0)
  return {
    index: Math.min(state.index, IPHONE_MORE_TAB_INDEX),
    routes: [
      ...state.routes.slice(0, IPHONE_MORE_TAB_INDEX),
      {
        badge: overflowCount > 0 ? String(overflowCount) : undefined,
        key: 'more',
        preventsDefault: true,
        title: moreTitle,
      },
    ],
  }
}

/** Cancel and out-of-range choices leave the current section untouched. */
export const iphoneMoreChoiceTabIndex = (choice: number): number | null =>
  choice === 0 || choice === 1 ? IPHONE_MORE_TAB_INDEX + choice : null
