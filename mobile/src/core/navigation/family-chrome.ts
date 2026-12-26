import type { NativeShellPresentation } from '../../components/native-shell-presentation'
import { familyTabs } from '../../lib/navigation-tabs'
import type { TabDef } from '../../lib/tabs'
import { FAMILY_MORE } from './family-tabs'

/** Where the family's sections stand: a bar at a phone's foot, a column beside a tablet's screens. */
export type FamilyPlace = 'bar' | 'column' | 'narrow'

/** What the native bar and column draw (`FamilyChrome.swift`, `FamilyChrome.kt`). Sections by their own ids. */
export type FamilyChromeModel = {
  tabs: string[]
  more: string[]
  selected: string
  waiting: Record<string, number>
  reader: { id: string; name: string; colour: string } | null
  place: FamilyPlace
}

/** From this width the sections stand beside the screens. */
export const FAMILY_WIDE = 700
/** Below this width the column keeps its icons alone, so a week still has room for its seven days. */
const NARROW_BELOW = 1000
const NARROW_WIDTH = 76
const COLUMN_WIDTH = 232

/** Everything in a child's column is written larger (`scale.child` and `scale.young` of the family's tokens). */
const EXTRA: Record<string, number> = { 'grown-up': 0, child: 12, young: 28 }

const PREFIX = 'family-'
const idOf = (key: string): string => key.slice(PREFIX.length)

/** The tab a pressed section selects. */
export const familyTabOf = (id: string): string | null =>
  familyTabs.find(tab => tab.key === `${PREFIX}${id}`)?.key ?? null

export const familyPlace = ({ width, wide }: { width: number; wide: boolean }): FamilyPlace =>
  !wide ? 'bar' : width < NARROW_BELOW ? 'narrow' : 'column'

export const familyColumnWidth = (place: FamilyPlace, view: string | undefined): number =>
  place === 'bar' ? 0 : place === 'narrow' ? NARROW_WIDTH : COLUMN_WIDTH + (EXTRA[view ?? ''] ?? 0)

export const familyChromeModel = (
  tabs: readonly TabDef[], barCount: number, selected: string, place: FamilyPlace,
  { attentionBadges, family, nativeAccount }: Pick<
    NativeShellPresentation, 'attentionBadges' | 'family' | 'nativeAccount'>,
): FamilyChromeModel => {
  const sections = tabs.filter(tab => tab.key !== FAMILY_MORE)
  const reader = family?.people.find(({ id }) => id === nativeAccount.userId)
  return {
    tabs: sections.slice(0, barCount).map(tab => idOf(tab.key)),
    more: sections.slice(barCount).map(tab => idOf(tab.key)),
    selected: idOf(selected), place,
    waiting: Object.fromEntries(sections.flatMap(({ key }) =>
      attentionBadges[key] > 0 ? [[idOf(key), attentionBadges[key]]] : [])),
    reader: nativeAccount.userId && nativeAccount.name ? {
      id: nativeAccount.userId, name: reader?.name || nativeAccount.name, colour: reader?.colour ?? 'family',
    } : null,
  }
}
