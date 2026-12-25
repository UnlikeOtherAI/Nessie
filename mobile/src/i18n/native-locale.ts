import { languageFromInterface } from '../../../admin/src/i18n/languages'

/** The languages the apps speak, without anything of React Native, so that a test can load them. */
export const NATIVE_LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es'] as const
export type NativeLocale = (typeof NATIVE_LOCALES)[number]

export const isNativeLocale = (value: unknown): value is NativeLocale =>
  typeof value === 'string' && (NATIVE_LOCALES as readonly string[]).includes(value)

/** What a person who never chose a language reads: the one this device speaks, where the apps have it. */
export const deviceLocale = (): NativeLocale =>
  languageFromInterface([new Intl.DateTimeFormat().resolvedOptions().locale]) ?? 'en-GB'

type Storage = { read(): Promise<string | null>; write(locale: NativeLocale): Promise<void> }

/**
 * The language of the whole app, in one place: every view that shows words
 * follows it at once. It outlives the session, so a cold start and the
 * sign-in screen speak it too.
 */
export class AppLanguage {
  private locale: NativeLocale
  private known = false
  private readonly listeners = new Set<() => void>()
  private reading: Promise<void> | null = null

  constructor(
    private readonly storage: Storage, private readonly report: (error: unknown) => void,
    device: () => NativeLocale = deviceLocale,
  ) { this.locale = device() }

  get = (): NativeLocale => this.locale
  /** False until the last run's language was looked up. */
  isKnown = (): boolean => this.known

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Looks up the last run's language, once. One that was set meanwhile is newer. */
  start(): Promise<void> {
    return this.reading ??= this.storage.read().catch((error: unknown) => {
      this.report(error)
      return null
    }).then(stored => { if (!this.known) this.move(isNativeLocale(stored) ? stored : this.locale) })
  }

  set = (locale: NativeLocale): void => {
    if (this.known && locale === this.locale) return
    this.move(locale)
    this.storage.write(locale).catch(this.report)
  }

  private move(locale: NativeLocale): void {
    this.locale = locale
    this.known = true
    for (const listener of [...this.listeners]) listener()
  }
}
