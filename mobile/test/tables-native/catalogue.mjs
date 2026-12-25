// The two string catalogues of the native tables and dashboards screens, built from the admin's
// own translations: `Tables.xcstrings` from `tables`, `tablesGrid`, `tablesQuery` and
// `tablesTransfer`, and `Dashboards.xcstrings` from `dashboards` and the dashboard strings of
// `projects` and `common`. `native-words.json` holds the few a phone says and the web does not: the
// web only drags a widget, and an app also names each step; a click opens a link in a cell on the web,
// and an app has a button for it. A catalogue holds what the screens name,
// so a key none of these has fails here rather than showing as its own key on a phone.
//
//   node mobile/test/tables-native/catalogue.mjs          writes both catalogues
//   node mobile/test/tables-native/catalogue.mjs --check  fails when one is out of date
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const root = here('../../../')
const ios = join(root, 'mobile/modules/nessie-chat/ios')
const android = join(root, 'mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat')
const locales = join(root, 'admin/src/i18n/locales')

/** The languages the apps ship; `en` takes the `en-GB` words. */
const LANGUAGES = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const ENGLISH = 'en-GB'
/** The plural endings the screens pick a form by. */
const FORMS = ['one', 'few', 'other']

/** The words only the apps say, by language. */
const NATIVE = 'native-words'
const native = JSON.parse(readFileSync(here(`${NATIVE}.json`), 'utf8'))

/** Where a catalogue's keys come from, tried in order: a prefix on the key, and the admin's file. */
const SOURCES = {
  Tables: [['', 'tables'], ['', 'tablesGrid'], ['query.', 'tablesQuery'], ['transfer.', 'tablesTransfer'], ['common.', 'common'],
    ['', NATIVE]],
  Dashboards: [['', 'dashboards'], ['projects.', 'projects'], ['common.', 'common'], ['', NATIVE]],
}

/** The screens of each catalogue, and the name their text functions carry. */
const SCREENS = {
  Tables: {
    folder: { swift: 'Tables', kotlin: 'tables' },
    named: { swift: ['Projects/ProjectTablesPage.swift'], kotlin: ['projects/ProjectTables.kt'] },
    word: 'tables',
  },
  Dashboards: {
    folder: { swift: 'Dashboards', kotlin: 'dashboards' },
    named: {
      swift: ['Projects/ProjectDashboardsPage.swift', 'NativeDashboardCards.swift', 'NativeLiveCards.swift'],
      kotlin: ['projects/ProjectDashboards.kt', 'cards/CardDisplay.kt', 'cards/CardResources.kt'],
    },
    word: 'dashboards',
  },
}

/** Every screen file of a catalogue, as one text. */
function screens(area, platform) {
  const base = platform === 'swift' ? ios : android
  const extension = platform === 'swift' ? '.swift' : '.kt'
  const folder = join(base, SCREENS[area].folder[platform])
  const inside = existsSync(folder)
    ? readdirSync(folder, { recursive: true }).filter(entry => entry.endsWith(extension)) : []
  const named = SCREENS[area].named[platform].filter(entry => existsSync(join(base, entry)))
  const paths = [...inside.map(entry => join(folder, entry)), ...named.map(entry => join(base, entry))]
  return paths.map(path => readFileSync(path, 'utf8')).join('\n')
}

/** The admin's translations of the files a catalogue reads, by dotted key, for every language. */
function readLocales() {
  const files = {}
  for (const language of LANGUAGES) {
    files[language] = {}
    for (const name of new Set([...SOURCES.Tables, ...SOURCES.Dashboards].map(([, file]) => file))) {
      files[language][name] = flatten(name === NATIVE
        ? native[language] : JSON.parse(readFileSync(join(locales, language, `${name}.json`), 'utf8')))
    }
  }
  return files
}

function flatten(value, path = '', out = {}) {
  for (const [name, part] of Object.entries(value)) {
    const key = path ? `${path}.${name}` : name
    if (part && typeof part === 'object') flatten(part, key, out)
    else out[key] = part
  }
  return out
}

/**
 * The keys a catalogue's screens name: `literal` the keys as they are, `plurals` the bases a count
 * picks a form of, and `prefixes` whose every key is named because the screen ends the key itself
 * (`tablesText("refusals." + code)`, `tables("firstTime.canDo.$item")`).
 */
export function usedKeys(area) {
  const word = SCREENS[area].word
  const literal = new Set()
  const plurals = new Set()
  const prefixes = new Set()
  const named = (target, key, dynamic) => {
    const cut = key.indexOf('$')
    const base = cut < 0 ? key : key.slice(0, cut)
    ;(dynamic || cut >= 0 ? prefixes : target).add(base)
  }
  const patterns = [
    // `tablesText("key")`, `tablesText("prefix." + code)`, and Kotlin's `tables("key")`.
    [new RegExp(`\\b(?:${word}Text|${word})\\(\\s*"([^"]+)"\\s*(\\+)?`, 'g'), literal],
    [new RegExp(`\\b${word}(?:Count|Plural)\\(\\s*"([^"]+)"\\s*(\\+)?`, 'g'), plurals],
  ]
  const wordCount = new RegExp(`\\b${word}WordCount\\(\\s*"([^"]+)"\\s*,\\s*(?:"([^"]+)"|(?![\\s"])\\S)`, 'g')
  // `tablesWord("prefix.", "name")` names one key; a name the screen builds names the whole prefix.
  const oneWord = new RegExp(`\\b${word}Word\\(\\s*"([^"]+)"\\s*,\\s*(?:"([^"]*)"|(?![\\s"])\\S)`, 'g')
  // `tablesText(busy ? "one" : "other")`, and Kotlin's `tables(if (busy) "one" else "other")`.
  const either = new RegExp(
    `\\b(?:${word}Text|${word})\\(\\s*(?:if \\([^"\\n]*\\)|[^"\\n,]+\\?)\\s*"([^"]+)"\\s*(?::|else)\\s*"([^"]+)"`, 'g')
  for (const platform of ['swift', 'kotlin']) {
    const source = screens(area, platform)
    for (const [, first, second] of source.matchAll(either)) {
      named(literal, first, false)
      named(literal, second, false)
    }
    for (const [pattern, target] of patterns) {
      for (const match of source.matchAll(pattern)) named(target, match[1], Boolean(match[2]))
    }
    for (const match of source.matchAll(wordCount)) {
      named(plurals, match[1] + (match[2] ?? ''), match[2] === undefined)
    }
    for (const match of source.matchAll(oneWord)) {
      named(literal, match[1] + (match[2] ?? ''), match[2] === undefined)
    }
  }
  return { literal, plurals, prefixes }
}

/** A sentence as a phone reads it: no markup, and `<choice/>` a placeholder the screen fills. */
function plain(text) {
  return text.replace(/<choice\s*\/>/g, '{{choice}}').replace(/<\/?(?:strong|em|code|row|rows|button)>/g, '').trim()
}

/** A part of a sentence the web marks up: the lead set in strong type, or a button inside it. */
function part(text, suffix) {
  const lead = /^<strong>(.*?)<\/strong>\s*(.*)$/.exec(text)
  if (suffix === 'title' && lead) return plain(lead[1])
  if (suffix === 'body' && lead) return plain(lead[2])
  const button = /^(.*?)<button>(.*?)<\/button>(.*)$/.exec(text)
  if (suffix === 'before' && button) return plain(button[1].replace(/[\s·:,;]+$/, ''))
  if (suffix === 'action' && button) return plain(button[2])
  if (suffix === 'after' && button) return plain(button[3])
  return null
}

/** The words a file holds for the rest of a key: itself, a part of the sentence it names, or null. */
function lookup(files, language, file, rest) {
  const translations = files[language][file]
  if (translations[rest] !== undefined) return plain(String(translations[rest]))
  const split = /\.(title|body|before|action|after)$/.exec(rest)
  const base = split ? translations[rest.slice(0, -split[0].length)] : undefined
  return split && base !== undefined ? part(String(base), split[1]) : null
}

/** Every form the admin holds of one plural base, in any of the languages. */
function pluralForms(files, file, base) {
  return FORMS.filter(form => LANGUAGES.some(language => files[language][file][`${base}_${form}`] !== undefined))
}

/** The source a key belongs to: the first whose file holds it in English, and the rest of the key. */
function locate(files, area, key) {
  let fallback
  // A plural form (`key_few`) lives where its base does.
  const bases = key === pluralBase(key) ? [key] : [key, pluralBase(key)]
  for (const [prefix, file] of SOURCES[area]) {
    if (!key.startsWith(prefix)) continue
    const rest = key.slice(prefix.length)
    fallback ??= [prefix, file, rest]
    const held = bases.some(base => lookup(files, ENGLISH, file, base.slice(prefix.length)) !== null
      || pluralForms(files, file, base.slice(prefix.length).replace(/_(one|few|many|other|two|zero)$/, '')).length)
    if (held) return [prefix, file, rest]
  }
  return fallback
}

/** A plural base with the form's ending taken off. */
function pluralBase(key) {
  return key.replace(/_(one|few|many|other|two|zero)$/, '')
}

function entry(localizations) {
  const ordered = Object.keys(localizations).sort()
  return {
    extractionState: 'manual',
    localizations: Object.fromEntries(ordered.map(name => [name, localizations[name]])),
  }
}

/** The catalogue of one area: every key its screens name, in every language. */
export function buildCatalogue(area) {
  const files = readLocales()
  const used = usedKeys(area)
  const keys = new Set(used.literal)
  // A prefix's keys may sit in any of the area's files, and Czech has plural forms English does not.
  for (const prefix of used.prefixes) {
    const named = SOURCES[area].flatMap(([start, file]) => LANGUAGES
      .flatMap(language => Object.keys(files[language][file]).map(held => start + held)))
      .filter(key => key.startsWith(prefix))
    if (named.length === 0) throw new Error(`${area}: no translation starts with ${prefix}`)
    for (const key of named) keys.add(key)
  }
  for (const base of used.plurals) {
    const [, file, rest] = locate(files, area, base)
    if (files[ENGLISH][file][rest] !== undefined) keys.add(base)
    for (const form of pluralForms(files, file, rest)) keys.add(`${base}_${form}`)
  }
  const missing = []
  const strings = {}
  for (const key of [...keys].sort()) {
    const [, file, rest] = locate(files, area, key)
    const localizations = {}
    for (const language of LANGUAGES) {
      const value = lookup(files, language, file, rest)
      if (value !== null) localizations[language] = { stringUnit: { state: 'translated', value } }
    }
    if (localizations[ENGLISH] === undefined) {
      // A form only another language has is kept; a key English has no words for is a mistake.
      if (Object.keys(localizations).length === 0) missing.push(key)
      else strings[key] = entry(localizations)
      continue
    }
    localizations.en = { stringUnit: { state: 'translated', value: localizations[ENGLISH].stringUnit.value } }
    strings[key] = entry(localizations)
  }
  if (missing.length) throw new Error(`${area}: not in the admin's translations: ${missing.join(', ')}`)
  return { sourceLanguage: 'en', strings, version: '1.0' }
}

export const serialize = catalogue => `${JSON.stringify(catalogue, null, 2)}\n`

if (process.argv[1] === here('catalogue.mjs')) {
  const check = process.argv.includes('--check')
  for (const area of Object.keys(SOURCES)) {
    const path = join(ios, `${area}.xcstrings`)
    const next = serialize(buildCatalogue(area))
    if (check) {
      if (readFileSync(path, 'utf8') !== next) {
        throw new Error(`${area}.xcstrings is out of date: run node mobile/test/tables-native/catalogue.mjs`)
      }
    } else writeFileSync(path, next)
    console.log(`${check ? 'checked' : 'wrote'} ${area}.xcstrings: ${Object.keys(JSON.parse(next).strings).length} keys`)
  }
}
