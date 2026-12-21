import { nativeDevSections, nativeStackForm } from '../lib/native-shell'
import { devSectionForLayout, nativeDevQueryAllowed, type NativeDevSection } from '@nessie/screen-bar'
export { NATIVE_DEV_ROUTES, NATIVE_DEV_SECTIONS, nativeDevQueryAllowed, type NativeDevSection } from '@nessie/screen-bar'

export function nativeDevSectionOf(path: string, besideList = nativeStackForm(undefined, 'dev') === 'pad'): NativeDevSection | null {
  return devSectionForLayout(path, besideList)
}

/** Whether the installed build draws this address as a native Dev screen. */
export function isNativeDevRoute(path: string, sections: ReadonlySet<string> = nativeDevSections()): boolean {
  if (sections.size === 0) return false
  const section = nativeDevSectionOf(path)
  if (section === 'fleetDashboard' && sections.has('fleets') && /^\/dev\/builderella\/?$/.test(path)) return true
  if (!section || !sections.has(section) || path.includes('#') ||
    !nativeDevQueryAllowed(section, path.split('?')[1] ?? '')) return false
  if (!sections.has('session') && (section === 'machines' || section === 'machine')) {
    const view = new URLSearchParams(path.split('?')[1]).get('view')
    return section === 'machine' ? view === 'availability' : !view || view === 'capacity'
  }
  return true
}

/** A native Dev screen changing its own tab or filter replaces the current history entry. */
export function replacesNativeDevLocation(current: string, target: string): boolean {
  const pathname = current.split(/[?#]/, 1)[0] ?? ''
  const section = nativeDevSectionOf(pathname)
  return !!section && target.split(/[?#]/, 1)[0] === pathname &&
    !target.includes('#') && nativeDevQueryAllowed(section, target.split('?')[1] ?? '')
}
