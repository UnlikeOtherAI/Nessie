import type { ComponentType } from 'react'
import type { MeResponse } from '@nessie/schemas'
import type { MenuColumn } from '../../../../lib/interface/catalogue.generated'

/**
 * The seam between the native app and the Admin controllers it runs on Hermes
 * (docs/plans/2026-12-24-native-without-webview/overview.md, decision 3).
 *
 * `mobile/src/admin-host` implements the services and `AdminHost.tsx` in this
 * folder mounts the controllers. Both sides type check against this file, so it
 * names no DOM type and imports types only.
 */

export type AdminHostSession = {
  /** A bearer. A newer one arrives as a new prop with the same `generation`. */
  token: string
  me: MeResponse
  /** Changes when the person, organisation or team changes, never on a renewal. */
  generation: string
}

export type AdminHostEntry = {
  /** New for each visit. */
  key: string
  /** The address the native stack holds, with its query (`presentedAdminAddress`). */
  address: string
  /**
   * The whole address, when this visit was opened with something that works once: a sign-in request, a
   * pairing code or a fragment. The controller reads it once. It is never published, saved or drawn.
   */
  intent?: string
}

export type AdminHostNotice = { title: string; body: string; actionLabel?: string; open?: () => void }

export type AdminHostTeam =
  | { kind: 'local'; organizationId: string; projectId: string; teamId: string }
  | { kind: 'uoa'; organizationId: string; teamId: string }

export type AdminHostServices = {
  /** A controller asked for an address. It may belong to any section of the app. */
  navigate(address: string, intent: 'push' | 'replace'): void
  back(): void
  /**
   * Replaces a bearer the API refused. Concurrent calls about one bearer share one
   * renewal. Resolves null when the session cannot be renewed.
   */
  renew(rejected: string): Promise<string | null>
  /** The API answered with a newer copy of the person's record. */
  meChanged(me: MeResponse): void
  /** The person's picture, or that of the open team, was replaced or removed. Its address stays the same. */
  pictureChanged(whose: 'person' | 'team'): void
  /** The API refused this session for good, with its reason. The shell ends the session. */
  sessionRefused(code: string): void
  signOut(): Promise<void>
  /** Resolves when the shell has moved to the team. The host then mounts again for it. */
  switchTeam(team: AdminHostTeam): Promise<void>
  /** A short message over the current screen, native or not. */
  notice(notice: AdminHostNotice): void
  fault(error: unknown, kind: string): void
}

export type AdminHostHandle = {
  /** `"<revision>:<command>[:payload]"` from the last published snapshot. */
  perform(value: string): void
  /**
   * Closes the innermost step a controller opened inside this screen. False when there
   * is none and Back belongs to the stack. iOS has already popped its page when it
   * reports Back, so only Android asks.
   */
  back(): boolean
  /**
   * The system browser came back from an account consent with this callback address. Opens the
   * screen that asked. False when no screen of this session is waiting for it.
   */
  consentReturned(callbackUrl: string): boolean
  /**
   * Reads what the open screen shows again, as the web's pull to refresh refetches a page
   * (`PhoneNavigationLayer`). Resolves when the reads have answered. The screen is then published once
   * more, also where nothing in it changed, so the reader that asked knows the read has ended.
   */
  refresh(): Promise<void>
}

export type AdminHostProps = {
  session: AdminHostSession
  entry: AdminHostEntry
  language: string
  services: AdminHostServices
  /** JSON `{ path, revision, screen }`, the text Swift and Kotlin already decode. */
  publish(snapshot: string): void
  /** Receives the handle while a screen is mounted and null when it leaves. */
  attach(handle: AdminHostHandle | null): void
}

/**
 * Reads one API path and answers its `data`, or throws with the `status` the server refused it with.
 * `total` answers `meta.total` instead, for a list asked with `countOnly`; without it nothing is counted.
 */
export type AdminMenuRead = ((path: string) => Promise<unknown>) & { total?(path: string): Promise<number> }

export type AdminMenuInput = {
  me: MeResponse
  /** One of admin/src/i18n/languages.ts. */
  locale: string
  /** The address beside the list, whose row is marked, or null on a phone, where the list is the screen. */
  current: string | null
}

/** What the Admin list asks the server. Its rows are drawn without it, and more of them when it arrives. */
export type AdminMenuFacts = {
  billing: { manage: boolean; usage: boolean } | null
  organisation: boolean
  teamDanger: boolean
  failedRuns: number
}

/** The words of `shell.json` in the reader's language. */
export type AdminMenuWords = Readonly<Record<string, unknown>>

/** What `@nessie/admin-menus` exports by default: the web app's own lists, as rows the native lists draw. */
export type AdminMenusModule = {
  /** What one read could not answer keeps its value in `previous`. Throws when nothing answered. */
  read(get: AdminMenuRead, input: Pick<AdminMenuInput, 'me'>, previous?: AdminMenuFacts): Promise<AdminMenuFacts>
  admin(facts: AdminMenuFacts | undefined, input: AdminMenuInput, words: AdminMenuWords): MenuColumn
  settings(input: AdminMenuInput, words: AdminMenuWords): MenuColumn
}

/** What `@nessie/admin-host` exports by default. */
export type AdminHostModule = {
  AdminHost: ComponentType<AdminHostProps>
  /** Drops every cached read. The shell calls it on sign-out and on a team change. */
  forget(): void
}
