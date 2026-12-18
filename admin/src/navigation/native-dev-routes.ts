import { nativeDevSections, nativeStackForm } from '../lib/native-shell'
import { devSectionForLayout, type NativeDevSection } from '@nessie/screen-bar'
export { NATIVE_DEV_ROUTES, NATIVE_DEV_SECTIONS, nativeDevQueryAllowed, type NativeDevSection } from '@nessie/screen-bar'

export function nativeDevSectionOf(path: string, besideList = nativeStackForm(undefined, 'dev') === 'pad'): NativeDevSection | null {
  return devSectionForLayout(path, besideList)
}

/** Whether the installed build draws this address as a native Dev screen. */
export function isNativeDevRoute(path: string, sections: ReadonlySet<string> = nativeDevSections()): boolean {
  if (sections.size === 0) return false
  const section = nativeDevSectionOf(path)
  return section !== null && sections.has(section)
}

/** A native Dev screen changing its own tab or filter replaces the current history entry. */
export function replacesNativeDevLocation(current: string, target: string): boolean {
  const pathname = current.split(/[?#]/, 1)[0] ?? ''
  return nativeDevSectionOf(pathname) !== null && target.split(/[?#]/, 1)[0] === pathname
}
