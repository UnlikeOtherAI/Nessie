import type { MenuEntry, MenuReorder } from '../../../lib/interface/catalogue.generated'

export type EntryContent = Omit<MenuEntry, 'id' | 'commands'>
type ControlRole = 'select' | 'disclosure' | 'star' | 'action' | 'menu' | 'reorder'

export type MenuControl = {
  role: ControlRole
  label: string
  selector?: string
  disabled?: boolean
}

export type EntryBinding = { content: EntryContent; controls: MenuControl[] }
const entries = new WeakMap<HTMLElement, EntryBinding>()

// Keep event handlers, React nodes and DOM anchors in the mounted client.
// A portal or a retained screen cannot acquire another column's controls.
export const bindMenuEntry = (content: EntryContent, controls: MenuControl[] = []) =>
  (element: HTMLElement | null): void => {
    if (element) entries.set(element, { content, controls })
  }

export const menuEntryFor = (element: HTMLElement) => entries.get(element)

export const menuReorders = new WeakMap<HTMLElement, {
  describe: (rowId: string) => MenuReorder | undefined
  move: (from: string, to: string) => boolean
}>()
