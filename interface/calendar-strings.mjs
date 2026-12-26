// Generates mobile/modules/nessie-chat/ios/CalendarPlan.xcstrings from the web calendar's own words
// (admin/src/i18n/locales/*/calendarPlan.json), so Mine, Shifts, Set up and an event's page say the same
// on the web, on iOS and on Android. Run it after changing those words. `--check` fails when it is behind.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const OUT = 'mobile/modules/nessie-chat/ios/CalendarPlan.xcstrings'
const LOCALES = ['cs', 'de', 'en', 'en-GB', 'en-US', 'es', 'fr', 'it']
const PLURAL = /^(.+)_(zero|one|two|few|many|other)$/

const read = (locale, name) =>
  JSON.parse(readFileSync(join(root, 'admin/src/i18n/locales', locale, `${name}.json`), 'utf8'))
const flat = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) =>
  typeof value === 'object' && value !== null ? flat(value, prefix + key + '.') : [[prefix + key, String(value)]])
const unit = value => ({ stringUnit: { state: 'translated', value } })

/** One language's words: the calendar's, and the names of the colours a crew can have. */
const words = locale => {
  // The apps' plain English takes the British wording, as in every other catalogue.
  const source = locale === 'en' ? 'en-GB' : locale
  const colours = read(source, 'settings').personSettings.colours
  return [
    ...flat(read(source, 'calendarPlan')),
    ...Object.entries(colours).filter(([, value]) => typeof value === 'string')
      .map(([key, value]) => [`colour.${key}`, value]),
  ]
}

const strings = {}
for (const locale of LOCALES) {
  for (const [key, value] of words(locale)) {
    const [, base, category] = PLURAL.exec(key) ?? []
    const entry = strings[base ?? key] ??= { extractionState: 'manual', localizations: {} }
    if (!category) entry.localizations[locale] = unit(value)
    else {
      const held = entry.localizations[locale] ??= { variations: { plural: {} } }
      // A counted sentence takes its number the way each platform formats one.
      held.variations.plural[category] = unit(value.replaceAll('{{count}}', '%lld'))
    }
  }
}
for (const [key, { localizations }] of Object.entries(strings)) {
  const missing = LOCALES.filter(locale => !localizations[locale])
  if (missing.length) throw new Error(`calendarPlan ${key} has no ${missing.join(', ')}`)
}
const sorted = Object.fromEntries(Object.entries(strings).sort(([left], [right]) => left < right ? -1 : 1))
const source = JSON.stringify({ sourceLanguage: 'en', strings: sorted, version: '1.0' }, null, 1) + '\n'
const file = join(root, OUT)
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== source) {
    throw new Error('Regenerate CalendarPlan.xcstrings: node interface/calendar-strings.mjs')
  }
} else writeFileSync(file, source)
