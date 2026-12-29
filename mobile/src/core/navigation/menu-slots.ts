/**
 * The lists the core draws, by address: a section's own list, and the coding
 * sessions of Dev. Their sources are in `menu-sources.ts`.
 *
 * The Channels, Projects and Finance lists have native views with their own
 * reads (`ChannelsHomeView`, `ProjectsMenuPage`, `FinanceMenu` and their Kotlin
 * twins), so they have no slot.
 */
export const MENU_SLOTS = ['/comms', '/dev', '/dev/sessions', '/admin', '/settings'] as const
export type MenuSlot = typeof MENU_SLOTS[number]

export const menuSlotOf = (path: string): MenuSlot | null => MENU_SLOTS.find(slot => slot === path) ?? null
