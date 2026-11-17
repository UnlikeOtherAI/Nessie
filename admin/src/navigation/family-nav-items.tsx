import type { ReactNode } from 'react'
import {
  FAMILY_SECTIONS,
  familySectionVisible,
  type FamilySection,
  type FamilySectionId,
  type FamilyViewer,
} from './family-sections'
import type { NavItem } from './nav-items'
import { matchSurface } from './surfaces'

// The family sections as navigation items: the same shape the work rail, the
// phone tab bar and the native tab bridge read, so a family's tabs travel
// through the one bridge and the one tab ledger.

const iconProps = {
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  strokeWidth: 2,
  viewBox: '0 0 24 24',
}

const FAMILY_ICON_PATHS: Record<FamilySectionId, ReactNode> = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  chat: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />,
  lists: <path d="M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M12 6h8M12 12h8M12 18h8" />,
  calendar: <><rect height="16" rx="3" width="18" x="3" y="5" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  notes: <><path d="M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M9 11h6M9 15h6" /></>,
  helpers: <path d="M12 3l2.3 5.6 6 .5-4.6 3.9 1.5 5.9L12 15.8 6.8 18.9l1.5-5.9L3.7 9.1l6-.5z" />,
  safe: <><rect height="10" rx="2.5" width="14" x="5" y="11" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  parents: <><path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z" /><path d="M9 12l2 2 4-4" /></>,
  me: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  setup: <path d="M12 5v14M5 12h14" />,
}

const familyIcon = (id: FamilySectionId) => {
  const FamilySectionIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
    <svg aria-hidden="true" className={className} {...iconProps}>{FAMILY_ICON_PATHS[id]}</svg>
  )
  return FamilySectionIcon
}

const FAMILY_ICONS = Object.fromEntries(
  FAMILY_SECTIONS.map((entry) => [entry.id, familyIcon(entry.id)]),
) as Record<FamilySectionId, NavItem['icon']>

export const familyNavItem = (entry: FamilySection, label: string): NavItem => ({
  id: `family-${entry.id}`,
  label,
  to: entry.path,
  isActive: (pathname) => matchSurface(pathname)?.surface.section === `family-${entry.id}`,
  icon: FAMILY_ICONS[entry.id],
})

/**
 * The sections this person may open that have a navigation entry, in order:
 * the rail's sections, then Me (the person's picture). Setup has no entry.
 */
export const familyNavItems = (
  viewer: FamilyViewer,
  label: (id: FamilySectionId) => string,
): NavItem[] => FAMILY_SECTIONS
  .filter((entry) => entry.entry !== 'none' && familySectionVisible(entry, viewer))
  .map((entry) => familyNavItem(entry, label(entry.id)))
