import { isNativeLocale, type NativeLocale } from '../../i18n/native-locale'
import type { CoreService, CoreServiceContext } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { SessionEndedError } from '../session/request'
import type { SessionStore } from '../session/store'

export type LanguageCore = Pick<AppCore, 'record' | 'store'>

type Parts = {
  /** The language of the whole app: React Native, Swift and Compose. */
  app: { get(): NativeLocale; set(locale: NativeLocale): void }
  /** Saves with the identity service and renews the session on the way. JSON `SessionOutcome`. */
  saveWithIdentity(locale: NativeLocale): Promise<string>
  /** Where a language chosen on the sign-in screen waits for the person who signs in. */
  waiting: { read(): Promise<string | null>; write(locale: NativeLocale | null): Promise<void> }
  report(error: unknown): void
}

/**
 * The language of the person who is signed in. An account without one keeps
 * the language this device has, as on the web, and nothing is written for it.
 * One that was chosen on the sign-in screen belongs to whoever signs in next.
 */
export class LanguageKeeper {
  private core: LanguageCore | null = null
  private choosing: NativeLocale | null = null
  private turn = 0
  /** Chosen on the sign-in screen, and saved with nobody yet. */
  private staged: NativeLocale | null = null
  /** Runs once. A choice of this run is newer than what the last one left. */
  private reading: Promise<void> | null = null

  constructor(private readonly parts: Parts) {}

  attach(core: LanguageCore): void {
    this.core = core
    void this.lookUp()
  }

  readonly service: CoreService = { name: 'language', start: context => {
    // A choice of the person before belongs to them.
    this.turn += 1
    this.choosing = null
    const follow = (): void => {
      const saved = context.session().me.user.preferences?.language
      // A record read while a choice is being saved still names the old language.
      if (this.choosing === null && this.staged === null && isNativeLocale(saved)) this.parts.app.set(saved)
    }
    let ended = false
    const settle = (): void => {
      this.lookUp().then(() => ended ? undefined : this.settle(context)).catch((error: unknown) => {
        if (!(error instanceof SessionEndedError)) this.parts.report(error)
      })
    }
    follow()
    settle()
    const stops = [
      this.attached().store.subscribe(({ next }) => { if (next.phase === 'signed-in') follow() }),
      context.onForeground(foreground => { if (foreground) settle() }),
    ]
    return () => {
      ended = true
      for (const stop of stops) stop()
    }
  } }

  /** Speaks the language at once. Fails after the old one is back, when it could not be saved. */
  async choose(locale: NativeLocale): Promise<void> {
    const before = this.parts.app.get()
    if (locale === before) return
    if (this.staged !== null) this.stay(null)
    const turn = ++this.turn
    this.choosing = locale
    this.parts.app.set(locale)
    try {
      await this.save(locale)
    } catch (error) {
      if (turn === this.turn) this.parts.app.set(before)
      throw error
    } finally {
      if (turn === this.turn) this.choosing = null
    }
  }

  /** Somebody on the sign-in screen picks a language. Picking the one that shows already is a choice too. */
  stage(locale: NativeLocale): void {
    this.stay(locale)
    this.parts.app.set(locale)
  }

  /** What the sign-in screen's choice was, for the server to save with the sign-in. Null when nobody made one. */
  async chosen(): Promise<NativeLocale | null> {
    await this.lookUp()
    return this.staged
  }

  /**
   * The choice of the sign-in screen becomes the person's own. The sign-in
   * has saved it already, most of the time. What cannot be saved waits, and is
   * tried again when the app is back in front.
   */
  private async settle(context: CoreServiceContext): Promise<void> {
    const { staged } = this
    if (staged === null || this.choosing !== null) return
    this.parts.app.set(staged)
    if (context.session().me.user.preferences?.language !== staged) {
      const turn = ++this.turn
      this.choosing = staged
      try { await this.save(staged) } finally { if (turn === this.turn) this.choosing = null }
    }
    if (this.staged === staged) this.stay(null)
  }

  private async save(locale: NativeLocale): Promise<void> {
    const { record, store } = this.attached()
    // UnlikeOtherAI owns the profile of everybody who signs in through it, the language included.
    if (store.session()?.me.auth.providerType === 'uoa') await this.saveWithIdentity(store, locale)
    else await record.save({ language: locale })
  }

  private async saveWithIdentity(store: SessionStore, locale: NativeLocale): Promise<void> {
    const outcome = await store.renewWith(this.parts.saveWithIdentity(locale))
    const saved = outcome.kind === 'signed-in' ? outcome.session.me.user.preferences?.language : null
    if (saved !== locale) throw new Error(`The language was not saved (${outcome.kind}).`)
  }

  private lookUp(): Promise<void> {
    if (this.reading) return this.reading
    const reading: Promise<void> = this.parts.waiting.read().then(stored => {
      if (this.reading === reading && isNativeLocale(stored)) this.staged = stored
    }, this.parts.report)
    return this.reading = reading
  }

  private stay(locale: NativeLocale | null): void {
    this.staged = locale
    this.reading = Promise.resolve()
    this.parts.waiting.write(locale).catch(this.parts.report)
  }

  private attached(): LanguageCore {
    if (!this.core) throw new Error('The language is asked for before the core exists.')
    return this.core
  }
}
