import { nativeClientsSectionOf } from './native-clients-routes'

const UUID = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
export const NATIVE_UUID_RE = new RegExp(`^${UUID}$`, 'i')
export const NATIVE_ROOM_RE = new RegExp(`^/channels/${UUID}(?:/threads/${UUID}(?:/replies/${UUID})?)?/?$`, 'i')
export const NATIVE_INFO_RE = new RegExp(`^/channels/${UUID}(?:/threads/${UUID})?/info(?:/members(?:/add)?)?/?$`, 'i')

function hasAllowedNativeQuery(path: string, search: string): boolean {
  if (!search) return true
  // A native Clients screen reads its own query and ignores what it does not know.
  if (nativeClientsSectionOf(path)) return true
  const alerts = path === '/alerts'
  const info = !alerts && NATIVE_INFO_RE.test(path)
  const room = !alerts && !info && NATIVE_ROOM_RE.test(path)
  const tabs = /^(?:conversations|messages|files|to-dos|triggers|automations|agents)$/
  for (const [k, v] of new URLSearchParams(search)) {
    if (alerts) {
      if (!/^(?:unread|cursor|page|direction|limit)$/.test(k)) return false
    } else if (path === '/threads') {
      if (k !== 'research' || (v !== 'new' && !NATIVE_UUID_RE.test(v))) return false
    } else if (path === '/unread-messages') {
      if (k !== 'channelId' || !NATIVE_UUID_RE.test(v)) return false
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
        if (path.includes('/replies/') || !tabs.test(v)) return false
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
}, navigationType: string, previousWebPath: string | null): boolean {
  if (location.hash || !hasAllowedNativeQuery(path, location.search)) return false
  if (navigationType === 'REPLACE' && previousWebPath === location.pathname) return false
  if (typeof location.state !== 'object' || location.state === null) return true
  const s = location.state as Record<string, unknown>
  if (s.interfaceChatPresenter === 'web' || typeof s.highlightCallId === 'string') return false
  return typeof s.highlightMessageId !== 'string' || NATIVE_UUID_RE.test(s.highlightMessageId)
}
