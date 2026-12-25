import { sha256 } from '@noble/hashes/sha2.js'
import { fromByteArray } from 'base64-js'
import type { SignInTheme } from '../../../../admin/src/lib/theme-storage'
import type { NativeLocale } from '../../i18n/native-locale'
import type { ExternalAuthTerminalResult } from '../../lib/external-auth-result'
import type { CodeExchange, PasswordSignIn, SessionOutcome, SignedInSession } from '../contract'
import { fieldsOf, rowsOf, textOf } from '../navigation/read'
import { isProviderId, readPending, type PendingSignIn, type SignInIntent } from './intent'
import { problemOf, refusedAnswer, type SignInProblem } from './problems'
import { hexOf, type SecretKeep } from './secrets'

export type SignInProvider = { providerId: string; type: string; label: string }
export type SignInOptions = {
  providers: SignInProvider[]
  /** The provider of an installation that keeps its own accounts: they sign in here, with a password. */
  passwordProvider: string | null
  /** Nobody has an account on this installation yet, so the first one is made here. */
  firstRun: boolean
}

export type SignInHost = {
  apiOrigin: string
  /** Where the system browser returns, on this app's own scheme. */
  callbackUrl: string
  /** Opens the system browser, and ends when it closes or comes back with exactly this state. */
  browse(authorizeUrl: string, callbackUrl: string, state: string): Promise<ExternalAuthTerminalResult>
  exchange(exchange: CodeExchange, addAccount: boolean): Promise<SessionOutcome>
  signInWithPassword(input: PasswordSignIn, addAccount: boolean): Promise<SessionOutcome>
  /** Resolves once the app knows whether somebody is signed in. */
  session(): Promise<SignedInSession | null>
  secrets: Pick<SecretKeep, 'startSignIn' | 'claimSignIn' | 'dropSignIn'>
  random(count: number): Uint8Array
  fetch(url: string): Promise<Response>
  /** The palette of this app now, for the provider's page. */
  theme(): SignInTheme
  /** The language somebody picked on the sign-in screen, or null when nobody did. */
  language(): Promise<NativeLocale | null>
  /** Somebody is signed in, or in another team, because of this sign-in. */
  arrived(intent: SignInIntent, session: SignedInSession): void
  /** A sign-in ended without a session. The screen that shows sign-in says why by itself. */
  failed(problem: SignInProblem): void
  report(error: unknown): void
}

export type SignInState = {
  /** The provider whose button is working, and null while nothing is. */
  busy: string | null
  problem: SignInProblem | null
}

/** The provider type of accounts an installation keeps by itself. */
const PASSWORD_TYPE = 'local-bootstrap'
const IDLE: SignInState = { busy: null, problem: null }

/** What a failed step is reported as. It never carries an address, a code, a state or a verifier. */
class SignInStepError extends Error {
  constructor(step: string) {
    super(`Sign-in stopped: ${step}.`)
    this.name = 'SignInStepError'
  }
}

/** RFC 7636, S256. */
export const challengeOf = (verifier: string): string => fromByteArray(sha256(new TextEncoder().encode(verifier)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/**
 * Signing in through the system browser.
 *
 * The verifier waits in the device's secure storage under the state that was
 * made with it. A return is accepted when that state finds its record, and
 * reading the record removes it, so one return finishes one sign-in and any
 * other finds nothing. The same path finishes a return that reaches the app
 * after the system closed it behind the browser.
 */
export class SignInFlow {
  private state: SignInState = IDLE
  private readonly listeners = new Set<() => void>()
  /** The sign-in of this run. The browser and the system's own link can both bring its return. */
  private open: { state: string; ending: Promise<void> | null } | null = null

  constructor(private readonly host: SignInHost) {}

  getState = (): SignInState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** The person went on to something else, so an old sentence no longer applies. */
  clear(): void { if (this.state.problem) this.show({ ...this.state, problem: null }) }

  /** The ways to sign in that this app can offer. */
  async providers(): Promise<SignInOptions | { problem: SignInProblem }> {
    const answer = await this.read('/api/auth/providers')
    if ('problem' in answer) return answer
    const enabled = rowsOf(answer.data).flatMap(row => {
      const provider = { providerId: textOf(row.providerId), type: textOf(row.type), label: textOf(row.label) }
      return row.enabled === true && isProviderId(provider.providerId) ? [provider] : []
    })
    // A password account exists only on an installation that keeps its own, and never goes through a browser.
    const providers = enabled.filter(({ type }) => type !== PASSWORD_TYPE)
    const passwordProvider = enabled.find(({ type }) => type === PASSWORD_TYPE)?.providerId ?? null
    if (providers.length > 0) return { providers, passwordProvider, firstRun: false }
    // An empty installation answers this without a bearer, and only until its first account exists.
    const me = await this.read('/api/auth/me')
    const firstRun = 'data' in me && fieldsOf(me.data).bootstrapMode === true
    return { providers, passwordProvider: firstRun ? null : passwordProvider, firstRun }
  }

  /** Signs in where the installation keeps its own accounts. One sign-in runs at a time, of either kind. */
  async password(providerId: string, input: PasswordSignIn, intent: SignInIntent): Promise<void> {
    if (this.state.busy !== null) return
    this.show({ busy: providerId, problem: null })
    try {
      const outcome = await this.host.signInWithPassword(input, intent.kind === 'add-account')
      if (outcome.kind !== 'signed-in') return this.stop(problemOf(outcome))
      this.stop(null)
      this.host.arrived(intent, outcome.session)
    } catch (error) {
      this.host.report(error)
      this.stop({ reason: 'failed' })
    }
  }

  /** Ends when the browser has closed and what it brought is settled. One sign-in runs at a time. */
  async start(providerId: string, intent: SignInIntent): Promise<void> {
    if (this.state.busy !== null) return
    this.show({ busy: providerId, problem: null })
    const { host } = this
    const state = hexOf(host.random(32))
    const verifier = hexOf(host.random(32))
    const theme = host.theme()
    const turn = this.open = { state, ending: null as Promise<void> | null }
    try {
      const pending: PendingSignIn = { providerId, verifier, redirectUri: host.callbackUrl, theme, intent }
      await host.secrets.startSignIn(state, JSON.stringify(pending))
    } catch (error) {
      host.report(error)
      return this.stop({ reason: 'failed' })
    }
    const answer = await this.read(authorizePath(providerId, intent, {
      state, codeChallenge: challengeOf(verifier), redirectUri: host.callbackUrl, theme,
    }))
    const address = 'data' in answer ? browserAddress(fieldsOf(answer.data).authorizeUrl) : null
    if (address === null) {
      await this.drop(state)
      if (!('problem' in answer)) host.report(new SignInStepError('the server named no address to open'))
      return this.stop('problem' in answer ? answer.problem : { reason: 'failed' })
    }
    const result = await host.browse(address, host.callbackUrl, state)
    if (result.kind === 'callback') {
      await this.finish(result.callbackUrl)
      if (turn.ending) return
      // The browser came back with something that is not the return of this sign-in.
      await this.drop(state)
      return this.stop({ reason: 'failed' })
    }
    // After a cancel the record stays until it is ten minutes old: Android can report the browser as
    // closed a moment before it delivers the return, and nothing but that return can use the record.
    if (result.kind === 'error') await this.drop(state)
    // The system can hand the return over as a link before, or instead of, the browser's own answer.
    if (turn.ending) return turn.ending
    this.stop({ reason: result.kind === 'cancelled' ? 'cancelled' : 'failed' })
  }

  /** A return of the browser, wherever it came from. A second copy of one joins the first. */
  finish(callbackUrl: string): Promise<void> {
    const { state, code, refused } = readReturn(callbackUrl)
    // A return that is not of the sign-in in progress never takes its place.
    if (state !== null && this.open?.state !== state && this.state.busy === null) this.open = { state, ending: null }
    const { open } = this
    if (open === null || open.state !== state) return this.settle(state, code, refused)
    return open.ending ??= this.settle(state, code, refused)
  }

  private async settle(state: string | null, code: string | null, refused: string | null): Promise<void> {
    const { host } = this
    let record: string | null = null
    try {
      record = state === null ? null : await host.secrets.claimSignIn(state)
    } catch (error) {
      host.report(error)
      return this.stop({ reason: 'failed' })
    }
    // Another state, a second return, or one that took too long. It says nothing while a newer sign-in runs.
    if (record === null) {
      if (this.state.busy === null || this.open?.state === state) this.stop({ reason: 'expired' })
      return
    }
    const pending = readPending(record)
    if (!pending) return this.stop({ reason: 'expired' })
    this.show({ busy: pending.providerId, problem: null })
    if (code === null) return this.stop({ reason: refused === 'access_denied' ? 'cancelled' : 'failed' })
    try {
      await this.exchange(pending, code)
    } catch (error) {
      host.report(error)
      this.stop({ reason: 'failed' })
    }
  }

  private async exchange(pending: PendingSignIn, code: string): Promise<void> {
    const { intent, providerId, redirectUri, theme, verifier } = pending
    const { host } = this
    const before = await host.session()
    // The proof of one person never opens a team in the session of another.
    if (intent.kind === 'team' && before?.me.user.id !== intent.userId) return this.stop({ reason: 'otherTeam' })
    // Only a sign-in takes the choice of the sign-in screen, and only UnlikeOtherAI keeps a language itself.
    const locale = intent.kind === 'sign-in' && providerId === 'uoa' ? await host.language() : null
    const organizationId = organisationOf(intent)
    const outcome = await host.exchange({
      providerId, code, codeVerifier: verifier, redirectUri,
      ...(theme ? { theme } : {}), ...(locale ? { locale } : {}), ...(organizationId ? { organizationId } : {}),
      ...(intent.kind === 'team' ? { expectedTeam: intent.team } : {}),
    }, intent.kind === 'add-account')
    if (outcome.kind !== 'signed-in') return this.stop(problemOf(outcome))
    this.stop(null)
    host.arrived(intent, outcome.session)
  }

  private async drop(state: string): Promise<void> {
    try { await this.host.secrets.dropSignIn(state) } catch (error) { this.host.report(error) }
  }

  private async read(path: string): Promise<{ data: unknown } | { problem: SignInProblem }> {
    let response: Response
    try {
      response = await this.host.fetch(this.host.apiOrigin + path)
    } catch {
      // The address in the error holds the state and the challenge, so only the reason goes on.
      return { problem: { reason: 'offline' } }
    }
    const body = fieldsOf(await response.json().catch(() => null))
    if (response.ok) return { data: body.data }
    return { problem: refusedAnswer(
      response.status, textOf(fieldsOf(body.error).code) || null, response.headers.get('retry-after')) }
  }

  private stop(problem: SignInProblem | null): void {
    this.show({ busy: null, problem })
    if (problem) this.host.failed(problem)
  }

  private show(next: SignInState): void {
    this.state = next
    for (const listener of [...this.listeners]) listener()
  }
}

/** An invitation is answered at the sign-in of its own organisation. This grants no membership. */
const organisationOf = (intent: SignInIntent): string | undefined =>
  intent.kind === 'sign-in' ? intent.team?.organizationId : undefined

const authorizePath = (
  providerId: string, intent: SignInIntent,
  asked: { state: string; codeChallenge: string; redirectUri: string; theme: SignInTheme },
): string => {
  const query = new URLSearchParams(asked)
  const team = intent.kind === 'add-account' ? undefined : intent.team
  if (team) query.set('teamHint', team.teamId)
  const organizationId = organisationOf(intent)
  if (organizationId) query.set('organizationId', organizationId)
  if (intent.kind === 'add-account' || intent.kind === 'sign-in' && intent.chooseAccount) {
    query.set('prompt', 'select_account')
  }
  return `/api/auth/providers/${encodeURIComponent(providerId)}/authorize?${query}`
}

/** The system browser opens a web address and nothing else. */
const browserAddress = (value: unknown): string | null => {
  try {
    const { href, protocol } = new URL(textOf(value))
    return protocol === 'https:' || protocol === 'http:' ? href : null
  } catch { return null }
}

const readReturn = (url: string): { state: string | null; code: string | null; refused: string | null } => {
  const query = new URL(url).searchParams
  const only = (name: string): string | null => {
    const values = query.getAll(name)
    // A return that says something twice is not one a provider sends.
    return values.length === 1 && values[0] && values[0].length <= 4096 ? values[0] : null
  }
  return { state: only('state'), code: only('code'), refused: only('error') }
}
