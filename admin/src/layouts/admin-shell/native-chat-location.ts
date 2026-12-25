import {
  hasAllowedNativeQuery, isComposePage, HOSTED_THREAD_TAB_RE as hostedThreadTab, NATIVE_INFO_RE, NATIVE_ROOM_INFO_RE,
  NATIVE_ROOM_RE, NATIVE_UUID_RE,
} from '@nessie/screen-bar'
import type { ChannelPanel } from '../../lib/interface/catalogue.generated'
import {
  isNativeAdminRoute, nativeStackForm, readNativeShellInfo, supportsConversationSections, type NativeShellInfo,
} from '../../lib/native-shell'
export { NATIVE_INFO_RE, NATIVE_ROOM_RE, NATIVE_UUID_RE, isNativeInboxPath } from '@nessie/screen-bar'

const nativeRoomTab = (tab: string, shell: NativeShellInfo | null): boolean => {
  if (shell?.platform === 'android' && shell.androidPages !== 2) {
    return supportsConversationSections(shell) && ['conversations', 'messages', 'files'].includes(tab)
  }
  // A direct link has no picker model to distinguish a reader from a manager.
  if (tab === 'triggers') return supportsConversationSections(shell)
  return ['conversations', 'messages', 'files', 'to-dos', 'automations', 'agents'].includes(tab)
}

function acceptsQuery(path: string, search: string, shell: NativeShellInfo | null): boolean {
  if (/^\/(?:admin|settings)\//.test(path) && path !== '/admin/finance') return isNativeAdminRoute(path + search, shell)
  const besideList = nativeStackForm(shell, 'dev') === 'pad' || shell?.formFactor === 'tablet'
  const room = NATIVE_ROOM_RE.test(path)
  const info = NATIVE_INFO_RE.test(path)
  const params = new URLSearchParams(search)
  const tab = room || info ? params.get('tab') : null
  if (tab !== null && !nativeRoomTab(tab, shell)) return false
  if (shell?.platform === 'android' && shell.androidPages === 2) {
    return isComposePage(path + search, besideList)
  }
  if (shell?.platform === 'android') {
    // The older RN presenter has only the room's own info and a limited set of panels.
    if (info) return !search && NATIVE_ROOM_INFO_RE.test(path)
    if (room && search && (params.size !== 1 || tab === null)) return false
  }
  return hasAllowedNativeQuery(path, search, besideList)
}

// The controller consumes the one-time intent from the real router location. Never
// put the pairing code or a confirmation token in a native address or screen.
export function nativePresentationLocation<T extends { pathname: string; search: string; hash: string }>(location: T) {
  if (location.pathname === '/admin/security') {
    const params = new URLSearchParams(location.search)
    if (params.has('authorize') || params.has('code')) {
      params.delete('authorize')
      params.delete('code')
      return { ...location, search: params.size ? '?' + params.toString() : '' }
    }
  }
  if (location.pathname === '/admin/personal/profile' && location.hash) {
    const hash = new URLSearchParams(location.hash.slice(1))
    if (hash.size === 1 && NATIVE_UUID_RE.test(hash.get('telephoneChallenge') ?? '')) {
      return { ...location, hash: '' }
    }
  }
  if (!['/admin/computers', '/admin/personal/computers'].includes(location.pathname)) return location
  const params = new URLSearchParams(location.search)
  if (location.hash) {
    const hash = new URLSearchParams(location.hash.slice(1))
    if (!params.has('accessChange') && !params.has('promotion')) return location
    if (hash.size === 1 && hash.get('confirmationToken')) return { ...location, hash: '' }
  }
  if (params.has('create') && params.getAll('code').length === 1 && /^\d{8}$/.test(params.get('code') ?? '')) {
    params.delete('code')
    return { ...location, search: '?' + params.toString() }
  }
  return location
}

/** The preview understands chat routes, compose, alerts, info, research and message jumps natively. */
export function canPresentNativeChatLocation(path: string, location: {
  pathname: string; search: string; hash: string; state?: unknown
}, navigationType: string, previousWebPath: string | null, shell = readNativeShellInfo()): boolean {
  if (location.hash || !acceptsQuery(path, location.search, shell)) return false
  if (navigationType === 'REPLACE' && previousWebPath === location.pathname) return false
  if (typeof location.state !== 'object' || location.state === null) return true
  const s = location.state as Record<string, unknown>
  if (s.interfaceChatPresenter === 'web' || typeof s.highlightCallId === 'string') return false
  return typeof s.highlightMessageId !== 'string'
    || ((shell?.platform !== 'android' || shell.androidPages === 2) && NATIVE_UUID_RE.test(s.highlightMessageId))
}

// The iPhone home owns its own thread, so it sends the complete internal
// address. Only these two web handoffs have no page-owned picker to consult.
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
