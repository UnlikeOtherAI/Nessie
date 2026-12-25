import type AsyncStorage from '@react-native-async-storage/async-storage'
import { NATIVE_UUID_RE } from '@nessie/screen-bar'
import type { SavedNavigation } from './controller'
import { MAX_RECENT } from './history'
import { parseSnapshot } from './reducer'

/**
 * Where the app was, for the next cold start, and which groups of a list the
 * person closed. Addresses only: a pairing code, a token and the text of a
 * screen never get here (`publicAddress`). Sign-out clears the first of the two.
 */
const HISTORY_KEY = 'nessie.core.navigation.v1'
const FOLDS_KEY = 'nessie.core.menu-folds.v1'
const SAVE_AFTER_MS = 400

export type KeyValueStore = Pick<typeof AsyncStorage, 'getItem' | 'setItem' | 'removeItem'>
export type Report = (error: unknown) => void

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const parseSavedNavigation = (json: string | null): SavedNavigation | null => {
  if (json === null) return null
  let value: unknown
  try { value = JSON.parse(json) } catch { return null }
  if (!isRecord(value) || !isRecord(value.scope)) return null
  const { userId, organizationId, teamId } = value.scope
  const snapshot = parseSnapshot(value.snapshot)
  const recent = Array.isArray(value.recent) ? value.recent.filter((item): item is string =>
    typeof item === 'string' && NATIVE_UUID_RE.test(item)).slice(0, MAX_RECENT) : []
  return snapshot && typeof userId === 'string' && typeof organizationId === 'string' && typeof teamId === 'string'
    ? { scope: { userId, organizationId, teamId }, snapshot, ...(recent.length ? { recent } : {}) } : null
}

export class NavigationStorage {
  private pending: SavedNavigation | null = null
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly report: Report, private readonly store: KeyValueStore) {}

  async load(): Promise<SavedNavigation | null> {
    try {
      return parseSavedNavigation(await this.store.getItem(HISTORY_KEY))
    } catch (error) {
      this.report(error)
      return null
    }
  }

  /** A run of taps is written once. */
  save = (saved: SavedNavigation): void => {
    this.pending = saved
    this.timer ??= setTimeout(() => this.flush(), SAVE_AFTER_MS)
  }

  /** The app is leaving the front and may not come back. */
  flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    const { pending } = this
    this.pending = null
    if (pending) void this.store.setItem(HISTORY_KEY, JSON.stringify(pending)).catch(this.report)
  }

  clear(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.pending = null
    void this.store.removeItem(HISTORY_KEY).catch(this.report)
  }
}

/** Open and closed groups, by list and group. A device preference, like the web's own. */
export class FoldStorage {
  private choices: Record<string, boolean> = {}

  constructor(private readonly report: Report, private readonly store: KeyValueStore) {}

  async load(): Promise<void> {
    try {
      const value = JSON.parse(await this.store.getItem(FOLDS_KEY) ?? '{}') as unknown
      if (!isRecord(value)) return
      const stored = Object.fromEntries(Object.entries(value).filter(([, open]) => typeof open === 'boolean'))
      this.choices = { ...stored as Record<string, boolean>, ...this.choices }
    } catch (error) {
      this.report(error)
    }
  }

  expanded(menu: string, group: string, startsOpen: boolean): boolean {
    return this.choices[`${menu}/${group}`] ?? startsOpen
  }

  set(menu: string, group: string, open: boolean): void {
    this.choices = { ...this.choices, [`${menu}/${group}`]: open }
    void this.store.setItem(FOLDS_KEY, JSON.stringify(this.choices)).catch(this.report)
  }
}
