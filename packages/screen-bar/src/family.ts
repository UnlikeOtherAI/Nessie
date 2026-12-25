/**
 * The Nessie Family screens an installed build draws natively: every `/family*`
 * address. The wire names match `FamilySection` in
 * `mobile/modules/nessie-chat/ios/Family/FamilyRoute.swift` and
 * `mobile/modules/nessie-chat/android/.../family/FamilyRoute.kt`. A build that
 * still hosts the page advertises the ones it has in
 * `window.__nessieNativeShell.nativeFamily`, and the page hands only those over.
 */
export const NATIVE_FAMILY_SECTIONS = [
  'home', 'more', 'chats', 'newChat', 'chat', 'lists', 'list', 'calendar', 'notes', 'note', 'helpers', 'safe',
  'parents', 'people', 'child', 'childChat', 'childMemories', 'plan', 'me', 'help', 'setup',
] as const
export type NativeFamilySection = typeof NATIVE_FAMILY_SECTIONS[number]

const ID = '[^/?#]+'
const at = (pattern: string) => new RegExp(`^/family${pattern}/?$`)

/** Order matters: a named address precedes the `:id` one beside it. */
export const NATIVE_FAMILY_ROUTES: ReadonlyArray<{ section: NativeFamilySection; pattern: RegExp }> = [
  { section: 'home', pattern: at('') },
  // The apps' own list of what their tab bar has no room for. The web opens its More in place.
  { section: 'more', pattern: at('/more') },
  { section: 'chats', pattern: at('/chat') },
  { section: 'newChat', pattern: at('/chat/new') },
  { section: 'chat', pattern: at(`/chat/(?!new(?:/|$))${ID}(?:/threads/${ID}/replies/${ID})?`) },
  { section: 'lists', pattern: at('/lists') },
  { section: 'list', pattern: at(`/lists/${ID}`) },
  { section: 'calendar', pattern: at('/calendar') },
  { section: 'notes', pattern: at('/notes') },
  { section: 'note', pattern: at(`/notes/${ID}`) },
  { section: 'helpers', pattern: at('/helpers') },
  { section: 'safe', pattern: at('/safe') },
  { section: 'parents', pattern: at('/parents') },
  { section: 'people', pattern: at('/parents/people') },
  { section: 'plan', pattern: at('/parents/plan') },
  { section: 'child', pattern: at(`/parents/children/${ID}`) },
  { section: 'childChat', pattern: at(`/parents/children/${ID}/chats/${ID}`) },
  { section: 'childMemories', pattern: at(`/parents/children/${ID}/memories`) },
  { section: 'me', pattern: at('/me') },
  { section: 'help', pattern: at('/help') },
  { section: 'setup', pattern: at(`/setup(?:/${ID})?`) },
]

/** The family screen that owns an address, whether or not this build draws it. */
export function familySectionOf(path: string): NativeFamilySection | null {
  const clean = path.split(/[?#]/)[0] ?? ''
  return NATIVE_FAMILY_ROUTES.find(route => route.pattern.test(clean))?.section ?? null
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

type QueryRule = { value: (value: string) => boolean; repeats?: boolean }
const uuid: QueryRule = { value: value => UUID.test(value) }
const people: QueryRule = { value: value => value.length > 0, repeats: true }

/** The query parameters each screen reads. A section with no row reads none. */
const QUERIES: Partial<Record<NativeFamilySection, Readonly<Record<string, QueryRule>>>> = {
  // Home's "Add" on Today and a link open a new entry on a day.
  calendar: { new: { value: value => DAY.test(value) } },
  // New chat with people or helpers already chosen.
  newChat: { person: people, helper: people },
  // A link to a message, and a notification about a call.
  chat: { message: uuid, messageId: uuid, incomingCall: uuid },
  child: { tab: { value: value => /^[a-z]+$/.test(value) } },
  helpers: { tab: { value: value => /^[a-z]+$/.test(value) } },
  safe: { tab: { value: value => /^[a-z]+$/.test(value) } },
}

/** Whether the native screen handles every query parameter on this address. */
export function nativeFamilyQueryAllowed(section: NativeFamilySection, search: string): boolean {
  if (!search) return true
  const query = new URLSearchParams(search)
  const rules = QUERIES[section] ?? {}
  return [...new Set(query.keys())].every(key => {
    const rule = Object.hasOwn(rules, key) ? rules[key] : undefined
    const values = query.getAll(key)
    return rule !== undefined && (rule.repeats === true || values.length === 1) && values.every(rule.value)
  })
}

/** Whether an address is one a native family screen can stand for, its query included. */
export function isNativeFamilyAddress(address: string): NativeFamilySection | null {
  if (!address.startsWith('/') || /[#\\\u0000-\u001f]/.test(address)) return null
  const [path, search = ''] = address.split(/\?(.*)/s, 2)
  if (!path || path.includes('//')) return null
  const section = familySectionOf(path)
  return section && nativeFamilyQueryAllowed(section, search) ? section : null
}
