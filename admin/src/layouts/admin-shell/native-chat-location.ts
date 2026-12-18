import { hasAllowedNativeQuery, NATIVE_UUID_RE } from '@nessie/screen-bar'
import { nativeStackForm, readNativeShellInfo } from '../../lib/native-shell'
export { NATIVE_INFO_RE, NATIVE_ROOM_RE, NATIVE_UUID_RE, isNativeInboxPath } from '@nessie/screen-bar'

/** The preview understands chat routes, compose, alerts, info, research and message jumps natively. */
export function canPresentNativeChatLocation(path: string, location: {
  pathname: string; search: string; hash: string; state?: unknown
}, navigationType: string, previousWebPath: string | null): boolean {
  if (location.hash || !hasAllowedNativeQuery(path, location.search,
    nativeStackForm(undefined, 'dev') === 'pad' || readNativeShellInfo()?.formFactor === 'tablet')) return false
  if (navigationType === 'REPLACE' && previousWebPath === location.pathname) return false
  if (typeof location.state !== 'object' || location.state === null) return true
  const s = location.state as Record<string, unknown>
  if (s.interfaceChatPresenter === 'web' || typeof s.highlightCallId === 'string') return false
  return typeof s.highlightMessageId !== 'string' || NATIVE_UUID_RE.test(s.highlightMessageId)
}
