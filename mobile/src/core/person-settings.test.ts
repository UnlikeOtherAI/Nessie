import assert from 'node:assert/strict'
import test from 'node:test'
import { attachProductUsage, ProductUsage, UsagePreference, USAGE_ENDPOINTS } from '../../../admin/src/lib/product-usage'
import { AppLanguage, deviceLocale, type NativeLocale } from '../i18n/native-locale'
import { answer, faults, FakeSessionModule, meOf, settled, signedIn } from './core-fixtures'
import type { CoreServiceContext, MeResponse, SessionOutcome } from './contract'
import type { AppCore } from './navigation/app-core'
import { navigationCopy } from './navigation/copy'
import { LanguageKeeper } from './services/language'
import { changeSetting, type Setting } from './services/settings'
import { PersonRecord, type Preferences } from './session/person-record'
import { createSessionRequest } from './session/request'
import { SessionStore } from './session/store'

type Provider = 'local' | 'uoa'

const personOf = (preferences: Preferences, provider: Provider = 'local', team = 'team-1'): MeResponse => {
  const me = meOf({ team })
  return {
    ...me,
    user: { ...me.user, preferences: { ...me.user.preferences, ...preferences } },
    auth: { ...me.auth, providerType: provider },
  } as MeResponse
}

const WORDS = navigationCopy('en-GB')

/** One answer of the server, given when the test says so. */
type Waiting = { path: string; body: Preferences | null; reply(response: Response): Promise<void> }

const setUp = async (preferences: Preferences = {}, provider: Provider = 'local', left: string | null = null) => {
  const module = new FakeSessionModule()
  const { report, messages } = faults()
  const store = new SessionStore(module, report)
  const waiting: Waiting[] = []
  const request = createSessionRequest(store, 'https://api.nessie.works', (url, init) => new Promise(resolve => {
    waiting.push({
      path: `${init.method} ${url.replace('https://api.nessie.works', '')}`,
      body: init.body ? JSON.parse(init.body) as Preferences : null,
      reply: async response => {
        resolve(response)
        await settled()
      },
    })
  }))
  module.prepare('restore', signedIn({ me: personOf(preferences, provider) }))
  await store.restore()
  const record = new PersonRecord(store, request)

  const written: NativeLocale[] = []
  const app = new AppLanguage({
    read: () => Promise.resolve(null),
    write: locale => {
      written.push(locale)
      return Promise.resolve()
    },
  }, report, () => 'en-GB')
  await app.start()
  const asked: { locale: NativeLocale; reply(outcome: SessionOutcome): Promise<void> }[] = []
  /** What the sign-in screen left on the device. */
  let kept = left
  let front: (foreground: boolean) => void = () => undefined
  const language = new LanguageKeeper({
    app, report,
    waiting: {
      read: () => Promise.resolve(kept),
      write: locale => {
        kept = locale
        return Promise.resolve()
      },
    },
    saveWithIdentity: locale => new Promise(resolve => {
      asked.push({
        locale,
        reply: async outcome => {
          resolve(JSON.stringify(outcome))
          await settled()
        },
      })
    }),
  })
  language.attach({ record, store })
  const session = () => {
    const now = store.session()
    assert.ok(now)
    return now
  }
  const notices: string[] = []
  const core = {
    record, store,
    navigation: { copy: () => WORDS },
    adminShell: { notice: ({ title }: { title: string }) => { notices.push(title) } },
  } as unknown as AppCore
  return {
    app, asked, language, messages, module, notices, record, store, waiting, written,
    chosen: () => session().me.user.preferences ?? {},
    kept: () => kept,
    foreground: () => { front(true) },
    start: () => language.service.start({
      session, onForeground: (listener: typeof front) => {
        front = listener
        return () => { front = () => undefined }
      },
    } as unknown as CoreServiceContext),
    change: (setting: Setting, value = '') => changeSetting(core, language, setting, value, report),
  }
}

const next = (waiting: Waiting[]): Waiting => {
  const first = waiting.shift()
  assert.ok(first, 'The server was asked nothing.')
  return first
}

test('Profile switches product counts on this installation without writing a person setting', async () => {
  const { change, waiting, notices } = await setUp()
  const choices: boolean[] = []
  const owner = new ProductUsage({
    endpoint: USAGE_ENDPOINTS[1], platform: 'android', now: () => 0, today: () => '2026-12-27',
    storage: new UsagePreference(() => null, value => { choices.push(JSON.parse(value).enabled) }),
    send: () => Promise.reject(new Error('No transport in this test')),
  })
  attachProductUsage(owner)
  try {
    await change('product-counts', 'on')
    assert.equal(owner.getSnapshot().enabled, true)
    await change('product-counts', 'off')
    await change('product-counts', 'invalid')
    assert.equal(owner.getSnapshot().enabled, false)
    assert.deepEqual(choices, [true, false])
    assert.deepEqual([waiting, notices], [[], []])
  } finally {
    attachProductUsage(null)
    owner.dispose()
  }
})

test('a choice shows at once, and the server has the last word', async () => {
  const { chosen, record, waiting } = await setUp({ fontScale: 'medium' })
  const saving = record.save({ fontScale: 'large' })
  assert.equal(chosen().fontScale, 'large')
  await settled()
  const { path, body, reply } = next(waiting)
  assert.deepEqual([path, body], ['PATCH /api/auth/me/preferences', { fontScale: 'large' }])
  await reply(answer(personOf({ fontScale: 'large', theme: 'forest' })))
  await saving
  assert.deepEqual([chosen().fontScale, chosen().theme], ['large', 'forest'])
})

test('a choice the server refuses goes back, and only that one', async () => {
  const { chosen, record, waiting } = await setUp({ fontScale: 'medium', focusModeEnabled: false })
  const size = record.save({ fontScale: 'large' })
  const focus = record.save({ focusModeEnabled: true })
  const refused = assert.rejects(size)
  await settled()
  // One after the other: the second waits for the first.
  assert.equal(waiting.length, 1)
  await next(waiting).reply(answer({ code: 'BROKEN' }, 500))
  await refused
  assert.deepEqual([chosen().fontScale, chosen().focusModeEnabled], ['medium', true])
  await next(waiting).reply(answer(personOf({ fontScale: 'medium', focusModeEnabled: true })))
  await focus
  assert.deepEqual([chosen().fontScale, chosen().focusModeEnabled], ['medium', true])
})

test('the answer to an earlier choice does not undo a later one', async () => {
  const { chosen, record, waiting } = await setUp({ fontScale: 'medium' })
  const first = record.save({ fontScale: 'large' })
  const second = record.save({ fontScale: 'small' })
  await settled()
  await next(waiting).reply(answer(personOf({ fontScale: 'large' })))
  await first
  assert.equal(chosen().fontScale, 'small')
  await next(waiting).reply(answer(personOf({ fontScale: 'small' })))
  await second
  assert.equal(chosen().fontScale, 'small')
})

test('what another device changed arrives, unless something was chosen here meanwhile', async () => {
  const { chosen, record, waiting } = await setUp({ theme: 'forest' })
  const quiet = record.read()
  await settled()
  await next(waiting).reply(answer(personOf({ theme: 'ocean' })))
  await quiet
  assert.equal(chosen().theme, 'ocean')
  const late = record.read()
  await settled()
  const old = next(waiting)
  const saving = record.save({ theme: 'midnight' })
  await settled()
  await next(waiting).reply(answer(personOf({ theme: 'midnight' })))
  await saving
  await old.reply(answer(personOf({ theme: 'ocean' })))
  await late
  assert.equal(chosen().theme, 'midnight')
})

test('an answer that names nobody, or another team, is not taken', async () => {
  const { chosen, record, waiting } = await setUp({ theme: 'forest' })
  const nobody = assert.rejects(record.read(), /without a person/)
  await settled()
  await next(waiting).reply(answer({}))
  await nobody
  const other = record.read()
  await settled()
  await next(waiting).reply(answer(personOf({ theme: 'ocean' }, 'local', 'team-2')))
  await other
  assert.equal(chosen().theme, 'forest')
})

test('the app speaks the language of the person, and keeps its own for one who has none', async () => {
  const czech = await setUp({ language: 'cs' })
  czech.start()
  assert.equal(czech.app.get(), 'cs')
  assert.deepEqual(czech.written, ['cs'])
  const none = await setUp()
  none.start()
  assert.equal(none.app.get(), 'en-GB')
  assert.deepEqual(none.written, [])
})

test('a language chosen on another device is followed', async () => {
  const { app, record, start, waiting } = await setUp({ language: 'cs' })
  const stop = start()
  const reading = record.read()
  await settled()
  await next(waiting).reply(answer(personOf({ language: 'de' })))
  await reading
  assert.equal(app.get(), 'de')
  stop()
})

test('an account of UnlikeOtherAI saves its language there', async () => {
  const { app, asked, change, notices, start, waiting } = await setUp({ language: 'en-GB' }, 'uoa')
  start()
  const changing = change('language', 'cs')
  assert.equal(app.get(), 'cs')
  await settled()
  assert.deepEqual([asked.length, asked[0]?.locale, waiting.length], [1, 'cs', 0])
  await asked[0]?.reply(signedIn({ token: 'bearer-2', me: personOf({ language: 'cs' }, 'uoa') }))
  await changing
  assert.equal(app.get(), 'cs')
  assert.deepEqual(notices, [])
})

test('a language UnlikeOtherAI did not take goes back, and the person hears of it', async () => {
  const { app, asked, change, messages, notices, start } = await setUp({ language: 'en-GB' }, 'uoa')
  start()
  const changing = change('language', 'cs')
  await settled()
  await asked[0]?.reply(signedIn({ me: personOf({ language: 'en-GB' }, 'uoa') }))
  await changing
  assert.equal(app.get(), 'en-GB')
  assert.deepEqual(notices, [WORDS.settings.languageFailed])
  assert.equal(messages().length, 1)
})

test('any other account saves its language with its other choices', async () => {
  const { app, asked, change, start, waiting } = await setUp({ language: 'en-GB' })
  start()
  const changing = change('language', 'fr')
  await settled()
  const { body, reply } = next(waiting)
  assert.deepEqual([body, asked.length], [{ language: 'fr' }, 0])
  await reply(answer(personOf({ language: 'fr' })))
  await changing
  assert.equal(app.get(), 'fr')
})

test('of two languages chosen quickly the last one stays', async () => {
  const { app, change, start, waiting } = await setUp({ language: 'en-GB' })
  start()
  const first = change('language', 'fr')
  const second = change('language', 'it')
  await settled()
  await next(waiting).reply(answer(personOf({ language: 'fr' })))
  await first
  assert.equal(app.get(), 'it')
  await next(waiting).reply(answer(personOf({ language: 'it' })))
  await second
  assert.equal(app.get(), 'it')
})

test('a language picked on the sign-in screen is spoken at once and goes with the sign-in', async () => {
  const { app, asked, kept, language, start, waiting } = await setUp({ language: 'cs' }, 'uoa')
  assert.equal(await language.chosen(), null)
  // The one that shows already is a choice too.
  language.stage('en-GB')
  assert.equal(await language.chosen(), 'en-GB')
  language.stage('cs')
  assert.deepEqual([app.get(), kept(), await language.chosen()], ['cs', 'cs', 'cs'])
  // The server saved it with the sign-in, so there is nothing left to ask.
  start()
  await settled()
  assert.deepEqual([app.get(), kept(), asked.length, waiting.length], ['cs', null, 0, 0])
})

test('a language the sign-in could not save is saved after it, and waits while that fails', async () => {
  // Chosen before the system closed the app behind the browser.
  const { app, asked, foreground, kept, messages, start } = await setUp({ language: 'en-GB' }, 'uoa', 'cs')
  start()
  await settled()
  assert.deepEqual([app.get(), asked[0]?.locale], ['cs', 'cs'])
  await asked[0]?.reply({ kind: 'unavailable', status: 503 })
  assert.deepEqual([app.get(), kept(), messages().length], ['cs', 'cs', 1])
  foreground()
  await settled()
  await asked[1]?.reply(signedIn({ token: 'bearer-2', me: personOf({ language: 'cs' }, 'uoa') }))
  assert.deepEqual([app.get(), kept(), asked.length], ['cs', null, 2])
  foreground()
  await settled()
  assert.equal(asked.length, 2)
})

test('a later choice in the account menu takes the place of the one that waits', async () => {
  const { app, change, foreground, kept, start, waiting } = await setUp({ language: 'en-GB' }, 'local', 'cs')
  start()
  await settled()
  await next(waiting).reply(answer({ code: 'BROKEN' }, 500))
  assert.deepEqual([app.get(), kept()], ['cs', 'cs'])
  const changing = change('language', 'it')
  await settled()
  await next(waiting).reply(answer(personOf({ language: 'it' })))
  await changing
  foreground()
  await settled()
  assert.deepEqual([app.get(), kept(), waiting.length], ['it', null, 0])
})

test('focus mode turns, a text size is one of three, and a failure has words', async () => {
  const { change, chosen, messages, notices, waiting } = await setUp({ focusModeEnabled: true })
  const focus = change('focus')
  assert.equal(chosen().focusModeEnabled, false)
  await settled()
  await next(waiting).reply(answer(personOf({ focusModeEnabled: false })))
  await focus
  await change('text-size', 'enormous')
  await change('language', 'tlh')
  assert.equal(waiting.length, 0)
  assert.equal(messages().length, 2)
  const size = change('text-size', 'large')
  await settled()
  await next(waiting).reply(answer({ code: 'BROKEN' }, 500))
  await size
  assert.deepEqual(notices, Array.from({ length: 3 }, () => WORDS.settings.failed))
})

test('the language outlives the app, and one set before it was looked up is newer', async () => {
  const { report, messages } = faults()
  const keep = (stored: string | null) => {
    const heard: NativeLocale[] = []
    const language = new AppLanguage(
      { read: () => Promise.resolve(stored), write: () => Promise.resolve() }, report, () => 'de')
    language.subscribe(() => { heard.push(language.get()) })
    return { heard, language }
  }
  const returning = keep('cs')
  assert.deepEqual([returning.language.get(), returning.language.isKnown()], ['de', false])
  await returning.language.start()
  assert.deepEqual([returning.language.get(), returning.language.isKnown()], ['cs', true])
  const unknown = keep('tlh')
  await unknown.language.start()
  assert.equal(unknown.language.get(), 'de')
  const early = keep('cs')
  const reading = early.language.start()
  early.language.set('fr')
  await reading
  assert.deepEqual([early.language.get(), early.heard], ['fr', ['fr']])
  assert.deepEqual(messages(), [])
})

test('storage that cannot be read leaves the language of the device', async () => {
  const { report, messages } = faults()
  const broken = new AppLanguage({
    read: () => Promise.reject(new Error('no storage')), write: () => Promise.reject(new Error('no room')),
  }, report, () => 'es')
  await broken.start()
  assert.deepEqual([broken.get(), broken.isKnown()], ['es', true])
  broken.set('it')
  await settled()
  assert.equal(broken.get(), 'it')
  assert.deepEqual(messages(), ['no storage', 'no room'])
  assert.ok(deviceLocale())
})
