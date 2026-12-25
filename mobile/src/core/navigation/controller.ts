import type { NativeLocale } from '../../i18n/native'
import type { CoreNavigation, OpenIntent, SignedInSession } from '../contract'
import { canonicalAddress, pathnameOf, publicAddress, type CoreLayout } from './address'
import { resolveAddress } from './presenter'
import { navigationCopy, type NavigationCopy } from './copy'
import { EMPTY_HISTORY, recordPlace, recordRecent, type Arrival, type History } from './history'
import {
  emptyNavigation, reduceNavigation, snapshotOf, stackOf, topOf, type NavAction, type NavSnapshot, type NavState,
} from './reducer'
import { PEOPLE_PAGE, sectionsFor, type NavigationFacts, type Sections } from './sections'

/** Whose history a saved one is. Another person, organisation or team never opens it. */
export type NavigationScope = { userId: string; organizationId: string; teamId: string }
/** `recent` names the conversations last opened, newest first. */
export type SavedNavigation = { scope: NavigationScope; snapshot: NavSnapshot; recent?: readonly string[] }

export const scopeOf = (session: SignedInSession): NavigationScope => ({
  userId: session.me.user.id, organizationId: session.me.context.organizationId, teamId: session.me.context.teamId,
})

export const sameScope = (a: NavigationScope, b: NavigationScope): boolean =>
  a.userId === b.userId && a.organizationId === b.organizationId && a.teamId === b.teamId

export type NavigationView = {
  state: NavState
  sections: Sections | null
  history: { canBack: boolean; canForward: boolean }
  recent: readonly string[]
}

type Input = {
  app: 'nessie' | 'family'
  layout: CoreLayout
  locale: NativeLocale
  /** Takes an address that is no screen, such as an invitation. True when it was one. */
  enter?(address: string): boolean
  /** Says that the team keeps this person out of the section they asked for. They stay where they are. */
  refused?(): void
  /** Whether they manage the team's people all the same. Null when nobody can say now. */
  managesPeople?(): Promise<boolean | null>
  /** Called after every change of what a cold start would reopen. */
  save(saved: SavedNavigation): void
}

/**
 * The authority on which screens are open. It applies the team's own sections
 * to an address before the reducer sees it, keeps one-time instructions out of
 * the history, and holds an address that arrived before anybody was signed in.
 */
export class NavigationController implements CoreNavigation {
  private state: NavState
  private sections: Sections | null = null
  private session: SignedInSession | null = null
  private facts: NavigationFacts = {}
  private locale: NativeLocale
  private waiting: string | null = null
  private history: History = EMPTY_HISTORY
  private recent: readonly string[] = []
  private readonly intents = new Map<string, string>()
  private readonly listeners = new Set<() => void>()
  private view: NavigationView

  constructor(private readonly input: Input) {
    this.state = emptyNavigation(input.layout)
    this.locale = input.locale
    this.view = this.viewOf(null)
  }

  getView = (): NavigationView => this.view
  copy(): NavigationCopy { return navigationCopy(this.locale) }
  getLocale(): NativeLocale { return this.locale }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * A renewal, or `me` read again, keeps every screen. Another generation
   * starts at the first tab, or where this same person left the app when it is
   * a cold start and `saved` is theirs.
   */
  begin(session: SignedInSession, saved: SavedNavigation | null = null): void {
    const renewed = this.session?.generation === session.generation
    this.session = session
    if (!renewed) {
      this.facts = {}
      this.intents.clear()
      this.history = EMPTY_HISTORY
      this.recent = saved && sameScope(saved.scope, scopeOf(session)) ? saved.recent ?? [] : []
    }
    const sections = this.readSections()
    if (renewed) {
      this.apply({ type: 'tabs', tabs: sections.tabs })
      return
    }
    const snapshot = saved && sameScope(saved.scope, scopeOf(session)) ? allowed(saved.snapshot, sections) : null
    this.apply({ type: 'reset', generation: session.generation, tabs: sections.tabs, snapshot })
    const { waiting } = this
    this.waiting = null
    if (waiting !== null) this.link(waiting)
  }

  /** Nobody is signed in. Nothing of the last team stays in memory. */
  end(): void {
    this.session = null
    this.sections = null
    this.facts = {}
    this.intents.clear()
    this.history = EMPTY_HISTORY
    this.recent = []
    this.commit({ ...emptyNavigation(this.state.layout), nextKey: this.state.nextKey }, 'push')
  }

  /** What was read about the tabs: the person's project shortcuts, or who keeps the Safe. */
  learn(generation: string, facts: NavigationFacts): void {
    if (this.session?.generation !== generation) return
    this.facts = { ...this.facts, ...facts }
    this.apply({ type: 'tabs', tabs: this.readSections().tabs })
  }

  setLocale(locale: NativeLocale): void {
    if (locale === this.locale) return
    this.locale = locale
    if (this.session) this.apply({ type: 'tabs', tabs: this.readSections().tabs })
  }

  setLayout(layout: CoreLayout): void { this.apply({ type: 'layout', layout }) }

  /** What a native screen asked for. */
  open = (address: string, intent: OpenIntent = 'push'): void => {
    if (this.input.enter?.(address)) return
    this.travel(address, target => ({ type: 'open', address: target, intent }))
  }

  /** What came from outside: a push, a link, or a sign-in that names where it was going. */
  link = (address: string): void => {
    if (this.input.enter?.(address)) return
    if (!this.session) {
      this.waiting = address
      return
    }
    this.travel(address, target => ({ type: 'link', address: target }))
  }

  /** True when something closed. On Android an unused Back leaves the app. */
  back = (): boolean => this.apply({ type: 'back' })

  select = (tab: string): void => { this.apply({ type: 'select', tab }) }

  /** The list column's back and forward. Unlike Back, they cross sections. */
  travelHistory(step: -1 | 1): void {
    const index = this.history.index + step
    const address = this.history.entries[index]
    if (address === undefined || !this.sections) return
    this.history = { ...this.history, index }
    // Publishes the moved position also when that place is the one on screen.
    if (!this.apply({ type: 'revisit', address: this.sections.landing(address) })) this.publish()
  }

  /** The system's own Back gesture has finished; `key` is the screen it uncovered. */
  popped(key: string): void { this.apply({ type: 'popped', key }) }
  closeSheet(key: string): void { this.apply({ type: 'close-sheet', key }) }
  /** The screen of this visit cannot draw its address: it says so in its own place. */
  markMissing(key: string): void { this.apply({ type: 'missing', key }) }

  /**
   * A pairing code, a confirmation token or another one-time instruction that
   * came with the address of this visit, handed out once.
   */
  takeIntent(key: string): string | null {
    const intent = this.intentOf(key)
    this.intents.delete(key)
    return intent
  }

  /**
   * The same, left in place. It lasts for the first showing of its visit: when
   * another screen has been on top, or the screen went on to its plain
   * address, coming back does not run it again.
   */
  intentOf(key: string): string | null { return this.intents.get(key) ?? null }

  private travel(address: string, action: (target: string) => NavAction): void {
    const { sections } = this
    // Forwarded first: an older settings address may lead into a section this team does not have.
    const asked = canonicalAddress(address, this.state.layout)
    if (!sections || asked === null) return
    if (sections.denies(asked)) {
      if (pathnameOf(asked) === PEOPLE_PAGE && this.input.managesPeople) void this.askAboutPeople(address, action)
      else this.input.refused?.()
      return
    }
    const whole = sections.landing(asked)
    const shown = resolveAddress(whole, this.state.layout)?.address ?? publicAddress(whole)
    const before = this.state.nextKey
    this.apply(action(whole))
    const visit = this.state.sheet ?? stackOf(this.state).at(-1)
    if (!visit) return
    if (publicAddress(whole) === whole) {
      // The screen went on to its plain address: its instruction is spent.
      if (visit.address === shown && this.intents.delete(visit.key)) this.publish()
      return
    }
    // An address already on screen keeps its visit, and its instruction still has to run.
    if (this.state.nextKey > before || visit.address === shown) {
      this.intents.set(visit.key, whole)
      this.publish()
    }
  }

  private async askAboutPeople(address: string, action: (target: string) => NavAction): Promise<void> {
    const generation = this.session?.generation
    const managesPeople = await this.input.managesPeople?.()
    if (generation === undefined || this.session?.generation !== generation) return
    if (managesPeople) {
      this.learn(generation, { managesPeople })
      this.travel(address, action)
    } else if (managesPeople === false) this.input.refused?.()
  }

  private readSections(): Sections {
    if (!this.session) throw new Error('Tabs are read for a signed-in person only.')
    return this.sections = sectionsFor(this.input.app, this.session.me, this.copy(), this.facts)
  }

  private apply(action: NavAction): boolean {
    return this.commit(reduceNavigation(this.state, action), arrivalOf(action))
  }

  private commit(next: NavState, arrival: Arrival): boolean {
    if (next === this.state) return false
    const previous = topOf(this.state)
    this.state = next
    this.forgetShownIntents()
    this.record(previous?.key, arrival)
    this.publish()
    if (this.session) {
      const { recent } = this
      this.input.save({
        scope: scopeOf(this.session), snapshot: snapshotOf(next), ...(recent.length ? { recent } : {}),
      })
    }
    return true
  }

  private record(previousKey: string | undefined, arrival: Arrival): void {
    const top = this.session ? topOf(this.state) : null
    if (!top || top.missing) return
    const address = publicAddress(top.address)
    // Beside its list, Channels without a conversation is only on the way to one.
    if (this.state.layout.besideList && pathnameOf(address) === '/channels') return
    // The same visit with another address changed itself: that is no place to go back to.
    this.history = recordPlace(this.history, address, top.key === previousKey ? 'replace' : arrival)
    this.recent = recordRecent(this.recent, address)
  }

  private forgetShownIntents(): void {
    const { sheet } = this.state
    const top = stackOf(this.state).at(-1)
    for (const key of [...this.intents.keys()]) {
      if (key !== top?.key && key !== sheet?.key) this.intents.delete(key)
    }
  }

  private viewOf(sections: Sections | null): NavigationView {
    const { entries, index } = this.history
    return {
      state: this.state, sections, recent: this.recent,
      history: { canBack: index > 0, canForward: index < entries.length - 1 },
    }
  }

  private publish(): void {
    this.view = this.viewOf(this.sections)
    for (const listener of [...this.listeners]) listener()
  }
}

const arrivalOf = (action: NavAction): Arrival => {
  if (action.type === 'back' || action.type === 'popped' || action.type === 'close-sheet') return 'return'
  if (action.type === 'tabs' || action.type === 'layout') return 'replace'
  return action.type === 'open' && action.intent === 'replace' ? 'replace' : 'push'
}

/** A section the team switched off since the app was closed is not opened again. */
const allowed = (snapshot: NavSnapshot, sections: Sections): NavSnapshot => ({
  ...snapshot,
  stacks: Object.fromEntries(Object.entries(snapshot.stacks).map(([tab, stack]) =>
    [tab, stack.filter(address => sections.landing(address) === address)])),
})
