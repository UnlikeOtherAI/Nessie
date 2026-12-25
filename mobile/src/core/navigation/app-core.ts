import type { AdminHostHandle, AdminHostNotice, AdminHostProps } from '../../admin-host'
import type { NativeLocale } from '../../i18n/native'
import type {
  CoreService, CoreServiceContext, NessieSessionModule, SessionOutcome, SignedInSession, TeamChoice,
} from '../contract'
import { LinkRouter } from '../links/router'
import type { LinkConfig } from '../links/classify'
import { SHELL_SLOTS, startServices, type ShellSlots } from '../services'
import type { Setting } from '../services/settings'
import { PersonRecord } from '../session/person-record'
import { createSessionRequest, SessionEndedError, type SessionRequest } from '../session/request'
import { SessionStore, type SessionChange } from '../session/store'
import { activeTeam, grantTeams, interfaceOfApp, reachableTeams } from '../session/teams'
import { ScreenActions } from './actions'
import { type CoreLayout, besideIn, callIn } from './address'
import { adminShellOf } from './admin-shell'
import type { ShellChrome } from './chrome'
import { NavigationController, type SavedNavigation } from './controller'
import { fill } from './copy'
import { readManagesPeople, readNavigationFacts } from './facts'
import { releaseLater, ScreenGrants, type GrantModule } from './grants'
import { AccessHold } from './hold'
import { RecentNames } from './history-bar'
import { MenuController, type MailboxOrders } from './menu-controller'
import type { MenuSource } from './menu-model'
import { menuSlotOf, type MenuSlot } from './menu-slots'
import { readData, readTotal } from './read'
import { stackOf, topOf } from './reducer'
import type { ScenePresenter } from './scene'
import { savedOrder } from './sections'
import { saveSectionOrder } from './section-order'
import { historyRequest, stackRequest, type NativeRequest, type StackShell } from './shell-requests'
import type { FoldStorage, NavigationStorage } from './storage'

/** The native module of the open platform, as far as the core speaks to it. */
export type ScreenModule = GrantModule & {
  accounts(owner: string, json: string): void
  adminScreen?(owner: string, snapshot: string): void
}

export type { NativeRequest }

export type AppCoreConfig = {
  links: LinkConfig
  appName: string
  apiOrigin: string
  session: NessieSessionModule
  screens: ScreenModule
  presenter: ScenePresenter
  chrome: ShellChrome
  /** The rows of every section list the core draws (`menu-sources.ts`). */
  menus: Readonly<Record<MenuSlot, MenuSource>>
  layout: CoreLayout
  locale: NativeLocale
  storage: Pick<NavigationStorage, 'load' | 'save' | 'clear' | 'flush'>
  folds: Pick<FoldStorage, 'load' | 'expanded' | 'set'>
  orders?: MailboxOrders
  /** Forgets what native code kept for the next cold start: the last list, and at sign-out the colours too. */
  forget(everything: boolean): void
  /** Somebody is signed in, so a cold start may draw the last list before the session answers. */
  remember(): void
  openOutside(url: string): void
  ownConsent(url: string): boolean
  report(error: unknown): void
  slots?: ShellSlots
  /** What runs while somebody is signed in. */
  services?: readonly CoreService[]
  release?(run: () => void): () => void
}

/**
 * The app without a page: who is signed in, which screens are open, and what
 * the native side is told about both. Everything it holds is worked out again
 * from the session and the history, so `present` may run at any time.
 */
export class AppCore {
  readonly store: SessionStore
  readonly navigation: NavigationController
  readonly request: SessionRequest
  readonly record: PersonRecord
  readonly links: LinkRouter
  readonly chrome: ShellChrome
  readonly slots: ShellSlots
  readonly hold = new AccessHold(() => this.slots.access?.held() ?? null)
  private readonly grants: ScreenGrants
  private readonly menus: MenuController
  private readonly actions: ScreenActions
  private readonly recentNames = new RecentNames(
    () => readData(this.request, '/api/v1/messaging/channels'), () => this.present(), error => this.reportRead(error))
  private readonly foreground = new Set<(foreground: boolean) => void>()
  private readonly notices = new Set<(notice: AdminHostNotice) => void>()
  private readonly teamPickers = new Set<() => void>()
  private started: Promise<void> | undefined
  private saved: SavedNavigation | null = null
  /** The generation whose services run and whose tabs were read. */
  private running = ''
  private order = ''
  private stopServices: (() => void) | undefined
  private cancelRelease: (() => void) | undefined
  private admin: AdminHostHandle | null = null
  private editor: string | null = null

  constructor(private readonly config: AppCoreConfig) {
    const { apiOrigin, chrome, folds, layout, links, locale, report, screens, session, storage } = config
    this.chrome = chrome
    this.slots = config.slots ?? SHELL_SLOTS
    this.store = new SessionStore(session, report)
    this.request = createSessionRequest(this.store, apiOrigin)
    this.record = new PersonRecord(this.store, this.request)
    this.navigation = new NavigationController({
      app: links.app, layout, locale, save: storage.save,
      enter: address => this.slots.enter?.(this, address) ?? false,
      refused: () => this.say(this.navigation.copy().sections.denied),
      managesPeople: () => readManagesPeople(this.signedIn(), this.request, this.failed),
    })
    this.grants = new ScreenGrants({
      module: screens, adminUrl: links.adminUrl, apiOrigin, report,
      browser: () => this.slots.browser?.clientId() ?? null,
      teams: ({ me }) => grantTeams(me, interfaceOfApp(links.app), this.navigation.copy().bar.team),
    })
    this.menus = new MenuController({
      sources: config.menus, folds, orders: config.orders, open: address => this.navigation.open(address),
      read: Object.assign((path: string) => readData(this.request, path),
        { total: (path: string) => readTotal(this.request, path) }),
      write: (path, body) => readData(this.request, path, { method: 'POST', body }),
      report: this.reportRead,
    })
    this.actions = new ScreenActions({
      navigation: this.navigation, grants: this.grants, report,
      session: this.store.session,
      accounts: () => this.store.accounts(),
      sendAccounts: (owner, json) => screens.accounts(owner, json),
      switchAccount: async ({ slot }) => { this.settled(await this.store.switchAccount(slot)) },
      switchTeam: async teamId => {
        const { me } = this.signedIn()
        const team = reachableTeams(me, interfaceOfApp(links.app)).find(({ id }) => id === teamId)
        if (team && !team.active) await this.switchTeam(team.choice)
      },
      signOut: () => this.signOut(),
      renew: async () => { await this.store.restore(this.signedIn().slot) },
      admin: () => this.admin, follow: url => this.links.follow(url),
      editing: (owner, busy) => {
        if (busy) this.editor = owner
        else if (this.editor === owner) this.editor = null
        this.links.hold(this.editor !== null)
      },
      openTeamPicker: () => this.openTeamPicker(),
      openBrowser: () => this.openBrowser(),
      showBrowser: (screen, thread) => this.slots.browser?.show(screen, thread),
      sent: value => this.slots.sent?.(value),
      pictureReplaced: () => this.chrome.pictureReplaced('person'),
      access: () => this.slots.access,
      change: (setting, value) => this.changeSetting(setting, value),
    })
    this.links = new LinkRouter(links, {
      signedIn: () => this.store.session() !== null,
      open: this.navigation.link,
      request: this.request,
      team: () => activeTeam(this.signedIn().me, interfaceOfApp(links.app))?.choice ?? null,
      switchTeam: async (choice, address) => (await this.switchTeam(choice, address)).kind === 'signed-in',
      refused: () => this.say(this.navigation.copy().missing.title),
      failed: this.failed,
      signInReturned: url => {
        if (this.slots.signInReturned) this.slots.signInReturned(this, url)
        else this.unowned('a sign-in that came back after a restart')
      },
      consentReturned: url => this.admin?.consentReturned(url) ?? null,
      ownConsent: config.ownConsent, openOutside: config.openOutside, report,
    })
    // Before anything in React listens, so a view that hears of a change finds its session ready.
    this.navigation.subscribe(() => this.present())
    this.menus.subscribe(() => this.present())
    // A screen's session says whether this device has a browser to offer.
    this.slots.browser?.changes(() => this.present())
    this.slots.access?.changes(() => this.present())
  }

  /** Reads what the last run left, then asks for the session. Once, however often the shell is mounted. */
  start(): Promise<void> { return this.started ??= this.restore() }

  private async restore(): Promise<void> {
    const [saved] = await Promise.all([this.config.storage.load(), this.config.folds.load()])
    this.saved = saved
    this.store.subscribe(change => this.sessionChanged(change))
    await this.store.restore()
  }

  // What the shell tells the core.

  setLayout(layout: CoreLayout): void { this.navigation.setLayout(layout) }

  setLocale(locale: NativeLocale): void {
    this.navigation.setLocale(locale)
    this.present()
  }

  setForeground(foreground: boolean): void {
    if (foreground) {
      this.store.retryNow()
      this.learnFacts()
    } else this.config.storage.flush()
    this.menus.setForeground(foreground)
    for (const listener of [...this.foreground]) listener(foreground)
  }

  /** A tab, chosen in the bar, the rail, the iPad's sections column or More. */
  selectTab(key: string, path: string): void {
    if (this.store.session()) this.navigation.select(key)
    // The bar of the last run is up before the session is. The tab opens as soon as it answers.
    else this.navigation.link(path)
  }

  create(value: string): void { this.actions.create(value) }

  /** The native session of an open screen or sheet. */
  owner(key: string): string | null { return this.grants.owner(key) }

  /** Android's Back. False leaves the app, or goes to whatever listened before. */
  back = (): boolean => this.store.session() !== null && this.actions.leave()

  /** More's new order. The bar follows at once, and returns if the server says no. */
  async reorder(order: readonly string[]): Promise<void> {
    const session = this.store.session()
    if (!session) return
    const { me, generation } = session
    try {
      await saveSectionOrder(this.request, me, order, next => this.store.learnMe(generation, next))
    } catch (error) {
      if (error instanceof SessionEndedError) return
      // Only the order goes back: the record may have been read again while the request ran.
      const current = this.store.session()
      if (current?.generation === generation) {
        const user = { ...current.me.user, preferences: me.user.preferences }
        this.store.learnMe(generation, { ...current.me, user })
      }
      this.failed(error)
    }
  }

  /** Every press of every native view arrives here. */
  receive = (event: NativeRequest): void => {
    const { id, owner, value } = event
    if (id === 'history') return historyRequest(this.navigation, value)
    if (id === 'assistant') return this.slots.assistant?.(owner, value)
    if (owner === 'stack') return stackRequest(this.stackShell(), event)
    const slot = owner.startsWith('menu/') ? menuSlotOf(owner.slice('menu/'.length)) : null
    if (slot === null) return this.actions.handle({ owner, id, value })
    if (id === 'back') this.back()
    else if (id === 'account') this.navigation.open('/account-menu')
    else if (id === 'team-picker') this.openTeamPicker()
    // Alerts and a recent channel, from the bar above the list (`ShellAttention.kt`).
    else if (id === 'navigate') this.navigation.open(value)
    else this.menus.press(slot, id, value)
  }

  private stackShell(): StackShell {
    return {
      navigation: this.navigation, signedIn: () => this.store.session() !== null,
      create: value => this.create(value), follow: url => this.links.follow(url),
      openTeamPicker: () => this.openTeamPicker(),
      toggleFocus: () => this.changeSetting('focus', ''),
      selectTab: (key, path) => this.selectTab(key, path),
      answer: request => this.config.presenter.answer?.(request), present: () => this.present(),
    }
  }

  private changeSetting(setting: Setting, value: string): void {
    if (this.slots.change) this.slots.change(this, setting, value)
    else this.unowned(setting)
  }

  // The hosted Admin controllers (stream S3).

  attachAdmin = (handle: AdminHostHandle | null): void => {
    this.admin = handle
    if (handle) this.links.screenReady()
  }

  /**
   * The screen the hosted controllers may drive: the one on top, whichever
   * section it is of. `intent` is the whole address of a visit that brought a
   * one-time instruction, and only while the visit is shown for the first time.
   */
  adminEntry(): AdminHostProps['entry'] {
    const top = topOf(this.navigation.getView().state)
    if (!top) return null
    const intent = this.navigation.intentOf(top.key)
    return { key: top.key, address: top.address, ...(intent === null ? {} : { intent }) }
  }

  /** A snapshot is drawn by the screen it was made for, and dropped when another one is on top by now. */
  publishAdmin = (snapshot: string): void => {
    const top = topOf(this.navigation.getView().state), owner = top ? this.grants.owner(top.key) : null
    if (!owner) return
    const { path, screen } = JSON.parse(snapshot) as { path?: unknown; screen?: { helpTopic?: unknown } }
    if (path !== top?.address) return
    this.slots.helpTopic?.(owner, screen?.helpTopic)
    this.config.screens.adminScreen?.(owner, snapshot)
  }

  readonly adminShell = adminShellOf(this, notice => { for (const show of [...this.notices]) show(notice) })

  // What the shell listens to.

  onNotice(show: (notice: AdminHostNotice) => void): () => void {
    this.notices.add(show)
    return () => { this.notices.delete(show) }
  }

  onTeamPicker(open: () => void): () => void {
    this.teamPickers.add(open)
    return () => { this.teamPickers.delete(open) }
  }

  openTeamPicker(): void {
    if (this.slots.TeamPicker === null) this.unowned('the team picker')
    else for (const open of [...this.teamPickers]) open()
  }

  private async openBrowser(): Promise<void> {
    try { await this.slots.browser?.open() } catch (error) {
      this.config.report(error)
      this.say(this.navigation.copy().browser.openFailed)
    }
  }

  /** Moves to another team, and says so when that cannot be done now. */
  async switchTeam(choice: TeamChoice, address?: string): Promise<SessionOutcome> {
    const outcome = await this.store.switchTeam(choice)
    if (outcome.kind === 'refused') {
      const { teamConflict, teamRefused } = this.navigation.copy().session
      this.say(outcome.code === 'TEAM_SWITCH_CONFLICT' ? teamConflict : teamRefused)
      return outcome
    }
    if (outcome.kind !== 'reauthorise' || !this.slots.reauthorise) return this.settled(outcome)
    return await this.slots.reauthorise(this, choice, address) ?? outcome
  }

  async signOut(): Promise<void> {
    const session = this.store.session()
    if (!session) return
    await this.slots.beforeSignOut?.(this)
    const ended = this.store.signOut(session.slot)
    // Their screens have closed already, and the server may never answer.
    this.slots.forgetPerson?.(session.me.user.id)
    return ended
  }

  /** What every service gets (`core/contract.ts`). */
  context(): CoreServiceContext {
    return {
      session: () => this.signedIn(),
      request: this.request,
      navigation: {
        open: this.navigation.open, back: () => { this.navigation.back() }, select: this.navigation.select,
      },
      onForeground: listener => {
        this.foreground.add(listener)
        return () => { this.foreground.delete(listener) }
      },
    }
  }

  private signedIn(): SignedInSession {
    const session = this.store.session()
    if (!session) throw new SessionEndedError()
    return session
  }

  private settled(outcome: SessionOutcome): SessionOutcome {
    if (outcome.kind === 'unavailable') this.sayUnavailable()
    else if (outcome.kind === 'refused') this.say(this.navigation.copy().session.refused)
    else if (outcome.kind !== 'signed-in') this.say(this.navigation.copy().session.reauthorise)
    return outcome
  }

  private sessionChanged({ next, retired }: SessionChange): void {
    if (next.phase === 'signed-in') {
      // Another person or team: nothing of the last one may be drawn again, not even at the next cold start.
      if (retired !== null) {
        this.stopWork()
        this.config.forget(false)
      }
      this.enter(next.session)
      return
    }
    // A link that opened the app waits for the first sign-in, and never for the next person's.
    if (retired !== null) this.links.forget()
    if (retired !== null || next.phase !== 'restoring' && next.phase !== 'unavailable') this.leave()
  }

  private enter(session: SignedInSession): void {
    const { me, generation } = session
    const { saved } = this
    this.saved = null
    this.chrome.learn(me, interfaceOfApp(this.config.links.app))
    this.navigation.begin(session, saved)
    const order = savedOrder(me).join()
    if (generation !== this.running) {
      this.running = generation
      this.config.remember()
      this.stopServices = startServices(this.context(), this.config.report, this.config.services ?? [])
      this.learnFacts()
      this.links.resume()
    } else if (order !== this.order) this.learnFacts()
    this.order = order
    this.present()
  }

  private leave(): void {
    this.stopWork()
    this.saved = null
    this.navigation.end()
    this.grants.end()
    this.menus.end()
    this.config.presenter.leave(true)
    this.config.storage.clear()
    this.config.forget(true)
    this.chrome.forget()
  }

  private stopWork(): void {
    this.running = ''
    this.hold.end()
    this.editor = null
    this.links.hold(false)
    this.cancelRelease?.()
    this.cancelRelease = undefined
    const stop = this.stopServices
    this.stopServices = undefined
    stop?.()
  }

  private present(): void {
    const session = this.store.session()
    const { state, sections, history, recent } = this.navigation.getView()
    if (!session || !sections || state.generation !== session.generation) return
    const { config, grants, menus, navigation } = this
    const copy = navigation.copy()
    const locale = navigation.getLocale()
    const needs = config.presenter.needs(state)
    grants.admit(session, [...needs.screens, ...this.hold.needs(state)])
    menus.show({
      session, copy, locale, besideList: besideIn(state.layout, state.selected), current: topOf(state)?.address ?? null,
    }, needs.menus)
    config.presenter.present({
      session, state, sections, copy, locale, teamName: this.chrome.getState().teamName,
      ...(state.layout.besideList
        ? { history: this.recentNames.chrome(session.generation, history, recent, copy) } : {}),
      owner: key => grants.owner(key), menu: root => menus.drawn(root),
    })
    this.hold.draw(state, key => grants.owner(key))
    this.releaseClosed()
    this.ring()
  }

  private releaseClosed(): void {
    this.cancelRelease ??= (this.config.release ?? releaseLater)(() => {
      this.cancelRelease = undefined
      const { state } = this.navigation.getView()
      if (this.store.session()?.generation !== state.generation) return
      this.grants.release([...this.config.presenter.needs(state).screens, ...this.hold.needs(state)])
    })
  }

  /** A call named by the address that just opened rings once. */
  private ring(): void {
    const visit = stackOf(this.navigation.getView().state).at(-1)
    const intent = visit?.presenter === 'chat' ? this.navigation.takeIntent(visit.key) : null
    const call = intent === null ? null : callIn(intent)
    if (call === null) return
    if (this.slots.openCall) this.slots.openCall(this, call)
    else this.unowned('an incoming call')
  }

  private learnFacts(): void {
    const session = this.store.session()
    if (!session) return
    void readNavigationFacts(this.config.links.app, session, this.request).then(facts => {
      if (!facts || this.running !== session.generation) return
      this.navigation.learn(session.generation, facts)
      this.chrome.offerTicket((facts.projects ?? []).length > 0)
    }).catch(this.reportRead)
  }

  private readonly reportRead = (error: unknown): void => {
    if (!(error instanceof SessionEndedError)) this.config.report(error)
  }

  private readonly failed = (error: unknown): void => {
    if (error instanceof SessionEndedError) return
    this.config.report(error)
    this.sayUnavailable()
  }

  private say(title: string): void { this.adminShell.notice({ title, body: '' }) }

  private sayUnavailable(): void {
    this.say(fill(this.navigation.copy().session.unavailable, { app: this.config.appName }))
  }

  private unowned(what: string): void { this.config.report(new Error(`Nothing in the app owns ${what} yet.`)) }
}
