import type {
  AccountSlot, CodeExchange, MeResponse, NessieSessionModule, PasswordSignIn, SessionOutcome, SignedInAccount,
  SignedInSession, TeamChoice,
} from './contract'
import type { CoreLayout } from './navigation/address'
import type { SessionClock } from './session/store'
import type { SecretKeep } from './sign-in/secrets'

/** Shared by the tests of this folder. Nothing here is loaded by the app. */

export const IPHONE: CoreLayout = { platform: 'ios', besideList: false }
export const IPAD: CoreLayout = { platform: 'ios', besideList: true }
export const ANDROID_PHONE: CoreLayout = { platform: 'android', besideList: false }
export const ANDROID_WIDE: CoreLayout = { platform: 'android', besideList: true }

export const id = (value: number): string => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`
export const room = (value: number): string => `/channels/${id(value)}`

type Person = {
  user?: string
  team?: string
  organization?: string
  sections?: string[]
  /** The saved order of the team's sections. */
  order?: string[]
  extra?: Partial<MeResponse>
}

/** The parts of `GET /api/auth/me` the core reads. */
export const meOf = ({
  user = 'ada', team = 'team-1', organization = 'org-1', sections, order = [], extra = {},
}: Person = {}): MeResponse => ({
  user: {
    id: user, displayName: user, email: `${user}@example.com`, avatarUrl: null,
    roleIds: ['member'], preferences: { navigationSections: { [team]: order } },
  },
  session: {},
  context: { teamId: team, organizationId: organization, ...(sections ? { allowedSections: sections } : {}) },
  auth: { providerId: 'local', providerType: 'local', autoRedirectToSso: false },
  memberships: [],
  ...extra,
}) as unknown as MeResponse

export const sessionOf = (over: Partial<SignedInSession> = {}): SignedInSession =>
  ({ slot: null, token: 'bearer-1', me: meOf(), generation: 'g1', ...over })

export const signedIn = (over: Partial<SignedInSession> = {}): SessionOutcome =>
  ({ kind: 'signed-in', session: sessionOf(over) })

export const accountOf = (slot: AccountSlot, user: string): SignedInAccount => ({
  slot, user: { id: user, displayName: user, email: `${user}@example.com`, avatarUrl: null },
  auth: { providerId: 'local', providerType: 'local' },
  context: { organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1' },
}) as unknown as SignedInAccount

type Answered = 'restore' | 'exchange' | 'bootstrap' | 'signInWithPassword' | 'redeemCode' | 'switchTeam'

/** `NessieSession` without a network: it gives the answers a test prepared, in order. */
export class FakeSessionModule implements NessieSessionModule {
  readonly calls: string[] = []
  signedInHere: SignedInAccount[] = []
  private readonly prepared = new Map<Answered, SessionOutcome[]>()
  private listener: ((event: { outcome: string }) => void) | null = null

  prepare(call: Answered, ...outcomes: SessionOutcome[]): this {
    this.prepared.set(call, [...this.prepared.get(call) ?? [], ...outcomes])
    return this
  }

  /** Native renewed the bearer itself, or the session ended. */
  emit(outcome: SessionOutcome | string): void {
    this.listener?.({ outcome: typeof outcome === 'string' ? outcome : JSON.stringify(outcome) })
  }

  configure(): void { this.calls.push('configure') }
  restore(slot: AccountSlot | undefined): Promise<string> {
    return this.answer('restore', slot === undefined ? 'last' : slot ?? 'original')
  }
  exchange(exchange: CodeExchange): Promise<string> { return this.answer('exchange', exchange.providerId) }
  bootstrap(): Promise<string> { return this.answer('bootstrap', '') }
  // Neither the address nor the password is written down, not even by a test.
  signInWithPassword(_input: PasswordSignIn, addAccount: boolean): Promise<string> {
    return this.answer('signInWithPassword', addAccount ? 'beside' : '')
  }
  // The code signs somebody in, so not even a test writes it down.
  redeemCode(): Promise<string> { return this.answer('redeemCode', '') }
  switchTeam(choice: TeamChoice): Promise<string> { return this.answer('switchTeam', choice.teamId) }
  accounts(): Promise<string> { return Promise.resolve(JSON.stringify(this.signedInHere)) }
  signOut(slot: AccountSlot): Promise<void> {
    this.calls.push(`signOut ${slot ?? 'original'}`)
    this.signedInHere = this.signedInHere.filter(account => account.slot !== slot)
    return Promise.resolve()
  }
  addListener(_event: 'onSession', listener: (event: { outcome: string }) => void): { remove(): void } {
    this.listener = listener
    return { remove: () => { this.listener = null } }
  }

  private answer(call: Answered, detail: string): Promise<string> {
    this.calls.push(`${call} ${detail}`.trim())
    const outcome = this.prepared.get(call)?.shift()
    return outcome ? Promise.resolve(JSON.stringify(outcome))
      : Promise.reject(new Error(`The test prepared no answer for ${call}.`))
  }
}

/** The device's secure storage: one started sign-in, handed out once. */
export class FakeSecretKeep implements Pick<SecretKeep, 'startSignIn' | 'claimSignIn' | 'dropSignIn'> {
  held: { state: string; record: string } | null = null

  startSignIn(state: string, record: string): Promise<void> {
    this.held = { state, record }
    return Promise.resolve()
  }
  claimSignIn(state: string): Promise<string | null> {
    if (this.held?.state !== state) return Promise.resolve(null)
    const { record } = this.held
    this.held = null
    return Promise.resolve(record)
  }
  dropSignIn(state: string): Promise<void> {
    if (this.held?.state === state) this.held = null
    return Promise.resolve()
  }
}

/** Time that moves only when a test says so. */
export class FakeClock implements SessionClock {
  time = 0
  private waiting: { at: number; run: () => void }[] = []

  now = (): number => this.time

  after = (milliseconds: number, run: () => void): (() => void) => {
    const wait = { at: this.time + milliseconds, run }
    this.waiting.push(wait)
    return () => { this.waiting = this.waiting.filter(item => item !== wait) }
  }

  advance(milliseconds: number): void {
    this.time += milliseconds
    const due = this.waiting.filter(({ at }) => at <= this.time)
    this.waiting = this.waiting.filter(({ at }) => at > this.time)
    for (const { run } of due) run()
  }
}

/** Lets every promise that can settle now do so. */
export const settled = (): Promise<void> => new Promise(resolve => { setTimeout(resolve, 0) })

/** Collects what the core reports, so a test can say that nothing went wrong. */
export const faults = (): { report(error: unknown): void; messages(): string[] } => {
  const seen: unknown[] = []
  return {
    report: error => { seen.push(error) },
    messages: () => seen.map(error => error instanceof Error ? error.message : String(error)),
  }
}

/** An API answer in the envelope every route uses. */
export const answer = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(status < 400 ? { data } : { error: data }), { status })
