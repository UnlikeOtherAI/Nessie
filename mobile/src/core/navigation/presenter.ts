import { isComposePage, isComposeSheet, NATIVE_ROOM_RE } from '@nessie/screen-bar'
import type { CoreEntry, Presenter } from '../contract'
import {
  canonicalAddress, layoutAt, pathnameOf, publicAddress, queryOf, REQUIRED_APPS, withQuery, type CoreLayout,
} from './address'

/** A visited address. `missing` draws the app's own "can't open this here" screen. */
export type NavEntry = CoreEntry & { missing: boolean }

/** Lists the core or the section draws from a menu model: the phone roots, and Dev's list of sessions. */
export const MENU_ROOTS = ['/channels', '/comms', '/dev', '/dev/sessions', '/admin', '/settings'] as const
const menuRoots: ReadonlySet<string> = new Set(MENU_ROOTS)
/** Lists that are a screen of their own on every layout, not the column beside one. */
const listScreens: ReadonlySet<string> = new Set(['/channels', '/dev/sessions'])

const isSheet = (address: string, layout: CoreLayout): boolean =>
  // SwiftUI writes a new message in a sheet; Compose gives it a screen of its own.
  isComposeSheet(address) || address === REQUIRED_APPS
    || (layout.platform === 'ios' && pathnameOf(address) === '/channels/new')

/** Which of the app's presenters draws an address, or null when none does. */
export const presenterOf = (address: string, shell: CoreLayout): Presenter | null => {
  const layout = layoutAt(address, shell)
  if (isSheet(address, layout)) return 'sheet'
  const path = pathnameOf(address)
  if (menuRoots.has(path) && (!layout.besideList || listScreens.has(path))) return 'menu'
  if (!isComposePage(address, layout.besideList)) return null
  return NATIVE_ROOM_RE.test(path) ? 'chat' : 'page'
}

/**
 * The part of an address a screen can read. The web ignores a query field it does not know, a value it cannot use
 * and a field said twice; the address tables refuse the whole address instead, which would show "can't open this
 * here" for a page the app does have. Fields are kept in order, each one only when a screen still claims the address.
 */
const readableAddress = (address: string, layout: CoreLayout): string => {
  const path = address.split(/[?#]/, 1)[0] ?? address
  const fields = [...new URLSearchParams(queryOf(address))]
  if (!fields.length || presenterOf(address, layout)) return address
  const written = (kept: readonly [string, string][]): string =>
    withQuery(path, new URLSearchParams(kept.map(field => [...field])))
  if (presenterOf(path, layout)) {
    return written(fields.reduce<[string, string][]>((kept, field) =>
      presenterOf(written([...kept, field]), layout) ? [...kept, field] : kept, []))
  }
  // A page that needs one of its fields is claimed only while that field is there.
  const needed = fields.find(field => presenterOf(written([field]), layout))
  if (!needed) return address
  return written(fields.reduce<[string, string][]>((kept, field) =>
    field !== needed && presenterOf(written([...kept, field]), layout) ? [...kept, field] : kept, [needed]))
}

export type Resolved = { address: string; presenter: Presenter; missing: boolean }

/** Null only for a value that is no address inside the app. */
export const resolveAddress = (value: unknown, layout: CoreLayout): Resolved | null => {
  const canonical = canonicalAddress(value, layout)
  if (canonical === null) return null
  const address = readableAddress(publicAddress(canonical), layout)
  const presenter = presenterOf(address, layout)
  return { address, presenter: presenter ?? 'page', missing: presenter === null }
}
