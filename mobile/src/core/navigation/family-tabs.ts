import { findTeamAdminProject, findTeamMainChat } from '@nessie/schemas/team-starting-set'
import {
  FAMILY_NAVIGATION, FAMILY_SECTIONS, familySectionVisible, familyViewer, presentationOf,
} from '../../../../admin/src/navigation/family-sections'
import { familyTabs } from '../../lib/navigation-tabs'
import type { TabDef } from '../../lib/tabs'
import type { MeResponse } from '../contract'
import type { NavigationCopy } from './copy'

/** The list behind the bar's last tab. */
export const FAMILY_MORE = 'family-more'

/**
 * Nessie Family's own list: which sections a person's presentation puts in
 * reach, and in which order (`admin/src/navigation/family-sections.ts`).
 */
export type FamilyNavigation = { tabs: TabDef[]; barCount: number; young: boolean; section(path: string): boolean }

export const familyNavigation = (
  me: MeResponse, copy: NavigationCopy, keepsSafe: boolean | undefined,
): FamilyNavigation => {
  // The Safe is offered once the answer is known, but its address opens while the answer is on its way.
  const viewer = familyViewer(me, { keepsSafe: keepsSafe === true })
  const reaching = familyViewer(me, { keepsSafe: keepsSafe !== false })
  const presentation = presentationOf(viewer)
  const { tabs, more } = FAMILY_NAVIGATION[presentation]
  const visible = [...tabs, ...more].flatMap(id => {
    const section = FAMILY_SECTIONS.find(entry => entry.id === id)
    const tab = familyTabs.find(item => item.key === `family-${id}`)
    return section && tab && id !== 'setup' && familySectionVisible(section, viewer)
      ? [{ ...tab, title: copy.family[id] }] : []
  })
  const list = familyTabs.find(tab => tab.key === FAMILY_MORE)
  return {
    // More is a place of its own, last: the list of every section the bar has no room for.
    tabs: list && more.length ? [...visible, { ...list, title: copy.family.more }] : visible,
    barCount: tabs.length, young: presentation === 'young',
    section: path => {
      const entry = [...FAMILY_SECTIONS].sort((a, b) => b.path.length - a.path.length)
        .find(item => path === item.path || path.startsWith(`${item.path}/`))
      return entry !== undefined && familySectionVisible(entry, reaching)
    },
  }
}

/** Whether anybody but a parent has to be asked about: a parent opens the Safe, a child never does. */
export const asksAboutSafe = (me: MeResponse): boolean => {
  const { parent, supervised } = familyViewer(me)
  return !parent && !supervised
}

type Channels = readonly (Parameters<typeof findTeamMainChat>[0][number] & { projectId?: string | null })[]
type Projects = Parameters<typeof findTeamAdminProject>[0]

/** A member of the parents' project keeps the Safe. The API lists that project only to its members. */
export const keepsSafeFrom = (channels: unknown, projects: unknown): boolean => {
  if (!Array.isArray(channels) || !Array.isArray(projects)) return false
  const home = findTeamMainChat(channels as unknown as Channels)?.projectId
  return Boolean(home && findTeamAdminProject(projects as unknown as Projects, home))
}
