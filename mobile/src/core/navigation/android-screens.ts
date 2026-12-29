import { besideIn, pathnameOf } from './address'
import type { Admittance } from './grants'
import { menuTitle, type DrawnMenu } from './menu-controller'
import { menuSlotOf, type MenuSlot } from './menu-slots'
import type { NavEntry } from './presenter'
import { stackOf, topOf, type NavState } from './reducer'
import { KEPT_TABS, LIST_SCREEN, RecentTabs, type CoreScene, type SceneNeeds, type ScenePresenter } from './scene'
import { leadingOf, padListOf } from './stack-publisher'

/** One Compose view (`AndroidPagesModule.kt`): a screen, a section's list or a sheet. */
export type AndroidLayer = {
  /** Names the view, so a renewed session or a changed list never builds it again. */
  key: string
  /** The native session it draws with, or `menu/<slot>` for a list the core draws. */
  owner: string
  /** On screen, under a sheet too. The other layers wait unseen, already drawn. */
  shown: boolean
  /** The rows of a list, `{ model, revision }`. */
  column?: string
  /** What this layer adds to the colours (`PageLayout.kt`, `ShellColumns.kt`). */
  palette: Readonly<Record<string, string>>
}

export type AndroidView = {
  /** The open screen's address: it decides where the list beside it ends. Null while nobody is signed in. */
  address: string | null
  /** The section's list beside the screen, on a wide display. */
  list: AndroidLayer | null
  screens: readonly AndroidLayer[]
  sheet: AndroidLayer | null
}

const NOTHING: AndroidView = { address: null, list: null, screens: [], sheet: null }

/**
 * Shows the app's history on Android. Unlike UIKit, Compose holds no history of
 * its own: the core says which few screens stay built, and the React layer
 * (`AndroidScreenLayers.tsx`) mounts one view for each. The screen beneath the
 * open one is among them, so Back shows it at once.
 */
export class AndroidScreens implements ScenePresenter {
  private readonly recent: RecentTabs
  private readonly listeners = new Set<() => void>()
  private readonly columns = new Map<MenuSlot, { drawn: DrawnMenu; json: string }>()
  private view = NOTHING
  private backgrounded = false
  private trimmed = false

  constructor(maxTabs = KEPT_TABS) {
    this.recent = new RecentTabs(maxTabs)
  }

  getView = (): AndroidView => this.view

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  setForeground(foreground: boolean): void {
    this.backgrounded = !foreground
    if (foreground) this.trimmed = false
    else {
      this.recent.clear()
      this.columns.clear()
    }
  }

  trimMemory(): void {
    this.trimmed = true
    this.recent.clear()
    this.columns.clear()
  }

  needs(state: NavState): SceneNeeds {
    const mounted = this.mounted(state)
    const screens: Admittance[] = mounted.filter(entry => slotOf(entry) === null)
      .map(({ key, address }) => ({ key, path: address }))
    const list = !this.backgrounded && besideIn(state.layout, state.selected) ? padListOf(state) : null
    if (list?.path) screens.push({ key: LIST_SCREEN, path: list.path })
    if (state.sheet) screens.push({ key: state.sheet.key, path: state.sheet.address })
    const menus = [...mounted.map(slotOf), list?.slot].flatMap(slot => slot ? [slot] : [])
    return { screens, menus: [...new Set(menus)] }
  }

  present(scene: CoreScene): void {
    const { state, history } = scene
    const top = topOf(state)?.key
    const controls = history ? JSON.stringify(history) : null
    // A list that is a screen of its own gets them; so does the sidebar a page draws itself (`PageLayout.kt`).
    const beside: AndroidLayer['palette'] = controls === null ? {} : { sidebarHistory: controls }
    this.show({
      address: topOf(state)?.address ?? null,
      list: !this.backgrounded && besideIn(state.layout, state.selected)
        ? this.list(scene, controls === null ? {} : { history: controls }) : null,
      screens: this.mounted(state).flatMap(entry => this.screen(entry, entry.key === top, scene, beside) ?? []),
      sheet: state.sheet ? page(state.sheet, true, scene, { sheet: 'true' }) : null,
    })
  }

  leave(): void {
    this.recent.clear()
    this.columns.clear()
    this.trimmed = false
    this.show(NOTHING)
  }

  /**
   * In foreground, keeps the open tab's top and beneath screen plus recent tabs.
   * When backgrounded or under memory trim, keeps only the active screen so
   * hidden Compose views, RenderNodes, bitmaps, and SSE streams release at once.
   */
  private mounted(state: NavState): readonly NavEntry[] {
    if (this.backgrounded || this.trimmed) {
      return stackOf(state, state.selected).slice(-1)
    }
    return this.recent.use(state).flatMap(tab => stackOf(state, tab).slice(tab === state.selected ? -2 : -1))
  }

  private screen(
    entry: NavEntry, shown: boolean, scene: CoreScene, beside: AndroidLayer['palette'],
  ): AndroidLayer | null {
    const slot = slotOf(entry)
    const root = stackOf(scene.state, entry.tab)[0]?.key === entry.key
    // A family section's first screen stands over the tab bar; what it opened fills the window (`floor`).
    if (entry.tab.startsWith('family-')) {
      return page(entry, shown, scene, { familyRoot: String(root) })
    }
    // Nothing lies beneath a tab's first screen, so its bar has the team where another has Back.
    if (slot === null) return page(entry, shown, scene, root ? { ...beside, stackRoot: 'true' } : beside)
    return this.menu(slot, entry.key, shown, scene, {
      menuTitle: menuTitle(slot, scene.copy), menuLeading: leadingOf(scene.state, root),
    })
  }

  private list(scene: CoreScene, palette: AndroidLayer['palette']): AndroidLayer | null {
    const { slot, path } = padListOf(scene.state)
    if (slot) return this.menu(slot, LIST_SCREEN, true, scene, palette)
    const owner = path ? scene.owner(LIST_SCREEN) : null
    return owner ? { key: LIST_SCREEN, owner, shown: true, palette } : null
  }

  private menu(
    slot: MenuSlot, key: string, shown: boolean, scene: CoreScene, palette: AndroidLayer['palette'],
  ): AndroidLayer | null {
    const drawn = scene.menu(slot)
    if (!drawn) return null
    let column = this.columns.get(slot)
    if (column?.drawn.model !== drawn.model || column.drawn.revision !== drawn.revision) {
      column = { drawn, json: JSON.stringify({ model: drawn.model, revision: drawn.revision }) }
      this.columns.set(slot, column)
    }
    return { key, owner: `menu/${slot}`, shown, column: column.json, palette }
  }

  private show(view: AndroidView): void {
    this.view = view
    for (const listener of [...this.listeners]) listener()
  }
}

/** The list the core draws at this address, or null for a screen that reads for itself, such as Channels. */
const slotOf = (entry: NavEntry): MenuSlot | null =>
  entry.presenter === 'menu' && !entry.missing ? menuSlotOf(pathnameOf(entry.address)) : null

/** A screen that cannot draw its address is still a screen: it says so under its own Back. */
const page = (
  entry: NavEntry, shown: boolean, { copy, owner }: CoreScene, palette: AndroidLayer['palette'] = {},
): AndroidLayer | null => {
  const session = owner(entry.key)
  return session ? {
    key: entry.key, owner: session, shown,
    palette: entry.missing
      ? { ...palette, missingTitle: copy.missing.title, missingMessage: copy.missing.message } : palette,
  } : null
}
