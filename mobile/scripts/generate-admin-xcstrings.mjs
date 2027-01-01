#!/usr/bin/env node
// Builds mobile/modules/nessie-chat/ios/Admin.xcstrings from admin/src/i18n/locales/
// for every key referenced by native Swift & Kotlin Admin screens via adminText("ns.key")
// or adminKey("ns.key"), or written out as a key that another function looks up, plus any phone-only overrides under ios/AdminWords/*.json.
//
//   node mobile/scripts/generate-admin-xcstrings.mjs          writes Admin.xcstrings
//   node mobile/scripts/generate-admin-xcstrings.mjs --check  fails when out of date

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const root = here('../../')
const iosAdmin = join(root, 'mobile/modules/nessie-chat/ios/Admin')
const androidAdmin = join(root, 'mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/admin')
const extraWordsDir = join(root, 'mobile/modules/nessie-chat/ios/AdminWords')
const androidWordsDir = join(root, 'mobile/modules/nessie-chat/android/page-strings')
const localesDir = join(root, 'admin/src/i18n/locales')
const outputPath = join(root, 'mobile/modules/nessie-chat/ios/Admin.xcstrings')

const LANGUAGES = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const ENGLISH = 'en-GB'
const PLURAL_FORMS = ['one', 'few', 'other']

function listFiles(dir, ext) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true })
    .filter(name => typeof name === 'string' && name.endsWith(ext))
    .map(name => join(dir, name))
    .sort()
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out)
    else if (typeof v === 'string') out[key] = v
  }
  return out
}

function loadLocaleCatalogs() {
  const catalogs = {}
  const enDir = join(localesDir, ENGLISH)
  const namespaces = readdirSync(enDir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5))
  for (const lang of LANGUAGES) {
    catalogs[lang] = {}
    for (const ns of namespaces) {
      const file = join(localesDir, lang, `${ns}.json`)
      if (!existsSync(file)) continue
      const flat = flatten(JSON.parse(readFileSync(file, 'utf8')))
      for (const [k, v] of Object.entries(flat)) {
        catalogs[lang][`${ns}.${k}`] = v
      }
    }
  }
  if (existsSync(extraWordsDir)) {
    for (const file of listFiles(extraWordsDir, '.json')) {
      const words = JSON.parse(readFileSync(file, 'utf8'))
      for (const lang of LANGUAGES) {
        if (!words[lang]) continue
        const flat = flatten(words[lang])
        for (const [k, v] of Object.entries(flat)) {
          catalogs[lang][k] = v
        }
      }
    }
  }
  return catalogs
}

function scanUsedKeys() {
  const literal = new Set()
  const prefixes = new Set()
  const written = new Set()
  const files = [...listFiles(iosAdmin, '.swift'), ...listFiles(androidAdmin, '.kt')]
  const writtenRe = /"([A-Za-z]\w*(?:\.\w+)+)"/g
  const callRe = /\b(?:adminText|adminKey|adminCount|adminPlural)\s*\(\s*"([^"\\]+)"/g
  const prefixRe = /\b(?:adminText|adminKey)\s*\(\s*"([^"\\]+)"\s*\+/g
  const interpRe = /\b(?:adminText|adminKey)\s*\(\s*"([^"\\]*)\$\{/g
  const swiftInterpRe = /\b(?:adminText|adminKey)\s*\(\s*"([^"\\]*)\\\(/g
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    for (const [, key] of src.matchAll(callRe)) {
      if (key.includes('$') || key.includes('\\(')) continue
      if (key.endsWith('.')) prefixes.add(key)
      else literal.add(key)
    }
    for (const [, key] of src.matchAll(writtenRe)) written.add(key)
    for (const [, pre] of src.matchAll(prefixRe)) prefixes.add(pre)
    for (const [, pre] of src.matchAll(interpRe)) if (pre) prefixes.add(pre)
    for (const [, pre] of src.matchAll(swiftInterpRe)) if (pre) prefixes.add(pre)
  }
  return { literal, prefixes, written }
}

/** Words only Android shows. It packs them itself (`android/page-copy.gradle`), so an iPhone never carries them. */
function androidOnlyKeys() {
  const own = /^Admin:(.+)$/s
  return new Set(listFiles(androidWordsDir, '.json')
    .flatMap(file => Object.keys(JSON.parse(readFileSync(file, 'utf8'))[ENGLISH]))
    .flatMap(key => own.exec(key)?.[1] ?? []))
}

function buildCatalog() {
  const catalogs = loadLocaleCatalogs()
  const { literal, prefixes, written } = scanUsedKeys()
  const allEnglishKeys = Object.keys(catalogs[ENGLISH])
  const selected = new Set()
  const missing = []
  const androidOnly = androidOnlyKeys()

  // Any other dotted text is a key only when the catalogue knows it: a setting or a permission looks the same.
  for (const key of [...literal, ...written]) {
    let found = false
    if (Object.hasOwn(catalogs[ENGLISH], key)) {
      selected.add(key)
      found = true
    }
    for (const form of PLURAL_FORMS) {
      if (Object.hasOwn(catalogs[ENGLISH], `${key}_${form}`)
        || LANGUAGES.some(lang => Object.hasOwn(catalogs[lang], `${key}_${form}`))) {
        selected.add(`${key}_${form}`)
        found = true
      }
    }
    if (!found && literal.has(key) && !androidOnly.has(key)) missing.push(key)
  }
  for (const prefix of prefixes) {
    for (const candidate of allEnglishKeys) {
      if (candidate.startsWith(prefix)) selected.add(candidate)
    }
    for (const lang of LANGUAGES) {
      for (const candidate of Object.keys(catalogs[lang])) {
        if (candidate.startsWith(prefix)) selected.add(candidate)
      }
    }
  }

  if (missing.length) {
    throw new Error(`Admin.xcstrings missing keys in ${ENGLISH}:\n  ${missing.sort().join('\n  ')}`)
  }

  const strings = {}
  for (const key of [...selected].sort()) {
    const localizations = {}
    const fallbackKey = key.endsWith('_few') ? `${key.slice(0, -4)}_other` : key
    const enValue = catalogs[ENGLISH][key] ?? catalogs[ENGLISH][fallbackKey]
    if (enValue === undefined) continue
    localizations.en = { stringUnit: { state: 'translated', value: enValue } }
    for (const lang of LANGUAGES) {
      const value = catalogs[lang][key] ?? catalogs[lang][fallbackKey] ?? enValue
      localizations[lang] = { stringUnit: { state: 'translated', value } }
    }
    strings[key] = { localizations }
  }

  return JSON.stringify({ sourceLanguage: 'en', strings, version: '1.0' }, null, 2) + '\n'
}

const check = process.argv.includes('--check')
const next = buildCatalog()
if (check) {
  const current = existsSync(outputPath) ? readFileSync(outputPath, 'utf8') : ''
  if (current !== next) {
    console.error('Admin.xcstrings is out of date: run node mobile/scripts/generate-admin-xcstrings.mjs')
    process.exit(1)
  }
  console.log(`checked Admin.xcstrings: ${Object.keys(JSON.parse(next).strings).length} keys`)
} else {
  writeFileSync(outputPath, next, 'utf8')
  console.log(`wrote Admin.xcstrings: ${Object.keys(JSON.parse(next).strings).length} keys`)
}
