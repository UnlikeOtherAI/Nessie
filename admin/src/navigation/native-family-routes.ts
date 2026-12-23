import { familySectionOf, isNativeFamilyAddress, type NativeFamilySection } from '@nessie/screen-bar'

import { nativeFamilySections } from '../lib/native-shell'

export {
  NATIVE_FAMILY_ROUTES,
  NATIVE_FAMILY_SECTIONS,
  nativeFamilyQueryAllowed,
  type NativeFamilySection,
} from '@nessie/screen-bar'

/** The family screen that owns an address, whether or not the installed build draws it. */
export const nativeFamilySectionOf = (path: string): NativeFamilySection | null => familySectionOf(path)

/**
 * Whether the installed Nessie Family app draws this address as a native
 * screen: the address is one of the shared table's, query included, and the
 * build advertised its section. Everything else is the page's own screen.
 */
export function isNativeFamilyRoute(
  address: string,
  sections: ReadonlySet<string> = nativeFamilySections(),
): boolean {
  if (sections.size === 0) return false
  const section = isNativeFamilyAddress(address)
  return section !== null && sections.has(section)
}

/**
 * A native family screen that changes only its own query (the calendar closing
 * a new entry's day) replaces the history entry it stands on.
 */
export function replacesNativeFamilyLocation(current: string, target: string): boolean {
  const pathname = current.split(/[?#]/, 1)[0] ?? ''
  const targetPath = target.split(/[?#]/, 1)[0] ?? ''
  return pathname === targetPath && familySectionOf(pathname) !== null && isNativeFamilyAddress(target) !== null
}
