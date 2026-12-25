import { AndroidPage } from '../../components/AndroidPages'
import { NATIVE_MORE_TAB_INDEX } from '../../lib/compact-native-tab-navigation'
import type { TabDef } from '../../lib/tabs'

type Props = {
  tabs: readonly TabDef[]
  index: number
  palette: Record<string, string>
  onClose(): void
  onSelect(key: string): void
  onOrder(keys: string[]): void
}

const readOrder = (value: string, tabs: readonly TabDef[]): string[] | null => {
  const order: unknown = JSON.parse(value)
  return Array.isArray(order) && order.length === tabs.length && tabs.every(tab => order.includes(tab.key))
    ? order as string[] : null
}

/** Every section, to open or to put in another order (`ShellDock.kt`). iOS has its own (`MoreSheet.swift`). */
export function AndroidMoreSheet({ tabs, index, palette, onClose, onSelect, onOrder }: Props) {
  const model = { routes: tabs.map(({ key, title }) => ({ key, title })), barCount: NATIVE_MORE_TAB_INDEX, index }
  return <AndroidPage owner="more" palette={palette} column={JSON.stringify({ model })}
    onAction={({ nativeEvent: { id, value } }) => {
      if (id === 'order') {
        const order = readOrder(value, tabs)
        if (order) onOrder(order)
        return
      }
      onClose()
      if (id === 'select') onSelect(value)
    }} />
}
