import { readChatMessageTarget } from '../../../../admin/src/lib/chat-message-link'
import { FAMILY_SETUP_PATH } from '../../../../admin/src/lib/family-sign-up'
import { hasInvitationReturn, readInvitationTarget } from '../../../../admin/src/lib/invitation-return'
import type { CoreService, SessionOutcome, SignedInSession, TeamChoice } from '../contract'
import type { TeamIds } from '../links/classify'
import { pathnameOf, queryOf } from '../navigation/address'
import type { AppCore } from '../navigation/app-core'
import type { SessionState } from '../session/store'
import { interfaceOfApp, interfaceOfMe, reachableTeams } from '../session/teams'
import { openInBrowser, organisationIntent, type BrowserEntryHost } from './browser-entry'
import { problemText, signInCopy, type SignInCopy } from './copy'
import { SignInFlow, type SignInHost } from './flow'
import { acceptInvitation, type Invitation } from './invitations'
import type { SignInIntent } from './intent'
import { landingOf, requestTeam, settleNewTeam, type NewTeam } from './new-team'
import { endedReason, problemOf, reasonOf, type SignInProblem } from './problems'

export type EntranceHost = Omit<SignInHost, 'exchange' | 'signInWithPassword' | 'session' | 'arrived' | 'failed' | 'fetch'>
  & BrowserEntryHost & { app: 'nessie' | 'family' }

/** The parts of the core that entering an account or a team needs. */
export type EntranceCore = Pick<AppCore, 'store' | 'switchTeam' | 'request'> & {
  navigation: Pick<AppCore['navigation'], 'copy' | 'getView' | 'getLocale' | 'closeSheet' | 'link'>
  adminShell: Pick<AppCore['adminShell'], 'notice'>
}

/** What covers the whole app while a person enters it. */
export type EntryView =
  /** Another account, beside the one that is open. */
  | { kind: 'add-account' }
  /** An organisation, a team or a family is being made. */
  | { kind: 'create' }
  /** A team is on its way. `home` when the open one is not for this app, so there is nothing to go back to. */
  | { kind: 'opening'; name: string | null; home: boolean; failed: boolean }
  /** Signed in, with no team this app is for. */
  | { kind: 'homeless' }
  /** The first account of an empty installation. The token came in the address of its setup page. */
  | { kind: 'bootstrap'; token: string }
  /** A one-off code from another device, instead of a sign-in. */
  | { kind: 'code' }
  /** An organisation's own sign-in link. It is finished in the browser, whether or not somebody is signed in here. */
  | { kind: 'browser'; ssoIntent: string }

type Visit = {
  choice: TeamChoice
  name?: string | null
  /** Opened once the team is. */
  address?: string
  home?: boolean
  /** Runs in the new team before `address` opens, and may name another one. It never rejects. */
  prepare?: () => Promise<string | undefined>
}

const sameTeam = (a: TeamIds, b: TeamIds): boolean =>
  a.organizationId === b.organizationId && a.teamId === b.teamId

/**
 * Everything between the front door and a team: signing in, a second account,
 * an invitation, a team that wants a new proof, and a person who has no team
 * this app is for. The screens read `getState`; the core reaches it through
 * its slots.
 */
export class Entrance {
  readonly flow: SignInFlow
  /** Starts with every session, so each new team is checked against the app. */
  readonly service: CoreService = {
    name: 'entrance',
    start: () => {
      this.began()
      return () => undefined
    },
  }

  private core: EntranceCore | null = null
  private view: EntryView | null = null
  /** The team of an invitation that arrived before anybody was signed in. */
  private invited: { team: TeamIds; address?: string } | null = null
  private visit: Visit | null = null
  /** Whose team this app tried to open by itself. It tries each one once. */
  private sought: string | null = null
  /** Waits for a new proof that was started in this run of the app. */
  private proof: { session: SignedInSession | null } | null = null
  /** The server ended the session of this run. */
  private ended = false
  private readonly listeners = new Set<() => void>()

  constructor(private readonly host: EntranceHost) {
    this.flow = new SignInFlow({
      ...host,
      exchange: (exchange, addAccount) => this.attached().store.exchange(exchange, addAccount),
      signInWithPassword: (input, addAccount) => this.attached().store.signInWithPassword(input, addAccount),
      session: () => this.sessionKnown(),
      arrived: (intent, session) => this.arrived(intent, session),
      failed: problem => this.failed(problem),
    })
  }

  attach(core: EntranceCore): void {
    this.core = core
    core.store.subscribe(({ previous, next }) => {
      // Signing out passes through `restoring`. Without it, the server ended the session.
      if (next.phase === 'signed-out') this.ended = previous.phase === 'signed-in'
    })
  }

  getState = (): EntryView | null => this.view

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** What a sign-in started now is for: an invitation that waits is told to the provider. */
  intent(): SignInIntent {
    return this.invited ? { kind: 'sign-in', team: this.invited.team } : { kind: 'sign-in' }
  }

  addAccount(): void {
    this.flow.clear()
    this.cover({ kind: 'add-account' })
  }

  openCode(): void {
    this.flow.clear()
    this.show({ kind: 'code' })
  }

  openCreate(): void { this.cover({ kind: 'create' }) }

  /** Makes a team and opens it. Rejects when it was not made; the form says why. */
  async make(draft: NewTeam): Promise<void> {
    const { request } = this.attached()
    const team = await requestTeam(request, draft)
    await this.open({
      choice: { kind: 'uoa', ...team }, name: draft.name.trim(), address: landingOf(draft.kind),
      prepare: () => settleNewTeam(request, draft, this.host.report),
    })
  }

  /** Joins a team and opens it. Rejects when the invitation was not accepted; the row says why. */
  async accept(invitation: Invitation): Promise<void> {
    const team = await acceptInvitation(this.attached().request, invitation)
    await this.open({ choice: { kind: 'uoa', ...team }, name: invitation.teamName, address: this.joined() })
  }

  /** Why nobody is signed in, when it was not the person's own choice. */
  why(state: SessionState): string | null {
    const copy = this.copy()
    if (state.phase === 'reauthorise') return problemText(copy, problemOf({ kind: 'reauthorise', code: state.code }))
    if (state.phase === 'refused') {
      const reason = reasonOf(state.code)
      return reason === 'failed' ? this.attached().navigation.copy().session.refused : problemText(copy, { reason })
    }
    if (state.phase !== 'signed-out') return null
    const reason = state.code ? endedReason(state.code) : this.ended ? 'ended' : null
    return reason === null ? null : reason === 'ended' ? copy.signIn.ended : problemText(copy, { reason })
  }

  /** The person left the covering screen. Without a team for this app there is nothing beneath it. */
  close(): void {
    this.flow.clear()
    this.visit = null
    if (this.session()) this.settleHome()
    else this.show(null)
  }

  /** The person's teams were read again, so one of them may be for this app now. */
  settle(): void { if (this.view?.kind === 'homeless' && this.session()) this.settleHome() }

  /** `/login` and `/bootstrap` are no screens of the history: they are answered here. True when it was one. */
  enter = (address: string): boolean => {
    const path = pathnameOf(address)
    const search = queryOf(address)
    if (path === '/bootstrap') {
      const token = new URLSearchParams(search).get('token') ?? ''
      if (!this.session()) this.show({ kind: 'bootstrap', token })
      return true
    }
    if (path !== '/login') return false
    const message = readChatMessageTarget(search)
    const invitation = readInvitationTarget(search)
    if (message) this.follow({ team: teamOf(message), address: message.route })
    else if (invitation) this.follow({ team: teamOf(invitation) })
    else if (hasInvitationReturn(search)) this.say(this.copy().entry.unavailable)
    else {
      const query = new URLSearchParams(search)
      if (query.get('intent') === 'add-account' && this.session()) this.addAccount()
      else if (query.has('sso_intent')) {
        const ssoIntent = organisationIntent(query.get('sso_intent'))
        if (ssoIntent) this.cover({ kind: 'browser', ssoIntent })
        else this.say(this.copy().entry.brokenLink)
      }
    }
    return true
  }

  /** Opens a team over the whole screen, asks for a new proof when it needs one, then opens an address in it. */
  async open(visit: Visit): Promise<void> {
    const core = this.attached()
    const { choice, name = null, address, home = false, prepare } = visit
    this.visit = visit
    this.cover({ kind: 'opening', name, home, failed: false })
    let outcome: SessionOutcome | null = null
    try {
      outcome = this.isOpen(choice) ? null : await core.switchTeam(choice, address)
    } catch (error) {
      this.host.report(error)
      return this.stopped(visit)
    }
    if (outcome && outcome.kind !== 'signed-in') return this.stopped(visit)
    const session = this.session()
    if (!session) return
    if (interfaceOfMe(session.me) !== interfaceOfApp(this.host.app)) {
      // It opened, and it is a team of the other app.
      this.say(this.copy().entry.unavailable)
      // `began` may be on its way back to a team of this app already.
      if (this.visit !== visit) return
      if (home) return this.stopped(visit)
      this.visit = null
      return this.settleHome()
    }
    const next = await prepare?.() ?? address
    if (this.visit !== visit) return
    this.visit = null
    this.show(null)
    if (next) core.navigation.link(next)
  }

  retry(): void { if (this.visit) void this.open(this.visit) }

  /** Takes the organisation's link that is on the screen to the browser. Returns what stopped it. */
  async continueInBrowser(): Promise<SignInProblem | null> {
    const { view } = this
    if (view?.kind !== 'browser') return null
    const problem = await openInBrowser(this.host, view.ssoIntent)
    if (!problem && this.view === view) this.close()
    return problem
  }

  /** The core asks for this when a team wants a new proof. Null when there is none; the person knows why. */
  reauthorise = async (choice: TeamChoice, address?: string): Promise<SessionOutcome | null> => {
    const session = this.session()
    if (!session || choice.kind !== 'uoa' || this.flow.getState().busy !== null) return null
    const { organizationId, teamId } = choice
    const proof: { session: SignedInSession | null } = { session: null }
    this.proof = proof
    try {
      await this.flow.start(session.me.auth.providerId, {
        kind: 'team', team: { organizationId, teamId }, userId: session.me.user.id, ...(address ? { address } : {}),
      })
    } finally {
      this.proof = null
    }
    return proof.session ? { kind: 'signed-in', session: proof.session } : null
  }

  /** The words of this app's language. */
  copy(): SignInCopy { return signInCopy(this.attached().navigation.getLocale()) }

  /** A person, an organisation or a team is open that was not before. */
  private began(): void {
    this.flow.clear()
    const { invited } = this
    this.invited = null
    if (invited) this.follow(invited)
    // A link that arrived while the app was starting stays. Closing it settles the rest.
    else if (this.view?.kind !== 'browser') this.settleHome()
  }

  /** Nothing covers a team of this app. From a team of the other app, the first one of this app opens. */
  private settleHome(): void {
    const { me } = this.signedIn()
    const scope = interfaceOfApp(this.host.app)
    if (interfaceOfMe(me) === scope) {
      this.sought = null
      this.show(null)
      return
    }
    const team = reachableTeams(me, scope)[0]
    if (!team) return this.show({ kind: 'homeless' })
    const visit: Visit = { choice: team.choice, name: team.label, home: true }
    const sought = `${me.user.id}:${team.id}`
    if (this.sought !== sought) {
      this.sought = sought
      void this.open(visit)
      return
    }
    this.visit = visit
    this.stopped(visit)
  }

  private follow(invited: { team: TeamIds; address?: string }): void {
    const session = this.session()
    if (!session) {
      this.invited = invited
      return
    }
    const { team, address } = invited
    const { me } = session
    const scope = interfaceOfApp(this.host.app)
    const known = reachableTeams(me, scope).find(({ choice }) => sameTeam(choice, team))
    // The person's own directory says which app a team is for. A new invitation may not be in it yet.
    const elsewhere = reachableTeams(me, scope === 'family' ? 'work' : 'family')
    if (!known && elsewhere.some(({ choice }) => sameTeam(choice, team))) {
      this.settleHome()
      return this.say(this.copy().entry.unavailable)
    }
    void this.open({
      choice: known?.choice ?? { kind: 'uoa', ...team }, name: known?.label ?? null,
      address: address ?? this.joined(),
    })
  }

  /** Somebody who has just joined a family starts at its setup. */
  private joined(): string | undefined { return this.host.app === 'family' ? FAMILY_SETUP_PATH : undefined }

  private stopped(visit: Visit): void {
    // A newer visit, or a person who went on to something else, keeps the screen.
    if (this.visit !== visit) return
    this.show({ kind: 'opening', name: visit.name ?? null, home: visit.home === true, failed: true })
  }

  private arrived(intent: SignInIntent, session: SignedInSession): void {
    if (intent.kind === 'team' && this.proof) this.proof.session = session
    // The app was closed behind the browser: nobody waits for the team but its address.
    else if (intent.kind === 'team') { if (intent.address) this.attached().navigation.link(intent.address) }
    // The same person signed in once more, so no new session began.
    else if (this.view?.kind === 'add-account') this.settleHome()
  }

  private failed(problem: SignInProblem): void {
    // The screens that show sign-in say it themselves. A person who cancelled knows that they did.
    if (!this.session() || this.view?.kind === 'add-account') return
    if (problem.reason !== 'cancelled' && problem.reason !== 'expired') this.say(problemText(this.copy(), problem))
  }

  private cover(view: EntryView): void {
    const { navigation } = this.attached()
    const { sheet } = navigation.getView().state
    if (sheet) navigation.closeSheet(sheet.key)
    this.show(view)
  }

  private isOpen(choice: TeamChoice): boolean {
    const session = this.session()
    return session !== null && reachableTeams(session.me, interfaceOfApp(this.host.app))
      .some(team => team.active && sameTeam(team.choice, choice))
  }

  private sessionKnown(): Promise<SignedInSession | null> {
    const { store } = this.attached()
    if (store.getState().phase !== 'restoring') return Promise.resolve(store.session())
    return new Promise(resolve => {
      const stop = store.subscribe(({ next }) => {
        if (next.phase === 'restoring') return
        stop()
        resolve(store.session())
      })
    })
  }

  private say(title: string): void { this.attached().adminShell.notice({ title, body: '' }) }
  private session(): SignedInSession | null { return this.core?.store.session() ?? null }

  private signedIn(): SignedInSession {
    const session = this.session()
    if (!session) throw new Error('A team opens for a signed-in person only.')
    return session
  }

  private attached(): EntranceCore {
    if (!this.core) throw new Error('The entrance is used before the core it belongs to.')
    return this.core
  }

  private show(view: EntryView | null): void {
    this.view = view
    for (const listener of [...this.listeners]) listener()
  }
}

const teamOf = ({ organizationId, teamId }: TeamIds): TeamIds => ({ organizationId, teamId })
