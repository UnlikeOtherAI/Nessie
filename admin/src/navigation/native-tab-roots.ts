/**
 * The address a native tab tap opens.
 *
 * The mobile shell names each tab by a web address it carries in its own
 * build (`mobile/src/lib/tabs.ts`) and hands that address to
 * `window.__nessieSelectTab`. Builds from before the admin overhaul
 * (2026-09-26) name the Admin tab by the area's old address, `/settings`,
 * which is now Your settings alone, so on those installed apps the Admin tab
 * opened a person's own settings and none of the organisation's sections.
 * A tab tap selects a section, not a page, so the old Admin tab's address
 * selects Admin's root. Only a tab tap goes through here: `/settings` as an
 * address still opens Your settings from the avatar menu, a link or a pushed
 * route.
 */
const RETIRED_NATIVE_TAB_ROOTS: ReadonlyMap<string, string> = new Map([
  ['/settings', '/admin'],
])

export const nativeTabRoot = (path: string): string =>
  RETIRED_NATIVE_TAB_ROOTS.get(path) ?? path
