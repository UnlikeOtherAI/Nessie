import type { NativeCopy } from '../../i18n/native'
import type { CreationOffers } from '../../lib/native-creation-menu'
import {
  nativeStackSections, type NativeStackBar, type NativeStackEntry, type NativeStackMessage,
} from '../../lib/native-stack'
import { besideIn, pathnameOf } from './address'
import type { Admittance } from './grants'
import { menuTitle } from './menu-controller'
import { menuSlotOf, type MenuSlot } from './menu-slots'
import type { NavEntry } from './presenter'
import { stackOf, topOf, type NavState } from './reducer'
import {
  HOME_SCREEN, IOS_KEPT_TABS, LIST_SCREEN, RecentTabs, visitsOf, type CoreScene, type SceneNeeds,
  type ScenePresenter,
} from './scene'

/** What the iPad's sections column shows beyond the tabs themselves. */
export type StackChrome = {
  copy: NativeCopy
  badges: Partial<Record<string, number>>
  offers: CreationOffers
}

type Send = (message: NativeStackMessage) => void
type StackKind = NativeStackEntry['kind']

/** Sections whose iPad list is a native view with its own reads, by the address its session is for. */
const NATIVE_LISTS: Readonly<Record<string, string>> = { projects: '/projects', finance: '/finance' }

const sectionOf = (tab: string): string => tab.startsWith('project:') ? 'projects' : tab

/** Your settings has no tab, so its list stands beside a settings page whichever tab opened it. */
const inSettings = (state: NavState): boolean =>
  pathnameOf(topOf(state)?.address ?? '').startsWith('/settings/')

/** The iPad's list column: a list the core draws, a native one, the Channels list, or none. */
export const padListOf = (state: NavState): { section: string | null; slot?: MenuSlot; path?: string } => {
  if (inSettings(state)) return { section: 'settings', slot: '/settings' }
  const section = sectionOf(state.selected)
  if (section === 'channels') return { section }
  const path = NATIVE_LISTS[section]
  if (path) return { section, path }
  const slot = menuSlotOf(`/${section}`)
  return slot ? { section, slot } : { section: null }
}

/** A phone held sideways: the Clients list in a column beside its screens (`PhoneStackClientsColumn.swift`). */
const clientsColumnOf = (state: NavState): MenuSlot | null =>
  !state.layout.besideList && besideIn(state.layout, state.selected) ? menuSlotOf('/comms') : null

const kindOf = (entry: NavEntry, besideList: boolean): StackKind => {
  if (entry.missing) return 'missing'
  if (pathnameOf(entry.address) === '/channels') return besideList ? 'floor' : 'home'
  return entry.presenter === 'menu' ? 'menu' : 'page'
}

/**
 * Tells the iOS stack (`PhoneStackCore.swift`) what is open. Every message is
 * worked out from the whole scene and sent only when it differs from the last
 * one of its kind, so publishing twice costs nothing and order is the only
 * thing to get right: a session, then what names its owner, then the history.
 */
export class StackPublisher implements ScenePresenter {
  private readonly recent = new RecentTabs(IOS_KEPT_TABS)
  private readonly sent = new Map<string, string>()
  private generation = ''
  private answered = 0
  private backgrounded = false
  private scene: CoreScene | null = null

  constructor(private readonly send: Send, private chrome: StackChrome) {}

  /** The last Channels list of this device, up before anybody is signed in. */
  showCachedHome(endpoint: string): void { this.send({ t: 'cachedHome', endpoint }) }

  setForeground(foreground: boolean): void {
    this.backgrounded = !foreground
  }

  trimMemory(background: boolean): void {
    this.backgrounded ||= background
    if (this.scene) this.recent.trimTo(this.scene.state.selected)
  }

  /**
   * Entries that keep live native sessions and SwiftUI view graphs.
   * Foreground keeps the top 2 screens of the active tab (for smooth edge-swipe Back)
   * plus the top screen of at most 1 recent inactive tab; background keeps only the active top screen.
   */
  private hydrated(state: NavState): readonly NavEntry[] {
    if (this.backgrounded) {
      this.recent.trimTo(state.selected)
      return stackOf(state, state.selected).slice(-1)
    }
    return this.recent.use(state).flatMap(tab => stackOf(state, tab).slice(tab === state.selected ? -2 : -1))
  }

  needs(state: NavState): SceneNeeds {
    const visits = this.hydrated(state)
    const { besideList } = state.layout
    const kind = (entry: NavEntry) => kindOf(entry, besideIn(state.layout, entry.tab))
    const screens: Admittance[] = visits.filter(entry => kind(entry) === 'page')
      .map(({ key, address }) => ({ key, path: address }))
    const channels = state.tabs.some(tab => tab.key === 'channels')
    if (channels && (besideList || visits.some(entry => kindOf(entry, false) === 'home'))) {
      screens.push({ key: HOME_SCREEN, path: '/channels-home' })
    }
    const list = besideList && !this.backgrounded ? padListOf(state) : null
    if (list?.path) screens.push({ key: LIST_SCREEN, path: list.path })
    if (state.sheet) screens.push({ key: state.sheet.key, path: state.sheet.address })
    const menus = visits.flatMap(entry => kind(entry) === 'menu' ? [menuSlotOf(pathnameOf(entry.address))] : [])
    const column = this.backgrounded ? null : clientsColumnOf(state)
    return { screens, menus: [...new Set([...menus, list?.slot, column])].flatMap(slot => slot ? [slot] : []) }
  }

  present(scene: CoreScene): void {
    this.scene = scene
    const { state } = scene
    if (state.generation !== this.generation) {
      this.sent.clear()
      this.generation = state.generation
    }
    const home = scene.owner(HOME_SCREEN)
    if (home) this.tell('home', { t: 'home', owner: home, generation: state.generation })
    this.tellMenus(scene)
    if (state.layout.besideList) this.tellColumns(scene)
    else if (clientsColumnOf(state)) this.tellColumnBar(scene, scene.copy.tabs.comms)
    this.tell('stack', this.history(scene))
  }

  /**
   * The stack counted this request. The history that answers it goes out even
   * when nothing changed, because the stack waits for it.
   */
  answer(request: number): void { this.answered = Math.max(this.answered, request) }

  setChrome(chrome: StackChrome): void {
    this.chrome = chrome
    if (this.scene?.state.layout.besideList) this.tellColumns(this.scene)
  }

  leave(clearCached: boolean): void {
    this.scene = null
    this.generation = ''
    this.sent.clear()
    this.send({ t: 'reset', clearCached })
  }

  private history(scene: CoreScene): NativeStackMessage {
    const { state } = scene
    const live = this.hydrated(state)
    const liveKeys = new Set(live.map(({ key }) => key))
    return {
      t: 'stack', answered: this.answered, generation: state.generation, tab: state.selected,
      entries: visitsOf(state, [state.selected]).map((entry, index) =>
        this.entry(entry, index, scene, liveKeys.has(entry.key))),
      live: live.map(({ key }) => key), ...(clientsColumnOf(state) ? { clientsSplit: true } : {}),
    }
  }

  private entry(entry: NavEntry, index: number, scene: CoreScene, hydrated: boolean): NativeStackEntry {
    const { key, address } = entry
    const { copy, state } = scene
    const kind = kindOf(entry, besideIn(state.layout, entry.tab))
    if (!hydrated) return { kind: 'deferred', key, address }
    if (kind === 'home' || kind === 'floor') return { kind, key, address }
    if (kind === 'menu') {
      const slot = menuSlotOf(pathnameOf(address))
      if (!slot) return { kind, key, address }
      return { kind, key, address, owner: slot, bar: menuBar(scene, menuTitle(slot, copy), index === 0) }
    }
    const owner = kind === 'page' ? scene.owner(key) : null
    return owner ? { kind, key, address, owner }
      : { kind: 'missing', key, address, title: copy.missing.title, message: copy.missing.message }
  }

  private tellMenus(scene: CoreScene): void {
    const { state } = scene
    const menus = this.needs(state).menus
    // UIKit can evict hidden menus. A recreated list may start at the same revision.
    const active = new Set(menus.map(slot => `menu${slot}`))
    for (const key of this.sent.keys()) {
      if (key.startsWith('menu') && !active.has(key)) this.sent.delete(key)
    }
    for (const slot of menus) {
      const menu = scene.menu(slot)
      if (!menu) continue
      const message = {
        t: 'menu', owner: slot, generation: state.generation, revision: menu.revision, model: menu.model,
        own: state.layout.besideList || slot === clientsColumnOf(state),
      } as const
      // The rows are not compared again: a changed list has a new revision.
      this.tell(`menu${slot}`, message, `${menu.revision} ${String(message.own)}`)
    }
  }

  private tellColumns(scene: CoreScene): void {
    const { state, sections } = scene
    const list = padListOf(state)
    const owner = list.path ? scene.owner(LIST_SCREEN) : null
    this.tell('list', {
      t: 'list', section: list.section, generation: state.generation, ...(owner ? { owner } : {}),
    })
    const { copy, badges, offers } = this.chrome
    this.tell('sections', nativeStackSections(sections.tabs, state.selected, badges, copy, offers))
    const title = list.slot ? menuTitle(list.slot, scene.copy)
      : sections.tabs.find(tab => tab.key === state.selected)?.title ?? ''
    this.tellColumnBar(scene, title)
    if (scene.history) this.tell('history', { t: 'history', history: scene.history })
  }

  private tellColumnBar(scene: CoreScene, title: string): void {
    this.tell('bar', { t: 'bar', bar: menuBar(scene, title, true) })
  }

  private tell(kind: string, message: NativeStackMessage, version = JSON.stringify(message)): void {
    if (this.sent.get(kind) === version) return
    this.sent.set(kind, version)
    this.send(message)
  }
}

const menuBar = ({ copy, teamName }: CoreScene, title: string, root: boolean): NativeStackBar => ({
  title, leading: root ? 'team' : 'back', teamLabel: teamName ?? copy.bar.team, accountLabel: copy.bar.account,
})
