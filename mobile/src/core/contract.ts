import type { MeResponse } from '@nessie/schemas/identity'
import type { SignedInAccount } from '@nessie/schemas/signed-in-accounts'
import type { SignInTheme } from '../../../admin/src/lib/theme-storage'

/**
 * The seams of the app without a web page
 * (docs/plans/2026-12-24-native-without-webview/overview.md).
 *
 * `modules/nessie-session` owns the refresh credential and makes every call
 * that carries it. `src/core` owns which screen is open, which tabs exist and
 * what the chrome draws. Swift and Kotlin screens ask the session module for a
 * bearer directly, so a renewal never waits for JavaScript.
 */

/** Null is the original `nessie_refresh` cookie; a name is a 16-digit hex slot. */
export type AccountSlot = string | null

export type SignedInSession = {
  slot: AccountSlot
  /** A bearer. The refresh credential never crosses into JavaScript. */
  token: string
  me: MeResponse
  /** Changes when the person, organisation or team changes, never on a renewal. */
  generation: string
  firstSignIn?: boolean
}

export type SessionOutcome =
  | { kind: 'signed-in'; session: SignedInSession }
  /** No usable credential: show sign-in. `code` is the server's reason, when it gave one. */
  | { kind: 'signed-out'; code?: string }
  /** The server wants a new proof in the system browser before this team opens. */
  | { kind: 'reauthorise'; code: 'SSO_TEAM_REAUTH_REQUIRED' | 'UOA_SESSION_REQUIRED' | 'INTERACTION_REQUIRED'
      organizationId?: string; teamId?: string }
  /** Admission refused this bearer; a retry with it changes nothing. */
  | { kind: 'refused'; code: string }
  /** Offline, 5xx or 429. The credential is kept and a later attempt may succeed. */
  | { kind: 'unavailable'; status: number | null; retryAfterSeconds?: number }

export type CodeExchange = {
  providerId: string
  code: string
  codeVerifier: string
  redirectUri: string
  /** A language chosen before signing in, saved with the person once every check has passed. */
  locale?: string
  /** What the authorise address was opened with. The provider compares the two, so both are said again here. */
  theme?: SignInTheme
  organizationId?: string
  /** Set when a signed-in session is moved to a team that needs a new proof. */
  expectedTeam?: { organizationId: string; teamId: string }
}

/** What somebody types on the sign-in screen. It goes to the session module and is never kept or reported. */
export type PasswordSignIn = { email: string; password: string }

export type TeamChoice =
  | { kind: 'local'; organizationId: string; projectId: string; teamId: string }
  | { kind: 'uoa'; organizationId: string; teamId: string }

/**
 * The Expo module `NessieSession`. Results cross the bridge as JSON text and
 * are parsed by `src/core/session`. Calls about one slot run one at a time.
 */
export type NessieSessionModule = {
  configure(options: { apiOrigin: string; adminOrigin: string }): void
  /** Rotates the named slot's credential, or the last one used. JSON `SessionOutcome`. */
  restore(slot: AccountSlot | undefined): Promise<string>
  /** Exchanges a provider code. A new slot is minted when `addAccount` is true. */
  exchange(exchange: CodeExchange, addAccount: boolean): Promise<string>
  bootstrap(input: { bootstrapToken: string; displayName: string; email: string; password: string }): Promise<string>
  /** The password of an installation that keeps its own accounts. A new slot is minted when `addAccount` is true. */
  signInWithPassword(input: PasswordSignIn, addAccount: boolean): Promise<string>
  /** Signs in with a one-off code made on another device. */
  redeemCode(code: string): Promise<string>
  switchTeam(choice: TeamChoice): Promise<string>
  /** JSON `SignedInAccount[]`, read without rotating any credential. */
  accounts(): Promise<string>
  /** Revokes on the server, then forgets the credential even when the server is unreachable. */
  signOut(slot: AccountSlot): Promise<void>
  /** Native renewed the bearer itself, or the session ended. JSON `SessionOutcome`. */
  addListener(event: 'onSession', listener: (event: { outcome: string }) => void): { remove(): void }
}

export type { MeResponse, SignedInAccount }

/** How an address is presented. An address with no presenter is a defect, not a web page. */
export type Presenter = 'menu' | 'chat' | 'page' | 'sheet'

export type CoreEntry = {
  /** Unique for each visit; the native stack's layer key. */
  key: string
  address: string
  presenter: Presenter
  tab: string
}

export type OpenIntent = 'push' | 'replace' | 'tab' | 'sheet'

/** What native screens ask for. Replaces `nessie:native-chat-navigation`. */
export type CoreNavigation = {
  open(address: string, intent?: OpenIntent): void
  back(): void
  select(tab: string): void
}

/**
 * Work that has no home in a native screen and must run while one is open.
 * `src/core/services` starts these on sign-in and stops them on sign-out.
 */
export type CoreService = {
  name: string
  start(context: CoreServiceContext): () => void
}

export type CoreServiceContext = {
  session(): SignedInSession
  /** Bearer-authenticated request to the API origin; renews once on a 401. */
  request(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<Response>
  navigation: CoreNavigation
  onForeground(listener: (foreground: boolean) => void): () => void
}
