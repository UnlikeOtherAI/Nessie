// Builds mobile/modules/nessie-chat/ios/Family.xcstrings from the family web section's own
// wording, so the native family screens say exactly what the web pages say, plus the few lines only
// the apps say (family-native-strings.mjs). Android reads the same catalogue (android/page-copy.gradle).
// Run it after changing a family string the apps show. `--check` fails when the catalogue is behind.
//
// Nessie Family is written in British English and Czech (docs/standards/family-shell.md).
// Every other language the apps ship takes the British wording, as the web section does.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NATIVE_ONLY } from './family-native-strings.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const WRITTEN = ['en-GB', 'cs']
const LOCALES = ['cs', 'de', 'en', 'en-GB', 'en-US', 'es', 'fr', 'it']
const read = (locale, ns) => JSON.parse(readFileSync(join(root, 'admin/src/i18n/locales', locale, ns + '.json'), 'utf8'))
const flat = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) =>
  typeof value === 'object' && value !== null ? flat(value, prefix + key + '.') : [[prefix + key, String(value)]])

// The web namespaces the native screens draw, each stored under its own prefix.
export const FAMILY_NAMESPACES = {
  'family-lists': 'lists', 'family-calendar': 'calendar', 'family-chat': 'chat', 'family-home': 'home',
  'family-helpers': 'helpers', 'family-notes': 'notes', 'family-safe': 'safe', 'family-parents': 'parents',
  'family-me': 'me', 'family-help': 'help', 'family-setup': 'setup', 'family-shell': 'shell',
  'family-sign-in': 'signIn',
}

const copies = new Map()
for (const locale of WRITTEN) {
  for (const [ns, prefix] of Object.entries(FAMILY_NAMESPACES)) {
    for (const [key, value] of flat(read(locale, ns))) {
      if (!copies.has(prefix + '.' + key)) copies.set(prefix + '.' + key, {})
      copies.get(prefix + '.' + key)[locale] = value
    }
  }
}

// Words the family screens share with the rest of the web app, by the name the screens use for them.
// The billing page, the document's own attachments, a refused form and the photo crop are written in
// every language; `billing` takes whole groups where a name ends in a dot.
const SHARED = {
  common: {
    'crop.zoom': 'me.crop.zoom',
    ...Object.fromEntries(['actionFailed', 'signInAgain', 'forbidden', 'accessUnavailable', 'serviceUnavailable']
      .map(key => ['forms.' + key, 'forms.' + key])),
  },
  settings: { 'avatar.horizontal': 'me.crop.horizontal', 'avatar.vertical': 'me.crop.vertical' },
  knowledgeContent: Object.fromEntries([
    'addAttachment', 'noAttachments', 'attachmentsLoadError', 'attachments', 'deleteAttachmentQuestion',
    'attachmentDeleteBody', 'delete', 'cancel',
  ].map(key => [key, 'files.' + key])),
}
const BILLING = [
  'overview.billToday', 'overview.organisation', 'overview.live', 'overview.sandbox', 'overview.asOf',
  'overview.reserved', 'overview.unavailable', 'credits.balance', 'credits.buyCredits', 'credits.autoTopUp',
  'credits.about', 'credits.askForCredits', 'credits.fundingRequestSending', 'credits.fundingRequestDelivered',
  'credits.fundingRequestNotDelivered', 'credits.fundingRequestFailed', 'credits.reviewUpdatedOptions',
  'credits.attention.', 'statement.yourPlan', 'statement.planTerms', 'statement.planTermsPerSeat',
  'statement.fixedSeatsLabel', 'statement.fixedSeatsError', 'statement.actionError',
  'statement.totalUnavailable', 'statement.notSubscribed', 'cancellation.', 'addons.', 'buy.', 'autoTopUp.',
  'errors.', 'recovery.contactSupport', 'checkout.openFailed', 'cycles.retry', 'overview.history', 'cycles.view',
  'invoices.view',
]
const sharedWords = new Map()
const share = (locale, key, value) => {
  if (!value?.trim()) throw new Error(`${key} has no ${locale}`)
  if (!sharedWords.has(key)) sharedWords.set(key, {})
  sharedWords.get(key)[locale] = value
}
for (const locale of LOCALES) {
  const web = locale === 'en' ? 'en-GB' : locale
  for (const [ns, picks] of Object.entries(SHARED)) {
    const words = new Map(flat(read(web, ns)))
    for (const [from, key] of Object.entries(picks)) share(locale, key, words.get(from))
  }
  for (const [key, value] of flat(read(web, 'billing'))) {
    if (BILLING.some(wanted => wanted.endsWith('.') ? key.startsWith(wanted) : key === wanted)) {
      share(locale, 'billing.' + key, value)
    }
  }
}

// A plural form one language has and the other lacks takes that language's `other`.
for (const [key, values] of [...copies]) {
  const plural = /^(.*)_(one|few|many|other)$/.exec(key)
  if (!plural) continue
  for (const locale of WRITTEN) {
    if (values[locale] === undefined) values[locale] = copies.get(plural[1] + '_other')?.[locale]
  }
}

const unit = value => ({ stringUnit: { state: 'translated', value } })
const entry = localizations => ({ extractionState: 'manual', localizations })
const strings = {}
for (const key of [...copies.keys()].sort()) {
  const values = copies.get(key)
  const missing = WRITTEN.filter(locale => !values[locale]?.trim())
  if (missing.length) throw new Error(`${key} has no ${missing.join(', ')}`)
  strings[key] = entry(Object.fromEntries(LOCALES.map(locale => [locale, unit(values[locale] ?? values['en-GB'])])))
}
for (const [key, values] of sharedWords) {
  if (strings[key]) throw new Error(`${key} is both a family string and a shared one`)
  // Czech and English count differently: a form one of them lacks takes that language's `other`.
  const other = sharedWords.get(key.replace(/_(one|few|many)$/, '_other')) ?? values
  strings[key] = entry(Object.fromEntries(LOCALES.map(locale => [locale, unit(values[locale] ?? other[locale])])))
}
for (const [key, values] of Object.entries(NATIVE_ONLY)) {
  const missing = LOCALES.filter(locale => locale !== 'en-GB' && locale !== 'en-US' && !values[locale]?.trim())
  if (missing.length) throw new Error(`${key} has no ${missing.join(', ')}`)
  if (strings[key]) throw new Error(`${key} is both a web string and a native one`)
  strings[key] = entry(Object.fromEntries(LOCALES.map(locale => [locale, unit(values[locale] ?? values.en)])))
}
const out = join(root, 'mobile/modules/nessie-chat/ios/Family.xcstrings')
const sorted = Object.fromEntries(Object.keys(strings).sort().map(key => [key, strings[key]]))
const source = JSON.stringify({ sourceLanguage: 'en', strings: sorted, version: '1.0' }, null, 2) + '\n'
if (process.argv.includes('--check')) {
  let current = ''
  try { current = readFileSync(out, 'utf8').replace(/\r\n/g, '\n') } catch {}
  if (current !== source) throw new Error('Regenerate Family.xcstrings: node interface/family-strings.mjs')
} else writeFileSync(out, source)
