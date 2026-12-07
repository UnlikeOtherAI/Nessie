import type { MenuEntry, MenuReorder } from '../../../lib/interface/catalogue.generated'

export type EntryContent = Omit<MenuEntry, 'id' | 'commands' | 'context'>
type ControlRole = 'select' | 'disclosure' | 'star' | 'action' | 'menu' | 'reorder'

export type MenuControlItem = {
  id: string
  label: string
  icon?: string
  danger?: boolean
  disabled?: boolean
  onPress: () => void
  items?: MenuControlItem[]
}

export type MenuControl = {
  role: ControlRole
  label: string
  selector?: string
  icon?: string
  danger?: boolean
  disabled?: boolean
  onPress?: () => void
  items?: MenuControlItem[]
}

export type EntryBinding = { content: EntryContent; controls: MenuControl[]; context?: MenuControlItem[] }
const entries = new WeakMap<HTMLElement, EntryBinding>()

// Keep event handlers, React nodes and DOM anchors in the mounted client.
// A portal or a retained screen cannot acquire another column's controls.
export const bindMenuEntry = (content: EntryContent, controls: MenuControl[] = [], context?: MenuControlItem[]) =>
  (element: HTMLElement | null): void => {
    if (element) entries.set(element, { content, controls, context })
  }

export const menuEntryFor = (element: HTMLElement) => entries.get(element)

export const menuReorders = new WeakMap<HTMLElement, {
  describe: (rowId: string) => MenuReorder | undefined
  move: (from: string, to: string) => boolean
}>()
