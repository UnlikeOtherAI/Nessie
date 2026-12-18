import type { ChannelPanel } from '../../lib/interface/catalogue.generated'
import { readNativeShellInfo, supportsConversationSections, type NativeShellInfo } from '../../lib/native-shell'
import { NATIVE_CONNECTED_MAIL_RE, nativeClientsSectionOf } from '../../navigation/native-clients-routes'
import { nativeDevQueryAllowed, nativeDevSectionOf } from '../../navigation/native-dev-routes'

const UUID = '[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}'
export const NATIVE_UUID_RE = new RegExp(`^${UUID}$`, 'i')
export const NATIVE_ROOM_RE = new RegExp(`^/channels/${UUID}(?:/threads/${UUID}(?:/replies/${UUID})?)?/?$`, 'i')
export const NATIVE_INFO_RE = new RegExp(`^/channels/${UUID}(?:/threads/${UUID})?/info(?:/members(?:/add)?)?/?$`, 'i')
const ANDROID_ROOM_INFO_RE = new RegExp(`^/channels/${UUID}/info/?$`, 'i')
const CHANNELS_INBOX_RE = /^\/channels\/inbox(?:\/(?:direct|shared|threads|unread|compose|projects\/[^/]+))?\/?$/i
export const isNativeInboxPath = (path: string): boolean =>
  CHANNELS_INBOX_RE.test(path) || NATIVE_CONNECTED_MAIL_RE.test(path)

const MAIL_NATIVE_QUERY = /^(?:filter|folder|mode|reply|replyAll|forward|threadId|draftId|new|compose)$/

const nativeRoomTab = (tab: string, shell: NativeShellInfo | null): boolean => {
  if (shell?.platform === 'android') {
    return supportsConversationSections(shell) && ['conversations', 'messages', 'files'].includes(tab)
  }
  // A direct link has no picker model to distinguish a reader from a manager.
  if (tab === 'triggers') return supportsConversationSections(shell)
  return ['conversations', 'messages', 'files', 'to-dos', 'automations', 'agents'].includes(tab)
}

function hasAllowedNativeQuery(path: string, search: string, shell: NativeShellInfo | null): boolean {
  // A Dev screen is the app's only on the tabs it draws; a computer's page with no tab named is its monitor.
  if (path === '/dev' || path.startsWith('/dev/')) {
    const dev = nativeDevSectionOf(path)
    return dev !== null && nativeDevQueryAllowed(dev, search)
  }
  // The Android workspace only draws the room's own Info screen.
  if (shell?.platform === 'android' && NATIVE_INFO_RE.test(path)) return !search && ANDROID_ROOM_INFO_RE.test(path)
  if (!search) return true
  // A native Clients screen reads its own query and ignores what it does not know.
  const clients = nativeClientsSectionOf(path)
  if (clients && clients !== 'connectedMail') return true
  const alerts = path === '/alerts'
  const info = !alerts && NATIVE_INFO_RE.test(path)
  const room = !alerts && !info && NATIVE_ROOM_RE.test(path)
  const inbox = !alerts && !info && !room && isNativeInboxPath(path)
  const params = new URLSearchParams(search)
  if ((info || room) && params.getAll('tab').length > 1) return false
  if (shell?.platform === 'android' && room) {
    // The RN room has no research panel or exact-message jump. An unsupported
    // query must reach the page directly, without the app's "Open in web" screen.
    return !/\/replies\//i.test(path) && params.size === 1 && nativeRoomTab(params.get('tab') ?? '', shell)
  }
  for (const [k, v] of params) {
    if (k === 'agentCard') return false
    if (alerts) {
      if (!/^(?:unread|cursor|page|direction|limit)$/.test(k)) return false
    } else if (path === '/threads' || path === '/channels/inbox/threads') {
      if (k !== 'research' || (v !== 'new' && !NATIVE_UUID_RE.test(v))) return false
    } else if (path === '/unread-messages') {
      if (k !== 'channelId' || !NATIVE_UUID_RE.test(v)) return false
    } else if (path === '/channels/inbox/unread') {
      if (k === 'channelId') return false
      if (k !== 'section' || !/^(?:all|projects|direct|shared)$/.test(v)) return false
    } else if (inbox) {
      if (!MAIL_NATIVE_QUERY.test(k)) return false
    } else if (info) {
      if (k === 'section') {
        if (!/^(?:general|agents|notifications|responses|automations|webhooks)$/.test(v)) return false
      } else if (k !== 'tab' || !nativeRoomTab(v, shell)) {
        return false
      }
    } else if (room) {
      if (k === 'research') {
        if (v !== 'new' && !NATIVE_UUID_RE.test(v)) return false
      } else if (k === 'tab') {
        if (/\/replies\//i.test(path) || !nativeRoomTab(v, shell)) return false
      } else if ((k !== 'message' && k !== 'messageId') || !NATIVE_UUID_RE.test(v)) {
        return false
      }
    } else {
      return false
    }
  }
  return true
}

/** The preview understands chat routes, compose, alerts, info, research and message jumps natively. */
export function canPresentNativeChatLocation(path: string, location: {
  pathname: string; search: string; hash: string; state?: unknown
}, navigationType: string, previousWebPath: string | null, shell = readNativeShellInfo()): boolean {
  if (location.hash || !hasAllowedNativeQuery(path, location.search, shell)) return false
  if (navigationType === 'REPLACE' && previousWebPath === location.pathname) return false
  if (typeof location.state !== 'object' || location.state === null) return true
  const s = location.state as Record<string, unknown>
  if (s.interfaceChatPresenter === 'web' || typeof s.highlightCallId === 'string') return false
  return typeof s.highlightMessageId !== 'string'
    || (shell?.platform !== 'android' && NATIVE_UUID_RE.test(s.highlightMessageId))
}

// The iPhone home owns its own thread, so it sends the complete internal
// address. Only these two web handoffs have no page-owned picker to consult.
const hostedThreadTab = new RegExp(`^/channels/${UUID}/threads/${UUID}/?\\?tab=(tickets|triggers)$`)
type ChatAction = { id: string; value: string }

export const canPresentHomeWebAddress = ({ id, value }: ChatAction): boolean => {
  if (typeof value !== 'string' || !/^\/(?!\/)/.test(value) || /[\\\u0000-\u001f]/.test(value)) return false
  if (id === 'channel-section') return hostedThreadTab.test(value)
  if (id !== 'present-web') return false
  // Other existing handoffs include account setup, search results and message links.
  const url = new URL(value, 'https://nessie.local')
  if (!/^\/channels(?:\/|$)/i.test(url.pathname)) return true
  return !url.searchParams.getAll('tab').some(tab => tab === 'tickets' || tab === 'triggers')
    || hostedThreadTab.test(value)
}

/** The current route grant owns the picker. The wire carries a choice, never an arbitrary destination. */
export const conversationSectionRoute = (
  entry: { address: string; key: string; state?: unknown }, model: ChannelPanel | null, action: ChatAction,
  shell = readNativeShellInfo(),
) => {
  const path = entry.address.split('?', 1)[0]
  if (!path || !NATIVE_ROOM_RE.test(path) || /\/replies\//i.test(path)
    || !model || model.id !== path || model.layout !== 'picker' || shell?.channelPanels !== 1) return null
  // PA email setup deliberately opens the web Triggers panel even on iOS.
  const explicitWeb = action.id === 'present-web'
  const tab = explicitWeb ? hostedThreadTab.exec(action.value)?.[1] : action.value
  if (!tab || (!explicitWeb && action.id !== 'channel-section')) return null
  const control = model.controls.find(item => item.id === tab && item.role === 'choice' && !item.disabled)
  if (!control || (!explicitWeb && control.selected)) return null
  const to = path + '?tab=' + encodeURIComponent(tab)
  if (explicitWeb && action.value !== to) return null
  if (tab === 'tickets' && (!supportsConversationSections(shell) || !hostedThreadTab.test(to))) return null
  // Push the web screen over the exact native entry, including any message
  // jump. Native panels only change the tab on the existing screen.
  const options = explicitWeb || !nativeRoomTab(tab, shell)
    ? { state: { interfaceChatPresenter: 'web', interfaceChatOriginKey: entry.key } }
    : { replace: true, state: entry.state }
  return { to, options }
}
