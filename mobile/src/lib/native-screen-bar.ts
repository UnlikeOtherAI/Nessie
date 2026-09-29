import type { ScreenBarItem, ScreenBarLeading, ScreenBarMenuEntry } from '@nessie/screen-bar'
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
  return { visible: [...visible, ...pinned], overflow }
}

export type NativeBarSheetRow = {
  id: string
  kind: 'item' | 'separator' | 'note'
  label: string
  detail: string | null
  disabled: boolean
  checked: boolean | null
  checkbox: boolean
  tone: 'danger' | null
}

export const nativeBarSheetRows = (items: readonly ScreenBarItem[]): NativeBarSheetRow[] => items.map((item) => ({
  id: item.id, kind: 'item', label: item.badge ? `${item.label} (${item.badge})` : item.label,
  detail: null, disabled: item.disabled,
  checked: item.kind === 'toggle' || item.kind === 'focus' ? item.checked : item.selected,
  checkbox: item.kind === 'toggle' || item.kind === 'focus', tone: item.tone,
}))

export const nativeBarMenuRows = (entries: readonly ScreenBarMenuEntry[]): NativeBarSheetRow[] =>
  entries.map((entry) => entry.kind === 'item' ? { ...entry, tone: null } : {
    ...entry, label: entry.kind === 'note' ? entry.label : '', detail: null, disabled: true,
    checked: null, checkbox: false, tone: null,
  })

export const nativeBarSheetLabel = (row: NativeBarSheetRow): string => [
  `${row.checked === true ? '✓ ' : row.checkbox ? '□ ' : ''}${row.label}`,
  row.detail,
].filter(Boolean).join('\n')
