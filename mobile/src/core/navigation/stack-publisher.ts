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
import { topOf, type NavState } from './reducer'
import {
  HOME_SCREEN, LIST_SCREEN, RecentTabs, visitsOf, type CoreScene, type SceneNeeds, type ScenePresenter,
} from './scene'

/** What the iPad's sections column shows beyond the tabs themselves. */
export type StackChrome = {
  copy: NativeCopy
  badges: Partial<Record<string, number>>
  offers: CreationOffers
}

type Send = (message: NativeStackMessage) => void
type StackKind = NativeStackEntry['kind']

/** Nessie Family's chats and notes stand beside the open one, as on the web (`FamilySplitLayout.tsx`). */
const FAMILY_CHATS = '/family/chat'
const FAMILY_NOTES = '/family/notes'
/** The native lists that mark their open row, so each is told what is open. */
const MARKS_OPEN: ReadonlySet<string> = new Set([FAMILY_CHATS, FAMILY_NOTES])

/** Sections whose iPad list is a native view with its own reads, by the address its session is for. */
const NATIVE_LISTS: Readonly<Record<string, string>> = {
  projects: '/projects', finance: '/finance', 'family-chat': FAMILY_CHATS, 'family-notes': FAMILY_NOTES,
}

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

/** The address open beside a list that marks its row. */
export const openBeside = (state: NavState, listPath: string | undefined): string | undefined =>
  listPath && MARKS_OPEN.has(listPath) ? topOf(state)?.address : undefined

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
  private readonly recent = new RecentTabs()
  private readonly sent = new Map<string, string>()
  private generation = ''
  private answered = 0
  private scene: CoreScene | null = null

  constructor(private readonly send: Send, private chrome: StackChrome) {}

  /** The last Channels list of this device, up before anybody is signed in. */
  showCachedHome(endpoint: string): void { this.send({ t: 'cachedHome', endpoint }) }

  needs(state: NavState): SceneNeeds {
    const visits = visitsOf(state, this.recent.use(state))
    const { besideList } = state.layout
    const kind = (entry: NavEntry) => kindOf(entry, besideIn(state.layout, entry.tab))
    const screens: Admittance[] = visits.filter(entry => kind(entry) === 'page')
      .map(({ key, address }) => ({ key, path: address }))
    const channels = state.tabs.some(tab => tab.key === 'channels')
    if (channels && (besideList || visits.some(entry => kindOf(entry, false) === 'home'))) {
      screens.push({ key: HOME_SCREEN, path: '/channels-home' })
    }
    const list = besideList ? padListOf(state) : null
    if (list?.path) screens.push({ key: LIST_SCREEN, path: list.path })
    if (state.sheet) screens.push({ key: state.sheet.key, path: state.sheet.address })
    const menus = visits.flatMap(entry => kind(entry) === 'menu' ? [menuSlotOf(pathnameOf(entry.address))] : [])
    const column = clientsColumnOf(state)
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
    const live = visitsOf(state, this.recent.use(state))
    return {
      t: 'stack', answered: this.answered, generation: state.generation, tab: state.selected,
      entries: visitsOf(state, [state.selected]).map((entry, index) => this.entry(entry, index, scene)),
      live: live.map(({ key }) => key), ...(clientsColumnOf(state) ? { clientsSplit: true } : {}),
    }
  }

  private entry(entry: NavEntry, index: number, scene: CoreScene): NativeStackEntry {
    const { key, address } = entry
    const { copy, state } = scene
    const kind = kindOf(entry, besideIn(state.layout, entry.tab))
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
    for (const slot of this.needs(state).menus) {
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
    const current = openBeside(state, list.path)
    this.tell('list', {
      t: 'list', section: list.section, generation: state.generation, ...(owner ? { owner } : {}),
      ...(current ? { current } : {}),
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
