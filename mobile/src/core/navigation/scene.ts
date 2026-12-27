import type { SignedInSession } from '../contract'
import type { NativeLocale } from '../../i18n/native'
import type { NavigationCopy } from './copy'
import type { Admittance } from './grants'
import type { HistoryChrome } from './history-bar'
import type { DrawnMenu } from './menu-controller'
import type { MenuSlot } from './menu-slots'
import type { NavEntry } from './presenter'
import { stackOf, topOf, type NavState } from './reducer'
import type { Sections } from './sections'

/** Everything a platform needs to draw the app's screens, read together so it never mixes two moments. */
export type CoreScene = {
  session: SignedInSession
  state: NavState
  sections: Sections
  copy: NavigationCopy
  locale: NativeLocale
  teamName: string | null
  /** The list column's history controls, only where a list has a column of its own. */
  history?: HistoryChrome
  /** The native session of a screen, or null while it has none. */
  owner(key: string): string | null
  menu(root: MenuSlot): DrawnMenu | null
}

/** What a platform asks for before it draws. */
export type SceneNeeds = {
  screens: readonly Admittance[]
  menus: readonly MenuSlot[]
}

/** One platform's way of showing a scene (`stack-publisher.ts`, `android-screens.ts`). */
export type ScenePresenter = {
  needs(state: NavState): SceneNeeds
  present(scene: CoreScene): void
  /** The platform counted this request and waits for a history that names it. */
  answer?(request: number): void
  /** App foreground/background transition for platform-specific memory residency. */
  setForeground?(foreground: boolean): void
  /** Drops off-screen retained tabs/entries under memory pressure or when entering background. */
  trimMemory?(background: boolean): void
  /** Nobody is signed in. `clearCached` also forgets the list kept for the next cold start. */
  leave(clearCached: boolean): void
}

/** Screens that belong to no visit. Their keys can never be a visit's. */
export const HOME_SCREEN = 'screen-home'
export const LIST_SCREEN = 'screen-list'

/** Tabs whose screens stay built, so a person returns to a tab as they left it. */
export const KEPT_TABS = 4

/** On iOS, keep only the active tab and the last visited tab hydrated to cap native VC memory. */
export const IOS_KEPT_TABS = 2

/** The tabs a person used last, the open one first. A new session starts with an empty list. */
export class RecentTabs {
  private generation = ''
  private keys: readonly string[] = []

  constructor(private readonly limit = KEPT_TABS) {}

  clear(): void {
    this.keys = []
  }

  use(state: NavState): readonly string[] {
    if (state.generation !== this.generation) {
      this.generation = state.generation
      this.keys = []
    }
    this.keys = [state.selected, ...this.keys.filter(key => key !== state.selected)]
      .filter(key => state.tabs.some(tab => tab.key === key)).slice(0, this.limit)
    return this.keys
  }

  /** Keeps only the active tab so inactive tabs can be evicted immediately. */
  trimTo(selected: string): void {
    this.keys = selected ? [selected] : []
  }
}

export const visitsOf = (state: NavState, tabs: readonly string[]): readonly NavEntry[] =>
  tabs.flatMap(tab => stackOf(state, tab))

/** The visit an event may act for: the screen on top, or the sheet over it. */
export const activeVisit = (state: NavState): NavEntry | null => state.sheet ?? topOf(state)
