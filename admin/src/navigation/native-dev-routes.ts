import { nativeDevSections } from '../lib/native-shell'

/**
 * The Dev screens an installed build can draw natively. The wire names match
 * `DevSection` in `mobile/modules/nessie-chat/ios/DevRoute.swift`; the build
 * advertises the ones it has in `window.__nessieNativeShell.nativeDev`.
 */
export const NATIVE_DEV_SECTIONS = ['work', 'ticket', 'sessionLog', 'machines', 'machine'] as const
export type NativeDevSection = typeof NATIVE_DEV_SECTIONS[number]

const ID = '[^/?#]+'

/** Which screen owns which address. The page keeps Dev's menu, failing CI and a native session's own screen. */
export const NATIVE_DEV_ROUTES: ReadonlyArray<{ section: NativeDevSection; pattern: RegExp }> = [
  { section: 'work', pattern: /^\/dev\/work\/?$/ },
  { section: 'sessionLog', pattern: new RegExp(`^/dev/work/${ID}/sessions/${ID}/?$`) },
  { section: 'ticket', pattern: new RegExp(`^/dev/work/${ID}/?$`) },
  { section: 'machines', pattern: /^\/dev\/machines\/?$/ },
  { section: 'machine', pattern: new RegExp(`^/dev/computers/${ID}/?$`) },
]

/** The screen that owns an address, whether or not this build draws it. */
export function nativeDevSectionOf(path: string): NativeDevSection | null {
  const clean = path.split(/[?#]/)[0] ?? ''
  return NATIVE_DEV_ROUTES.find(route => route.pattern.test(clean))?.section ?? null
}

/**
 * Whether the app draws a screen for this query. The Machines pages keep tabs
 * the app does not draw (live load, a computer's own sessions): those are the
 * same address with another `view`, and stay on the page. A computer's page
 * opens on its monitor, so only its Availability tab is the app's. The same
 * rule is `DevRoute.draws` in Swift.
 */
export function nativeDevQueryAllowed(section: NativeDevSection, search: string): boolean {
  const query = [...new URLSearchParams(search)]
  if (query.some(([name]) => name !== 'view') || query.length > 1) return false
  const view = query[0]?.[1] ?? null
  if (section === 'work') return view === null || view === 'open' || view === 'done'
  if (section === 'machines') return view === null || view === 'capacity'
  if (section === 'machine') return view === 'availability'
  return view === null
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
