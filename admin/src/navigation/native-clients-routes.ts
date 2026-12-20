import { nativeClientsSections } from '../lib/native-shell'
import { nativeClientsSectionOf as sectionOf } from '@nessie/screen-bar'
export { NATIVE_CLIENTS_ROUTES, NATIVE_CLIENTS_SECTIONS, NATIVE_CONNECTED_MAIL_RE,
  nativeClientsSectionOf, type NativeClientsSection } from '@nessie/screen-bar'

/** Whether the installed build draws this address as a native Clients screen. */
export function isNativeClientsRoute(path: string, sections: ReadonlySet<string> = nativeClientsSections()): boolean {
  if (sections.size === 0) return false
  const section = sectionOf(path)
  return section !== null && sections.has(section)
}

/** Native filters and editor query changes replace the current history entry. */
export function replacesNativeClientsLocation(current: string, target: string): boolean {
  const pathname = current.split(/[?#]/, 1)[0] ?? ''
  return sectionOf(pathname) !== null && target.split(/[?#]/, 1)[0] === pathname
}
