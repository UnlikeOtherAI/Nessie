import {
  devSectionForLayout, familySectionOf, isNativeFamilyAddress, nativeAdminPage, nativeClientsSectionOf,
  nativeDevQueryAllowed, nativeProjectsQueryAllowed, projectsSectionForLayout,
  NATIVE_INFO_RE, NATIVE_ROOM_RE, NATIVE_BROWSER_TOOL_RE, NATIVE_CONVERSATIONS_TOOL_RE,
} from '@nessie/screen-bar'
import { messageIn, pathnameOf, queryOf, type CoreLayout } from './address'

/** Follow an item without replacing its list or the agent that led to it on tablets. */
export const keepsDetailOrigin = (current: string, target: string): boolean => {
  const from = pathnameOf(current)
  const to = pathnameOf(target)
  const page = nativeAdminPage(current)
  if (page === 'agent' && nativeAdminPage(target) === 'agent') {
    return from !== to && new URLSearchParams(queryOf(target)).get('tab') === 'sub-agents'
  }
  if (NATIVE_INFO_RE.test(from)) {
    return NATIVE_BROWSER_TOOL_RE.test(to) || NATIVE_CONVERSATIONS_TOOL_RE.test(to)
      || (NATIVE_ROOM_RE.test(to) && new URLSearchParams(queryOf(target)).get('tab') === 'files')
  }
  if (!NATIVE_ROOM_RE.test(to)) return false
  // Activity can reopen the chat directly underneath the agent. Leave the
  // page (including its expanded review groups) on the stack for Back.
  if (page === 'agentTodo' || page === 'agent') return true
  if (NATIVE_ROOM_RE.test(from)) {
    const tab = new URLSearchParams(queryOf(current)).get('tab')
    // A linked thread may be the very conversation holding an in-place To-dos tab.
    if (tab === 'to-dos' || (from === to && tab === 'messages')
      || new URLSearchParams(queryOf(target)).get('tab') === 'messages') return true
  }
  if (from === '/unread-messages' || from === '/threads' || from === '/channels/inbox/unread'
    || from === '/channels/inbox/threads' || from === '/alerts') return true
  // A native tab can be selected in place. A jump to a specific message
  // should still return to that tab, even if the address has no tab field.
  return !!messageIn(target) && (NATIVE_ROOM_RE.test(from)
    || (from.startsWith('/channels/') && (from.endsWith('/files') || from.endsWith('/search'))))
}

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
