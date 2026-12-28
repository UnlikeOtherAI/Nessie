import {
  devSectionForLayout, familySectionOf, isNativeFamilyAddress, nativeAdminPage, nativeClientsSectionOf,
  nativeDevQueryAllowed, nativeProjectsQueryAllowed, projectsSectionForLayout,
} from '@nessie/screen-bar'
import { pathnameOf, queryOf, type CoreLayout } from './address'

const RESERVED = 'directory(?:/|$)|security(?:/|$)|shared-boards(?:/|$)'
const TABS = 'board|backlog|insights|docs|dashboards|architecture|settings'
const PROJECT_TAB = new RegExp(`^/projects/(?!${RESERVED})([^/]+)(?:/(?:${TABS}))?$`)

/** The link of a board-source alert only finds the source's board: Back must not return to it and be sent on again. */
const SOURCE_LINK = /^\/projects\/([^/]+)\/settings$/
const SETTINGS = /^\/projects\/([^/]+)\/(?:boards\/[^/]+\/)?settings$/
const answersSourceLink = (current: string, target: string): boolean => {
  const project = SOURCE_LINK.exec(pathnameOf(current))?.[1]
  return project !== undefined && new URLSearchParams(queryOf(current)).get('section') === 'sources'
    && project === SETTINGS.exec(pathnameOf(target))?.[1]
}

const projectsReplace = (from: string, target: string, layout: CoreLayout): boolean => {
  const section = projectsSectionForLayout(pathnameOf(target), layout.besideList)
  if (!section || !projectsSectionForLayout(from, layout.besideList)
    || !nativeProjectsQueryAllowed(section, queryOf(target))) return false
  if (from === pathnameOf(target)) return true
  const project = PROJECT_TAB.exec(from)?.[1]
  return project !== undefined && project === PROJECT_TAB.exec(pathnameOf(target))?.[1]
}

/**
 * Whether a screen asking for `target` is changing itself: its tab, its filter
 * or its query. Such a change replaces the entry, so Back leaves the screen
 * rather than stepping through every filter that was tried. The same rules as
 * `admin/src/navigation/native-{clients,dev,projects,family}-routes.ts`.
 */
export const replacesEntry = (current: string, target: string, layout: CoreLayout): boolean => {
  const from = pathnameOf(current)
  const same = from === pathnameOf(target)
  // The message was sent: Back must not return to an empty new message.
  if (from === '/channels/new') return true
  if (from === '/admin/computers/sessions') return nativeAdminPage(target) === 'computerSessions'
  if (nativeClientsSectionOf(from) !== null) return same
  if (familySectionOf(from) !== null) return same && isNativeFamilyAddress(target) !== null
  const dev = devSectionForLayout(from, layout.besideList)
  if (dev !== null) return same && nativeDevQueryAllowed(dev, queryOf(target))
  return answersSourceLink(current, target) || projectsReplace(from, target, layout)
}
