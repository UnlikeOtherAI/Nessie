import { NATIVE_CONNECTED_MAIL_RE, nativeClientsSectionOf } from './clients'
import { nativeFinanceSection } from './finance'
import { nativeDevQueryAllowed, devSectionForLayout } from './dev'
import { nativeProjectsQueryAllowed, projectsSectionForLayout } from './projects'

const UUID = '[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}'
export const NATIVE_UUID_RE = new RegExp(`^${UUID}$`, 'i')
export const NATIVE_ROOM_RE = new RegExp(`^/channels/${UUID}(?:/threads/${UUID}(?:/replies/${UUID})?)?/?$`, 'i')
export const NATIVE_INFO_RE = new RegExp(`^/channels/${UUID}(?:/threads/${UUID})?/info(?:/members(?:/add)?)?/?$`, 'i')
export const NATIVE_ROOM_INFO_RE = new RegExp(`^/channels/${UUID}/info/?$`, 'i')
const TOOL_PATH = '^/channels/' + UUID + '(?:/threads/' + UUID + ')?/tools/'
export const NATIVE_BROWSER_TOOL_RE = new RegExp(TOOL_PATH + 'browser/?$', 'i')
export const NATIVE_CONVERSATIONS_TOOL_RE = new RegExp(TOOL_PATH + 'conversations/?$', 'i')
export const HOSTED_THREAD_TAB_RE = new RegExp(`^/channels/${UUID}/threads/${UUID}/?\\?tab=(tickets|triggers)$`)
const CHANNELS_INBOX_RE = /^\/channels\/inbox(?:\/(?:direct|shared|threads|unread|compose|projects\/[^/]+))?\/?$/i
export const isNativeInboxPath = (path: string): boolean =>
  CHANNELS_INBOX_RE.test(path) || NATIVE_CONNECTED_MAIL_RE.test(path)

const MAIL_NATIVE_QUERY = /^(?:filter|folder|mode|reply|replyAll|forward|threadId|draftId|new|compose)$/

export function hasAllowedNativeQuery(path: string, search: string, besideList: boolean): boolean {
  if (path.startsWith('/finance/') || path === '/finance' || path === '/admin/finance') {
    return nativeFinanceSection(path + (search && !search.startsWith('?') ? '?' : '') + search) !== null
  }
  // A Dev screen is the app's only on the tabs it draws; a computer's page with no tab named is its monitor.
  if (path === '/dev' || path.startsWith('/dev/')) {
    const dev = devSectionForLayout(path, besideList)
    return dev !== null && nativeDevQueryAllowed(dev, search)
  }
  const projects = projectsSectionForLayout(path, besideList)
  if (projects !== null) return nativeProjectsQueryAllowed(projects, search)
  if (path === '/projects' || path.startsWith('/projects/')) return false
  if (!search) return true
  // A native Clients screen reads its own query and ignores what it does not know.
  const clients = nativeClientsSectionOf(path)
  if (clients && clients !== 'connectedMail') return true
  const alerts = path === '/alerts'
  const info = !alerts && NATIVE_INFO_RE.test(path)
  const room = !alerts && !info && NATIVE_ROOM_RE.test(path)
  const inbox = !alerts && !info && !room && isNativeInboxPath(path)
  const browser = NATIVE_BROWSER_TOOL_RE.test(path)
  const tabs = /^(?:conversations|messages|files|to-dos|triggers|automations|agents)$/
  // A conversation also offers its tickets, and a push names the call to answer in a room.
  const roomTabs = /^(?:conversations|messages|tickets|files|to-dos|triggers|automations|agents)$/
  const params = new URLSearchParams(search)
  if ((info || room) && params.getAll('tab').length > 1) return false
  // Web retains a trail for Previous. The apps start at the same cursor and
  // load older pages in place. Each reader checks the scope before using it.
  const files = room && params.get('tab') === 'files'
  for (const [k, v] of params) {
    if (k === 'agentCard') return false
    if (alerts) {
      if (!/^(?:unread|cursor|page|direction|limit)$/.test(k)) return false
    } else if (path === '/threads' || path === '/channels/inbox/threads') {
      if (k !== 'research' || (v !== 'new' && !NATIVE_UUID_RE.test(v))) return false
    } else if (path === '/unread-messages' || path === '/channels/inbox/unread') {
      if (params.getAll(k).length !== 1) return false
      if (k === 'channelId') {
        if (!NATIVE_UUID_RE.test(v)) return false
      } else if (k !== 'section' || !/^(?:all|projects|direct|shared)$/.test(v)) return false
    } else if (inbox) {
      if (!MAIL_NATIVE_QUERY.test(k)) return false
    } else if (info) {
      if (k === 'section') {
        if (!/^(?:general|agents|notifications|responses|automations|webhooks)$/.test(v)) return false
      } else if (k !== 'tab' || !tabs.test(v)) {
        return false
      }
    } else if (room) {
      if (k === 'research') {
        if (v !== 'new' && !NATIVE_UUID_RE.test(v)) return false
      } else if (k === 'tab') {
        if (/\/replies\//i.test(path) || !roomTabs.test(v)) return false
      } else if (k === 'files-view') {
        if (params.getAll(k).length !== 1 || v !== 'thread' || params.get('tab') !== 'files'
          || !/\/threads\//i.test(path) || /\/replies\//i.test(path)) return false
      } else if (files && (k === 'files-cursor' || k === 'files-trail')) {
        if (!/^[A-Za-z0-9_-]+$/.test(v) || (k === 'files-cursor' && params.getAll(k).length > 1)) return false
      } else if (files && k === 'files-scope') {
        if (params.getAll(k).length > 1 || !NATIVE_UUID_RE.test(v)) return false
      } else if (files && k === 'files-page') {
        if (params.getAll(k).length > 1 || !/^\d+$/.test(v)) return false
      } else if (k === 'repositorySetup') {
        // A trigger's link opens the run sheet over the channel, for one of its agents.
        if (/\/replies\//i.test(path) || !NATIVE_UUID_RE.test(v)) return false
      } else if (k === 'incomingCall') {
        if (/\/replies\//i.test(path) || !NATIVE_UUID_RE.test(v)) return false
      } else if ((k !== 'message' && k !== 'messageId') || !NATIVE_UUID_RE.test(v)) {
        return false
      }
    } else if (browser) {
      // The sign-in card it answers, the running browser to take control of, or the saved one to offer first.
      if (k === 'handoff' || k === 'take') {
        if (!NATIVE_UUID_RE.test(v)) return false
      } else if (k !== 'session' || !/^(?:personal|team|private)$/.test(v)) {
        return false
      }
    } else {
      return false
    }
  }
  return true
}
