import assert from 'node:assert/strict'
import { it } from 'node:test'
import { WebsiteChatLocalizationSchema } from '@nessie/schemas'
import { localizeWebsiteChat, websiteChatLocale } from '../src/localization.js'
import { DEMO_CONFIG } from '../src/transport/demo.js'
import { WORDS } from '../src/words.js'

const config = (value: unknown) => ({ ...DEMO_CONFIG, appearance: {
  ...DEMO_CONFIG.appearance, language: 'auto' as const, localization: WebsiteChatLocalizationSchema.parse(value),
} })

it('follows the page before the browser, with explicit language and website adapter choices', () => {
  const value = config({})
  assert.equal(websiteChatLocale(value, undefined, 'cs-CZ', ['en-US']), 'cs-CZ')
  assert.equal(websiteChatLocale(value, undefined, '???', ['fr-CA']), 'fr-CA')
  assert.equal(websiteChatLocale(value, 'de', 'cs', ['en-US']), 'de')
  assert.equal(websiteChatLocale({ ...value, appearance: { ...value.appearance, language: 'it' } },
    undefined, 'cs', ['en-US'], { locale: 'es' }), 'it')
  assert.equal(websiteChatLocale(value, undefined, 'cs', ['en-US'], { locale: 'pt-BR' }), 'pt-BR')
})

it('localizes all the screenshot’s built-in words together', () => {
  const result = localizeWebsiteChat(config({}), 'cs-CZ')
  for (const key of ['name', 'readThem', 'statusPeople', 'placeholder', 'emailInvalid'] as const) {
    assert.equal(result.words[key], WORDS.cs[key])
  }
})

it('resolves fallback, base and regional translations without mutating saved source text', () => {
  const source = config({ fallbackLanguage: 'de', translations: {
    de: { label: 'Fragen', title: 'Kontakt' }, fr: { title: 'Contactez-nous', consentText: 'J’accepte.' },
    'fr-CA': { welcome: 'Bienvenue !', name: 'Votre nom' },
  } })
  const result = localizeWebsiteChat(source, 'fr-CA')
  assert.equal(result.config.appearance.label, 'Fragen')
  assert.equal(result.config.appearance.title, 'Contactez-nous')
  assert.equal(result.config.appearance.welcome, 'Bienvenue !')
  assert.equal(result.words.name, 'Votre nom')
  assert.equal(result.config.intake.consent.text, 'J’accepte.')
  assert.notEqual(source.appearance.title, result.config.appearance.title)
  assert.equal(localizeWebsiteChat(source, 'pt-BR').words.send, WORDS.de.send)
})

it('uses website keys only in website mode and keeps missing, empty, throwing or oversized results usable', () => {
  const source = config({ mode: 'website', translations: { cs: { name: 'Vaše jméno' } },
    keys: { title: 'support.title', name: 'support.name', email: 'support.email', welcome: 'support.welcome',
      send: 'support.send', readThem: 'support.terms' } })
  const translate = (key: string, locale: string): string | undefined => {
    assert.equal(locale, 'cs')
    if (key === 'support.title') return 'Napište nám'
    if (key === 'support.name') return key
    if (key === 'support.email') return ''
    if (key === 'support.welcome') throw new Error('not loaded')
    if (key === 'support.send') return 'x'.repeat(301)
    return undefined
  }
  const result = localizeWebsiteChat(source, 'cs', { translate })
  assert.equal(result.config.appearance.title, 'Napište nám')
  assert.equal(result.words.name, 'Vaše jméno')
  assert.equal(result.words.email, WORDS.cs.email)
  assert.equal(result.words.send, WORDS.cs.send)
  assert.equal(result.words.readThem, WORDS.cs.readThem)
  assert.equal(result.words.aiDisclosure, WORDS.cs.aiDisclosure)
  const own = { ...source, appearance: { ...source.appearance, localization:
    { ...source.appearance.localization, mode: 'nessie' as const } } }
  assert.equal(localizeWebsiteChat(own, 'cs', { translate }).config.appearance.title, source.appearance.title)
})

it('passes named interpolation values through the website adapter', () => {
  const source = config({ mode: 'website', keys: { joined: 'chat.joined' } })
  const result = localizeWebsiteChat(source, 'cs', { translate: (key, locale, values) => {
    assert.equal(key, 'chat.joined')
    assert.equal(locale, 'cs')
    return `${values?.name} se připojuje`
  } })
  assert.equal(result.words.joined.replace('{name}', 'Jana'), 'Jana se připojuje')
})
