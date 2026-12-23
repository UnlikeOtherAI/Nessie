/**
 * The Nessie Family screens an installed build can draw natively. The wire
 * names match `FamilySection` in
 * `mobile/modules/nessie-chat/ios/Family/FamilyRoute.swift` and
 * `mobile/modules/nessie-chat/android/.../family/FamilyRoute.kt`; a build
 * advertises the ones it has in `window.__nessieNativeShell.nativeFamily`,
 * and the page hands only those over. Every other family address stays the
 * page's own screen, pushed in the same stack: Home, one conversation, Helpers,
 * Notes, the Safe, Parents, Me and Help.
 */
export const NATIVE_FAMILY_SECTIONS = ['chats', 'lists', 'list', 'calendar'] as const
export type NativeFamilySection = typeof NATIVE_FAMILY_SECTIONS[number]

const ID = '[^/?#]+'

/** Order matters: a named address precedes the `:id` one beside it. */
export const NATIVE_FAMILY_ROUTES: ReadonlyArray<{ section: NativeFamilySection; pattern: RegExp }> = [
  { section: 'chats', pattern: /^\/family\/chat\/?$/ },
  { section: 'lists', pattern: /^\/family\/lists\/?$/ },
  { section: 'list', pattern: new RegExp(`^/family/lists/${ID}/?$`) },
  { section: 'calendar', pattern: /^\/family\/calendar\/?$/ },
]

/** The family screen that owns an address, whether or not this build draws it. */
export function familySectionOf(path: string): NativeFamilySection | null {
  const clean = path.split(/[?#]/)[0] ?? ''
  return NATIVE_FAMILY_ROUTES.find(route => route.pattern.test(clean))?.section ?? null
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * Whether the native screen handles every query parameter on this address.
 * An address with one it does not know stays on the page, which does.
 */
export function nativeFamilyQueryAllowed(section: NativeFamilySection, search: string): boolean {
  if (!search) return true
  const query = new URLSearchParams(search)
  const keys = [...query.keys()]
  if (keys.length === 0) return true
  if (keys.length > 1) return false
  const [key] = keys
  const value = query.get(key ?? '') ?? ''
  // Home's "Add" on Today and a link open a new entry on a day.
  if (section === 'calendar') return key === 'new' && DAY.test(value)
  return false
}

/** Whether an address is one a native family screen can stand for, its query included. */
export function isNativeFamilyAddress(address: string): NativeFamilySection | null {
  if (!address.startsWith('/') || /[#\\\u0000-\u001f]/.test(address)) return null
  const [path, search = ''] = address.split(/\?(.*)/s, 2)
  if (!path || path.includes('//')) return null
  const section = familySectionOf(path)
  return section && nativeFamilyQueryAllowed(section, search) ? section : null
}
