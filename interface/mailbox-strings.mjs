// Puts the mailbox form's words into mobile/modules/nessie-chat/ios/ClientsAccounts.xcstrings, under
// `mailSetup.setup.*`, taken from the web form's own wording (admin/src/i18n/locales/*/
// mailConnections.json). Family's setup and the work app's accounts both draw that form
// (MailboxConnectForm), so they say what the web's MailboxConnectionForm says. Run it after adding
// a word to KEYS or after the web wording changes. `--check` fails when the catalogue is behind.
//
// Only the keys in KEYS are written, each beside the form's other words. Nothing else in the
// catalogue moves.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const LOCALES = ['cs', 'de', 'en', 'en-GB', 'en-US', 'es', 'fr', 'it']
const WRITTEN = LOCALES.filter(locale => locale !== 'en')
const PREFIX = 'mailSetup.setup.'
/** The word the form's other entries stand after, so the new ones keep their place. */
const AFTER = 'mailSetup.setup.username'
const OUT = 'mobile/modules/nessie-chat/ios/ClientsAccounts.xcstrings'

/** The web's `setup.*` words the native mailbox form says. */
export const KEYS = [
  'advanced', 'adminBlocked', 'appPasswordGuidance', 'appPasswordRequired', 'appSpecificPassword',
  'automatic', 'back', 'connectionCancelled', 'consentRequired', 'credentialsRejected',
  'discoveryFailed', 'email', 'emailSignInUnavailable', 'enterPassword', 'encryptedConnectionOnly',
  'existingAssistant', 'genericConnectError', 'hostPlaceholder', 'legHelp', 'legHostPart', 'leavePort', 'mailServer',
  'manualHelp', 'manualTitle', 'nameConnection', 'noServerFound', 'openAccount', 'optional', 'port', 'portsExplain',
  'providerNotConfigured', 'providerNotReady', 'providerNotSupported', 'providerUnavailable', 'receives',
  'sameCredentials', 'secureConnectionFailed', 'security', 'sends', 'serverConnectionFailed', 'serverHint',
  'settingsFound', 'signInProvider', 'testFailed', 'usualEmail', 'validEmail', 'whereMail', 'workEmail',
]

const read = locale =>
  JSON.parse(readFileSync(join(root, 'admin/src/i18n/locales', locale, 'mailConnections.json'), 'utf8'))
const flat = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) =>
  typeof value === 'object' && value !== null ? flat(value, prefix + key + '.') : [[prefix + key, String(value)]])

const web = {}
for (const locale of WRITTEN) web[locale] = Object.fromEntries(flat(read(locale)))
// The apps' plain English takes the British wording, as every other entry of this catalogue does.
web.en = web['en-GB']

const unit = value => ({ stringUnit: { state: 'translated', value } })
const entries = {}
for (const key of KEYS) {
  const values = {}
  for (const locale of LOCALES) {
    const value = web[locale]['setup.' + key]
    if (!value?.trim()) throw new Error(`mailConnections setup.${key} has no ${locale}`)
    values[locale] = value
  }
  entries[PREFIX + key] = {
    extractionState: 'manual',
    localizations: Object.fromEntries(LOCALES.map(locale => [locale, unit(values[locale])])),
  }
}

const file = join(root, OUT)
const catalogue = JSON.parse(readFileSync(file, 'utf8'))
const words = catalogue.strings
const at = Object.keys(words).indexOf(AFTER)
if (at < 0) throw new Error(`${OUT} has no ${AFTER} to put the mailbox words after`)
// What stood before the form's words, then the form's words (old and new, in one order), then all the rest.
const kept = Object.entries(words).slice(0, at + 1).filter(([key]) => !(key in entries))
const start = kept.findIndex(([key]) => key === PREFIX + 'advancedSettings')
if (start < 0) throw new Error(`${OUT} has no ${PREFIX}advancedSettings to keep the mailbox words beside`)
const form = [...kept.slice(start), ...Object.entries(entries)].sort(([left], [right]) => left < right ? -1 : 1)
const next = Object.fromEntries([...kept.slice(0, start), ...form, ...Object.entries(words).slice(at + 1)])
const source = JSON.stringify({ ...catalogue, strings: next }, null, 1) + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== source) {
    throw new Error('Regenerate the mailbox words: node interface/mailbox-strings.mjs')
  }
} else writeFileSync(file, source)
