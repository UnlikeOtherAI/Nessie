import type { ComponentType } from 'react'
import type { NativeShellPresentation } from '../../components/native-shell-presentation'
import type { NativeLocale } from '../../i18n/native'
import type { CoreService, CoreServiceContext, SessionOutcome, TeamChoice } from '../contract'
import type { AppCore } from '../navigation/app-core'
import type { SessionState } from '../session/store'
import type { DeviceBrowser } from './kelpie'
import type { Setting } from './settings'

/**
 * Starts the work that runs while somebody is signed in: badges, presence, the
 * push token, the theme, the language. Each service starts with the session
 * and stops when the person, organisation or team changes. `installed.tsx`
 * lists them. One that fails to start is reported and leaves the others
 * running.
 */
export const startServices = (
  context: CoreServiceContext, report: (error: unknown) => void, services: readonly CoreService[],
): (() => void) => {
  const stops = services.flatMap(service => {
    try { return [service.start(context)] } catch (error) {
      report(error)
      return []
    }
  })
  return () => {
    for (const stop of stops.reverse()) {
      try { stop() } catch (error) { report(error) }
    }
  }
}

export type SignedOutProps = {
  core: AppCore
  /** Never `signed-in`. A cold start draws nothing here while it is `restoring`. */
  state: Exclude<SessionState, { phase: 'signed-in' }>
  presentation: NativeShellPresentation
  locale: NativeLocale
}

export type TeamPickerProps = {
  core: AppCore
  presentation: NativeShellPresentation
  locale: NativeLocale
  open: boolean
  onClose(): void
}

export type EntryProps = Pick<TeamPickerProps, 'core' | 'presentation' | 'locale'> & {
  /** Something covers the app, or no longer does. What lies beneath it cannot be reached meanwhile. */
  onCover(covered: boolean): void
}

export type AnnouncementProps = Pick<TeamPickerProps, 'core' | 'locale'> & {
  /** What stands at the foot of the screen and must stay in reach, in points. */
  above: number
  palette: Record<string, string>
}

/** Whether UOA lets the organisation use Nessie now (`services/access.ts`). */
export type AccessGate = {
  /** What to say while UOA holds access, as JSON (`AccessNotice`). Null: nothing is held. */
  held(): string | null
  changes(listener: () => void): void
  /** Asks again now. */
  again(): void
  /** Puts the reminder in Alerts away. */
  dismiss(): void
}

/**
 * What a person asks of the app itself and no address names. A slot that is
 * null has no owner: the core does what its comment says and reports it.
 */
export type ShellSlots = {
  /** Null: nothing is drawn. */
  SignedOut: ComponentType<SignedOutProps> | null
  /** Mounted with the shell; `open` shows it. Null: nothing opens. The account sheet lists accounts, not teams. */
  TeamPicker: ComponentType<TeamPickerProps> | null
  /** Turns focus mode on or off, or takes the language or the text size chosen. Null: nothing changes. */
  change: ((core: AppCore, setting: Setting, value: string) => void) | null
  /**
   * The server wants a new proof in the system browser before this team opens. Ends when the browser has
   * closed, with the new session or with null when there is no proof; the person knows why by then.
   * `address` is where they were going. Null: a short message.
   */
  reauthorise: ((core: AppCore, choice: TeamChoice, address?: string) => Promise<SessionOutcome | null>) | null
  /** Shows a ringing call. `accept`: the person has answered it already. Null: only its conversation opens. */
  openCall: ((core: AppCore, call: { id: string; channel: string; accept: boolean }) => void) | null
  /**
   * The open account is about to be signed out, and its bearer still works. The session ends once this
   * has settled, so it never rejects and never takes long. Null: nothing is told to anybody first.
   */
  beforeSignOut: ((core: AppCore) => Promise<void>) | null
  /**
   * The person signs out, so everything the device kept for them goes (`people.ts`). An account that ends in
   * another way is noticed there without this. Null: it stays.
   */
  forgetPerson: ((userId: string) => void) | null
  /** A sign-in came back after the system closed the app behind its browser. Null: it is dropped. */
  signInReturned: ((core: AppCore, callbackUrl: string) => void) | null
  /** Takes an address that is no screen of the history, such as an invitation. True when it was one. Null: none. */
  enter: ((core: AppCore, address: string) => boolean) | null
  /** Covers the whole app while a person enters another account or team. Null: nothing does. */
  Entry: ComponentType<EntryProps> | null
  /** The browser on this device that an assistant drives (Kelpie). Null: there is none. */
  browser: DeviceBrowser | null
  /** A conversation on this device posted a message, `<thread>/<message>`. Null: nobody keeps it. */
  sent: ((value: string) => void) | null
  /** A person used the Nessie assistant or a page's help, as JSON (`assistant.ts`). Null: there is neither. */
  assistant: ((owner: string, value: string) => void) | null
  /** A hosted Admin screen names its written help, or none, where its address does not say. Null: nobody asks. */
  helpTopic: ((owner: string, topic: unknown) => void) | null
  /** Holds the app while the organisation's access is held. Null: nothing ever does. */
  access: AccessGate | null
  /** What Nessie announces, over the first screen of a section. Null: nobody hears of it. */
  Announcement: ComponentType<AnnouncementProps> | null
}

/** No slot filled: what a test, or a build without this app's own screens, starts from. */
export const SHELL_SLOTS: ShellSlots = {
  SignedOut: null,
  TeamPicker: null,
  change: null,
  reauthorise: null,
  openCall: null,
  beforeSignOut: null,
  forgetPerson: null,
  signInReturned: null,
  enter: null,
  Entry: null,
  browser: null,
  sent: null,
  assistant: null,
  helpTopic: null,
  access: null,
  Announcement: null,
}
