import type {
  AccountSlot, CodeExchange, MeResponse, NessieSessionModule, PasswordSignIn, SessionOutcome, SignedInAccount,
  SignedInSession, TeamChoice,
} from '../contract'
import { parseSessionOutcome, parseSignedInAccounts } from './outcome'

type Reauthorise = Omit<Extract<SessionOutcome, { kind: 'reauthorise' }>, 'kind'>

export type SessionState =
  | { phase: 'restoring' }
  | { phase: 'signed-out'; code?: string }
  | ({ phase: 'reauthorise' } & Reauthorise)
  | { phase: 'refused'; code: string }
  /** The credential is kept. `retryAt` is when the store tries again by itself. */
  | { phase: 'unavailable'; status: number | null; retryAt: number }
  | { phase: 'signed-in'; session: SignedInSession }

export type SessionChange = {
  previous: SessionState
  next: SessionState
  /**
   * The person, organisation or team changed, or the session ended. Address
   * history, drafts and caches of the generation named here end with it. Null
   * for a renewal, which changes nothing but the bearer.
   */
  retired: string | null
}

export type SessionClock = {
  now(): number
  after(milliseconds: number, run: () => void): () => void
}

export const systemClock: SessionClock = {
  now: () => Date.now(),
  after: (milliseconds, run) => {
    const timer = setTimeout(run, milliseconds)
    return () => clearTimeout(timer)
  },
}

/** Seconds before each attempt while the server cannot be reached. The last one repeats. */
export const RETRY_SECONDS = [2, 5, 15, 30, 60] as const

const generationOf = (state: SessionState): string | null =>
  state.phase === 'signed-in' ? state.session.generation : null

const sameScope = (a: MeResponse, b: MeResponse): boolean =>
  a.user.id === b.user.id && a.context.organizationId === b.context.organizationId
  && a.context.teamId === b.context.teamId

/**
 * What the app knows about who is signed in. The credential stays in native
 * code: this store holds the last bearer and `me`, decides which screen group
 * is showing, and says when a team's content has to be dropped.
 */
export class SessionStore {
  private state: SessionState = { phase: 'restoring' }
  private readonly listeners = new Set<(change: SessionChange) => void>()
  private readonly subscription: { remove(): void }
  private cancelRetry: (() => void) | undefined
  private attempts = 0
  private slot: AccountSlot | undefined
  /** How many times the open account was signed out. An answer asked for before that is of an earlier time. */
  private signOuts = 0
  /** The sign-ins ended here. Late news of one, such as a renewal under way, does not bring its account back. */
  private readonly ended = new Set<AccountSlot>()
  /** The accounts of this device as the server last listed them, for a sign-out it cannot be asked about. */
  private listed: SignedInAccount[] = []

  constructor(
    private readonly module: NessieSessionModule,
    private readonly report: (error: unknown) => void,
    private readonly clock: SessionClock = systemClock,
  ) {
    this.subscription = module.addListener('onSession', ({ outcome }) => {
      try {
        const news = parseSessionOutcome(outcome)
        if (!this.isOfEnded(news)) this.settle(news)
      } catch (error) { this.report(error) }
    })
  }

  getState = (): SessionState => this.state

  subscribe = (listener: (change: SessionChange) => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** The signed-in session, or null. */
  session = (): SignedInSession | null => this.state.phase === 'signed-in' ? this.state.session : null

  /** Rotates a slot's credential, or the last one used. The start of the app and of an account switch. */
  async restore(slot?: AccountSlot): Promise<SessionOutcome> {
    this.stopRetry()
    this.slot = slot
    if (this.state.phase !== 'signed-in') this.move({ phase: 'restoring' })
    return this.run(this.module.restore(slot))
  }

  /** Ends the wait between two attempts: the person asked, or the app came to the front. */
  retryNow(): void {
    if (this.state.phase === 'unavailable') void this.restore(this.slot).catch(this.report)
  }

  /**
   * Every other call names its own result to the caller. Only a session that
   * begins or ends moves the store: a refused code or a team that wants a new
   * proof leaves the person where they are.
   */
  async exchange(exchange: CodeExchange, addAccount: boolean): Promise<SessionOutcome> {
    const outcome = await this.attempt(this.module.exchange(exchange, addAccount))
    // A proof for a team renews the sign-in that is open. Any other code makes a new one.
    if (outcome.kind === 'signed-in' && !exchange.expectedTeam) {
      this.endEarlier(outcome.session).catch(this.report)
    }
    return outcome
  }

  async signInWithPassword(input: PasswordSignIn, addAccount: boolean): Promise<SessionOutcome> {
    const outcome = await this.attempt(this.module.signInWithPassword(input, addAccount))
    if (outcome.kind === 'signed-in') this.endEarlier(outcome.session).catch(this.report)
    return outcome
  }

  bootstrap(input: Parameters<NessieSessionModule['bootstrap']>[0]): Promise<SessionOutcome> {
    return this.attempt(this.module.bootstrap(input))
  }

  redeemCode(code: string): Promise<SessionOutcome> { return this.attempt(this.module.redeemCode(code)) }

  switchTeam(choice: TeamChoice): Promise<SessionOutcome> {
    return this.attempt(this.module.switchTeam(choice))
  }

  /** Another call that renews the open session, such as saving its language. It settles as a restore does. */
  renewWith(answer: Promise<string>): Promise<SessionOutcome> { return this.run(answer) }

  /** Everybody who is signed in on this device, each of them once: as the sign-in that is open, when one is. */
  async accounts(): Promise<SignedInAccount[]> {
    const signIns = await this.signIns()
    const open = this.session()
    const once = new Map(signIns.map(account => [account.user.id, account]))
    for (const account of signIns) if (open && account.slot === open.slot) once.set(account.user.id, account)
    return [...once.values()]
  }

  /** As `accounts`, with every sign-in of a person who has more than one. */
  private async signIns(): Promise<SignedInAccount[]> {
    this.listed = parseSignedInAccounts(await this.module.accounts())
    return this.listed
  }

  /**
   * Somebody whose session ended signs in again, or adds the account they are in already. The new sign-in
   * takes the place of theirs from before, which would otherwise stay on the device as a second account.
   */
  private async endEarlier({ slot, me }: SignedInSession): Promise<void> {
    const signIns = await this.signIns()
    // They left again while the server was asked, so nothing here is earlier than anything.
    if (!signIns.some(account => account.slot === slot)) return
    await Promise.all(signIns
      .filter(account => account.user.id === me.user.id && account.slot !== slot)
      .map(account => this.module.signOut(account.slot)))
  }

  /**
   * Opens another account of this device. An account that cannot be opened
   * leaves the person in the one they have.
   */
  switchAccount(slot: AccountSlot): Promise<SessionOutcome> {
    return this.attempt(this.module.restore(slot))
  }

  /**
   * Signs one account out. When it is the open one, its screens go first: the
   * server may take a while to answer, or never. The next account of the
   * device opens in its place, and sign-in shows when there is none.
   *
   * A person can be signed in twice here, when the earlier sign-in could not
   * be ended. Signing out is leaving the device, so every one of theirs ends.
   */
  async signOut(slot: AccountSlot): Promise<void> {
    const session = this.session()
    if (session?.slot !== slot) return this.module.signOut(slot)
    this.stopRetry()
    this.signOuts += 1
    this.ended.add(slot)
    this.move({ phase: 'restoring' })
    const ending = [this.module.signOut(slot)]
    let others = this.listed
    try { others = await this.signIns() } catch (error) { this.report(error) }
    others = others.filter(account => account.slot !== slot)
    const person = session.me.user.id
    for (const account of others) {
      if (account.user.id !== person) continue
      this.ended.add(account.slot)
      ending.push(this.module.signOut(account.slot))
    }
    const next = others.find(({ user }) => user.id !== person)
    if (next) await this.restore(next.slot)
    else this.move({ phase: 'signed-out' })
    this.listed = []
    await Promise.all(ending)
  }

  /**
   * A newer copy of the person's record. The bearer and the generation stay:
   * a record of somebody else, or of another team, is refused.
   */
  learnMe(generation: string, me: MeResponse): void {
    const session = this.session()
    if (!session || session.generation !== generation || !sameScope(session.me, me)) return
    this.move({ phase: 'signed-in', session: { ...session, me } })
  }

  /** The API turned this session away for good, with its reason. A newer bearer would change nothing. */
  refuse(code: string): void {
    if (this.session()) this.settle({ kind: 'refused', code })
  }

  dispose(): void {
    this.stopRetry()
    this.subscription.remove()
    this.listeners.clear()
  }

  private async run(answer: Promise<string>): Promise<SessionOutcome> {
    const asked = this.signOuts
    const outcome = parseSessionOutcome(await answer)
    if (asked === this.signOuts || (outcome.kind === 'signed-in' && !this.isOfEnded(outcome))) this.settle(outcome)
    return outcome
  }

  private async attempt(answer: Promise<string>): Promise<SessionOutcome> {
    const asked = this.signOuts
    const outcome = parseSessionOutcome(await answer)
    if (outcome.kind === 'signed-in' && (asked === this.signOuts || !this.isOfEnded(outcome))) this.settle(outcome)
    return outcome
  }

  private isOfEnded(outcome: SessionOutcome): boolean {
    return outcome.kind === 'signed-in' && this.ended.has(outcome.session.slot)
  }

  private settle(outcome: SessionOutcome): void {
    switch (outcome.kind) {
      case 'signed-in':
        this.stopRetry()
        this.attempts = 0
        this.slot = outcome.session.slot
        this.ended.delete(outcome.session.slot)
        this.move({ phase: 'signed-in', session: outcome.session })
        return
      case 'unavailable':
        // Screens that are already open keep their content while the server is away.
        if (this.state.phase !== 'signed-in') this.waitToRetry(outcome.status, outcome.retryAfterSeconds)
        return
      case 'signed-out':
        this.stopRetry()
        this.move(outcome.code ? { phase: 'signed-out', code: outcome.code } : { phase: 'signed-out' })
        return
      case 'refused':
        this.stopRetry()
        this.move({ phase: 'refused', code: outcome.code })
        return
      case 'reauthorise':
        this.stopRetry()
        this.move({ phase: 'reauthorise', code: outcome.code,
          ...(outcome.organizationId ? { organizationId: outcome.organizationId } : {}),
          ...(outcome.teamId ? { teamId: outcome.teamId } : {}) })
    }
  }

  private waitToRetry(status: number | null, retryAfterSeconds: number | undefined): void {
    this.stopRetry()
    const step = RETRY_SECONDS[Math.min(this.attempts, RETRY_SECONDS.length - 1)] ?? 60
    this.attempts += 1
    const seconds = Math.max(step, retryAfterSeconds ?? 0)
    this.move({ phase: 'unavailable', status, retryAt: this.clock.now() + seconds * 1000 })
    this.cancelRetry = this.clock.after(seconds * 1000, () => this.retryNow())
  }

  private stopRetry(): void {
    this.cancelRetry?.()
    this.cancelRetry = undefined
  }

  private move(next: SessionState): void {
    const previous = this.state
    this.state = next
    const before = generationOf(previous)
    const change = { previous, next, retired: before !== null && before !== generationOf(next) ? before : null }
    for (const listener of [...this.listeners]) listener(change)
  }
}
