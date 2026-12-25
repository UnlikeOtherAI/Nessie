// Builds mobile/modules/nessie-chat/ios/FamilyHome.xcstrings: the wording of the native family
// Home, Me, Helpers, Help and shell screens, taken from the family web section's own words, plus
// the few lines only the apps say. Android reads the same catalogue (android/page-copy.gradle).
// Run it after changing one of those strings. `--check` fails when the catalogue is behind.
//
// Nessie Family is written in British English and Czech (docs/standards/family-shell.md).
// Every other language takes the British wording for web strings, as the web section does.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NATIVE_ONLY } from './family-home-native-strings.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const WRITTEN = ['en-GB', 'cs']
const LOCALES = ['cs', 'de', 'en', 'en-GB', 'en-US', 'es', 'fr', 'it']
const read = (locale, ns) => JSON.parse(readFileSync(join(root, 'admin/src/i18n/locales', locale, ns + '.json'), 'utf8'))
const flat = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) =>
  typeof value === 'object' && value !== null ? flat(value, prefix + key + '.') : [[prefix + key, String(value)]])

const NAMESPACES = {
  'family-shell': 'shell', 'family-home': 'home', 'family-me': 'me',
  'family-helpers': 'helpers', 'family-help': 'help',
}
// From setup, only what Me says about it; the steps themselves are another screen's.
const PARTS = { 'family-setup': ['me', 'setup.me'] }
// The photo crop on Me names its three controls as the profile page's crop does.
const PICKS = {
  common: { 'crop.zoom': 'me.crop.zoom' },
  settings: { 'avatar.horizontal': 'me.crop.horizontal', 'avatar.vertical': 'me.crop.vertical' },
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

for (const locale of WRITTEN) {
  for (const [ns, [section, prefix]] of Object.entries(PARTS)) {
    for (const [key, value] of flat(read(locale, ns)[section])) {
      if (!copies.has(prefix + '.' + key)) copies.set(prefix + '.' + key, {})
      copies.get(prefix + '.' + key)[locale] = value
    }
  }
}

for (const locale of WRITTEN) {
  for (const [ns, picks] of Object.entries(PICKS)) {
    const words = new Map(flat(read(locale, ns)))
    for (const [from, key] of Object.entries(picks)) {
      if (!copies.has(key)) copies.set(key, {})
      copies.get(key)[locale] = words.get(from)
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

const out = join(root, 'mobile/modules/nessie-chat/ios/FamilyHome.xcstrings')
const sorted = Object.fromEntries(Object.keys(strings).sort().map(key => [key, strings[key]]))
const source = JSON.stringify({ sourceLanguage: 'en', strings: sorted, version: '1.0' }, null, 2) + '\n'
if (process.argv.includes('--check')) {
  let current = ''
  try {
    current = readFileSync(out, 'utf8').replace(/\r\n/g, '\n')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (current !== source) throw new Error('Regenerate FamilyHome.xcstrings: node interface/family-home-strings.mjs')
} else writeFileSync(out, source)
