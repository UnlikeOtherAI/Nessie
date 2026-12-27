import { menuSlotOf, type MenuSlot } from './menu-slots'

/** Sections whose list is a native view with its own reads, by the address its session is for. */
const NATIVE_LISTS: Readonly<Record<string, string>> = { projects: '/projects', finance: '/finance' }

const sectionOf = (tab: string): string => tab.startsWith('project:') ? 'projects' : tab

/** What stands in a section's list column: a list the core draws, a native one, or the Channels list. */
export type ListColumn = { section: string; slot?: MenuSlot; path?: string }

/** Null for a section that has no list, such as Docs: its screens fill the space beside the app's sections. */
export const listColumnOf = (tab: string): ListColumn | null => {
  const section = sectionOf(tab)
  if (section === 'channels') return { section }
  const path = NATIVE_LISTS[section]
  if (path) return { section, path }
  const slot = menuSlotOf(`/${section}`)
  return slot ? { section, slot } : null
}
