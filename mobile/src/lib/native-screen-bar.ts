import { isAuthGateRoute } from './native-shell-layout'
import type { ScreenBarItem, ScreenBarLeading } from '@nessie/screen-bar'
import type { IpadTopChromeMode } from './ipad-native-chrome'

export const nativeScreenBarSlotBudget = (width: number, leading: ScreenBarLeading | null): number =>
  leading?.kind === 'team'
    ? Math.max(1, Math.min(4, Math.floor((width - 46 - 72 - 16) / 44)))
    : Math.max(1, Math.min(width >= 414 ? 3 : 2, Math.floor((width - 140) / 2 / 44)))

export const nativeTabletBarSlotBudget = (mode: IpadTopChromeMode): number =>
  mode === 'full' ? Number.POSITIVE_INFINITY : 3

export const nativeScreenBarItemSlots = (item: ScreenBarItem): number =>
  item.primary && item.icon === null && item.kind !== 'account' && item.kind !== 'focus' ? 2 : 1

/** Native tablet surfaces have four points of padding on both sides. */
export const nativeTabletBarRowWidth = (items: readonly ScreenBarItem[], mode: IpadTopChromeMode): number =>
  (mode === 'full' ? items.reduce((count, item) => count + nativeScreenBarItemSlots(item), 0) : 3) * 44 + 8

export const partitionNativeScreenBarItems = (
  items: readonly ScreenBarItem[],
  slotBudget: number,
): { visible: ScreenBarItem[]; overflow: ScreenBarItem[] } => {
  const pinned = items.filter((item) => item.kind === 'focus' || item.kind === 'account')
    .sort((left, right) => Number(left.kind === 'account') - Number(right.kind === 'account'))
  const ordered = items.filter((item) => item.kind !== 'focus' && item.kind !== 'account').slice().sort((left, right) =>
    Number(right.primary) - Number(left.primary)
    || Number(right.collapse === 'never') - Number(left.collapse === 'never')
    || right.priority - left.priority)
  // Account and Focus keep their slots; an overflow always keeps its own.
  const available = Math.max(0, slotBudget - pinned.length)
  const total = ordered.reduce((count, item) => count + nativeScreenBarItemSlots(item), 0)
  let remaining = Math.max(0, available - (total > available ? 1 : 0))
  const visible: ScreenBarItem[] = []
  const overflow: ScreenBarItem[] = []
  for (const item of ordered) {
    const cost = nativeScreenBarItemSlots(item)
    if (cost <= remaining) { visible.push(item); remaining -= cost }
    else overflow.push(item)
  }
  // Priority selects what fits; authored order determines reading and menu order.
  // One compact action occupies the same slot as the overflow button that would hide it.
  const single = overflow.length === 1 ? overflow[0] : undefined
  if (single && nativeScreenBarItemSlots(single) === 1) {
    visible.push(single)
    overflow.length = 0
  }
  const retained = new Set(visible)
  const collapsed = new Set(overflow)
  return { visible: [...items.filter((item) => retained.has(item)), ...pinned],
    overflow: items.filter((item) => collapsed.has(item)) }
}

/** Team identity is available throughout the authenticated shell. */
export const nativeTeamNameVisible = (pathname: string | null): boolean =>
  pathname !== null && !isAuthGateRoute(pathname)
