// Builds mobile/modules/nessie-chat/ios/FamilyHousehold.xcstrings: the wording of the native
// family Notes, Safe, Parents, Plan and Setup screens, taken from the family web section's own
// words (and the billing page's, for the plan), plus the few lines only the apps say. Android reads the same catalogue
// (android/page-copy.gradle). Run it after changing one of those strings; `--check` fails when
// the catalogue is behind.
//
// Nessie Family is written in British English and Czech (docs/standards/family-shell.md).
// Every other language takes the British wording for web strings, as the web section does.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NATIVE_ONLY } from './household-native-strings.mjs'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const WRITTEN = ['en-GB', 'cs']
const LOCALES = ['cs', 'de', 'en', 'en-GB', 'en-US', 'es', 'fr', 'it']
const read = (locale, ns) => JSON.parse(readFileSync(join(root, 'admin/src/i18n/locales', locale, ns + '.json'), 'utf8'))
const flat = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) =>
  typeof value === 'object' && value !== null ? flat(value, prefix + key + '.') : [[prefix + key, String(value)]])

const NAMESPACES = {
  'family-safe': 'safe', 'family-notes': 'notes', 'family-parents': 'parents', 'family-setup': 'setup',
}

const copies = new Map()
for (const locale of WRITTEN) {
  for (const [ns, prefix] of Object.entries(NAMESPACES)) {
    for (const [key, value] of flat(read(locale, ns))) {
      if (!copies.has(prefix + '.' + key)) copies.set(prefix + '.' + key, {})
      copies.get(prefix + '.' + key)[locale] = value
    }
  }
}

// A note's attachments are the document's own, whose web words are written in every language.
const ATTACHMENTS = [
  'addAttachment', 'noAttachments', 'attachmentsLoadError', 'attachments', 'deleteAttachmentQuestion',
  'attachmentDeleteBody', 'delete', 'cancel',
]
const translated = new Set()
for (const locale of LOCALES) {
  const words = read(locale === 'en' ? 'en-GB' : locale, 'knowledgeContent')
  for (const key of ATTACHMENTS) {
    if (!words[key]?.trim()) throw new Error(`knowledgeContent ${key} has no ${locale}`)
    if (!copies.has('files.' + key)) copies.set('files.' + key, {})
    copies.get('files.' + key)[locale] = words[key]
    translated.add('files.' + key)
  }
}

// A refused action says what the web's forms say, chosen by the answer's status.
const REFUSALS = ['actionFailed', 'signInAgain', 'forbidden', 'accessUnavailable', 'serviceUnavailable']
for (const locale of LOCALES) {
  const { forms } = read(locale === 'en' ? 'en-GB' : locale, 'common')
  for (const key of REFUSALS) {
    if (!forms[key]?.trim()) throw new Error(`common forms.${key} has no ${locale}`)
    if (!copies.has('forms.' + key)) copies.set('forms.' + key, {})
    copies.get('forms.' + key)[locale] = forms[key]
    translated.add('forms.' + key)
  }
}

// The plan screen says what the work billing page says, in that page's own words.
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
const billingKey = key => BILLING.some(wanted => wanted.endsWith('.') ? key.startsWith(wanted) : key === wanted)
for (const locale of LOCALES) {
  for (const [key, value] of flat(read(locale === 'en' ? 'en-GB' : locale, 'billing'))) {
    if (!billingKey(key)) continue
    if (!copies.has('billing.' + key)) copies.set('billing.' + key, {})
    copies.get('billing.' + key)[locale] = value
    translated.add('billing.' + key)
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
for (const [key, values] of copies) {
  const missing = WRITTEN.filter(locale => !values[locale]?.trim())
  if (missing.length) throw new Error(`${key} has no ${missing.join(', ')}`)
  strings[key] = entry(Object.fromEntries(LOCALES.map(locale => [locale, unit(values[locale] ?? values['en-GB'])])))
}
for (const [key, values] of Object.entries(NATIVE_ONLY)) {
  const missing = LOCALES.filter(locale => locale !== 'en-GB' && locale !== 'en-US' && !values[locale]?.trim())
  if (missing.length) throw new Error(`${key} has no ${missing.join(', ')}`)
  if (strings[key]) throw new Error(`${key} is both a web string and a native one`)
  strings[key] = entry(Object.fromEntries(LOCALES.map(locale => [locale, unit(values[locale] ?? values.en)])))
}

const out = join(root, 'mobile/modules/nessie-chat/ios/FamilyHousehold.xcstrings')
const sorted = Object.fromEntries(Object.keys(strings).sort().map(key => [key, strings[key]]))
const source = JSON.stringify({ sourceLanguage: 'en', strings: sorted, version: '1.0' }, null, 2) + '\n'
if (process.argv.includes('--check')) {
  let current = ''
  try {
    current = readFileSync(out, 'utf8').replace(/\r\n/g, '\n')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (current !== source) throw new Error('Regenerate: node mobile/test/family-native/household-strings.mjs')
} else writeFileSync(out, source)
