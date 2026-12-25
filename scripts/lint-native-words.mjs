#!/usr/bin/env node
// Every word a native screen asks for by name must be in its string catalogue. A key that is missing
// never fails to compile: the screen shows the key itself, so this check is the only thing that says so.
//
// It reads the text helpers from the sources (`inboxText(…)` on iOS, `session.inbox(…)` on Android), follows
// one that calls another, and looks up every key written out in a call. Keys built while running are not seen.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename } from 'node:path'

const MODULE = 'mobile/modules/nessie-chat'
const list = (...patterns) =>
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...patterns], {
    encoding: 'utf8', maxBuffer: 1 << 26,
  }).split('\n').filter(Boolean)
const json = file => JSON.parse(readFileSync(file, 'utf8'))

const ios = new Map()
for (const file of list(`${MODULE}/ios/*.xcstrings`)) {
  ios.set(basename(file, '.xcstrings'), new Set(Object.keys(json(file).strings)))
}
// Android adds words of its own, and reads some Clients words without their table (page-copy.gradle).
const android = new Map([...ios].map(([table, words]) => [table, new Set(words)]))
for (const file of list(`${MODULE}/android/page-strings.json`, `${MODULE}/android/page-strings/*.json`)) {
  for (const key of Object.keys(json(file)['en-GB'])) {
    const named = /^([A-Z]\w+):(\S.*)$/s.exec(key)
    const [table, word] = named ? [named[1], named[2]] : ['NativeChat', key]
    if (!android.has(table)) android.set(table, new Set())
    android.get(table).add(word)
  }
}
for (const key of ios.get('ClientsWork')) {
  if (/^(tasks|common|dashboard)\./.test(key)) android.get('NativeChat').add(key)
}

const PLATFORMS = [
  {
    name: 'iOS',
    tables: ios,
    files: list(`${MODULE}/ios/*.swift`),
    define: /func (\w+)\(([^\n]*)/g,
    direct: /(?:localizedText|text)\((?:"([^"\\]*)" ?\+ ?)?key, table: "(\w+)"\)/,
    read: match => ({ table: match[2], prefix: match[1] ?? '' }),
    prefixed: /\b(\w+)\("([^"\\]*)" ?\+ ?key\b|\b(\w+)\("([^"\\]*)\\\(key\)"|\b(?!func\b)(\w+)\(key\b(?!:)/,
    plain: { L: 'NativeChat' },
  },
  {
    name: 'Android',
    tables: android,
    files: list(`${MODULE}/android/src/main/java/*.kt`),
    define: /fun (?:<[^>]+> )?(?:\w+\.)?(\w+)\(([^\n]*)/g,
    direct: /copy\.text\("(\w+)", (?:"([^"$]*)\$(?:key|\{key\})"|"([^"$]*)" ?\+ ?key|key)/,
    read: match => ({ table: match[1], prefix: match[2] ?? match[3] ?? '' }),
    prefixed: new RegExp([
      String.raw`\b(\w+)\((?:session, )?"([^"$]*)" ?\+ ?key\b`,
      String.raw`\b(\w+)\((?:session, )?"([^"$]*)\$key"`,
      String.raw`\b(\w+)\((?:session, )?key\b(?!:)`,
    ].join('|')),
    plain: { copy: 'NativeChat', t: 'NativeChat' },
  },
]

/** The text of a helper: up to the next blank line, and never far. */
const bodyAt = (source, from) => {
  const end = source.indexOf('\n\n', from)
  return source.slice(from, Math.min(end < 0 ? source.length : end, from + 700))
}

/** One string literal at `at`: its text, or null when it is put together with other values, and where it ends. */
const literalAt = (source, at) => {
  let text = ''
  let plain = true
  for (let index = at + 1; index < source.length; index += 1) {
    const char = source[index]
    if (char === '"') return { text: plain ? text : null, end: index + 1 }
    if (char === '\n') return null
    if (char === '$' && /[\w{]/.test(source[index + 1])) plain = false
    if (char !== '\\') {
      text += char
      continue
    }
    index += 1
    if (source[index] === '(') plain = false
    text += source[index] === 'n' ? '\n' : source[index]
  }
  return null
}

/** The keys the first argument at `from` can be: `"a"`, `"a" + "b"`, `x ? "a" : "b"`, `if (x) "a" else "b"`. */
const keysIn = (source, from) => {
  const keys = []
  let depth = 0
  let before = 'start'
  for (let index = from; index < source.length && index < from + 900;) {
    const char = source[index]
    if (char === '"') {
      const literal = literalAt(source, index)
      if (!literal || source.startsWith('"""', index)) return []
      const joined = /^\s*\+\s*/.exec(source.slice(literal.end))
      if (before === '+') {
        const last = keys.pop()
        if (last !== undefined) keys.push(last === null || literal.text === null ? null : last + literal.text)
      } else if (depth === 0 && /^(start|\?|:|else|\)|->)$/.test(before)) keys.push(literal.text)
      else if (joined) keys.push(null)
      index = literal.end
      if (joined) {
        index += joined[0].length
        if (source[index] !== '"') return []
        before = '+'
        continue
      }
      // `"a" + key`, `"a" == x` and `"a".uses(…)` are not the key itself.
      if (/^\s*(==|!=|\.|in\b|to\b)/.test(source.slice(index, index + 12)) && depth === 0) keys.pop()
      before = '"'
      continue
    }
    if ('([{'.includes(char)) depth += 1
    if (')]}'.includes(char)) {
      depth -= 1
      if (depth < 0) break
    }
    if (depth === 0 && char === ',') break
    if (/\s/.test(char)) {
      index += 1
      continue
    }
    const word = /^(?:->|\w+|.)/s.exec(source.slice(index, index + 40))[0]
    // Added to something only the running app knows.
    if (depth === 0 && char === '+') return []
    before = depth === 0 || char === ')' ? word : 'inside'
    index += word.length
  }
  return keys.filter(key => key !== null)
}

const missing = []
let checked = 0
for (const platform of PLATFORMS) {
  const sources = platform.files.map(file => [file, readFileSync(file, 'utf8')])
  const shared = new Map(Object.entries(platform.plain).map(([name, table]) => [name, { table, prefix: '' }]))
  const local = new Map()
  /** What a name means at one place in a file: the nearest one written above it, then the whole module's. */
  const find = (file, name, at, onSession = false) => {
    const near = local.get(`${file}#${name}`)?.filter(one => one.onSession || !onSession) ?? []
    if (near.length === 0) return shared.get(name)
    return (near.findLast(one => one.at < at) ?? near[0]).helper
  }
  const waiting = []
  for (const [file, source] of sources) {
    for (const match of source.matchAll(platform.define)) {
      const before = source.slice(source.lastIndexOf('\n', match.index) + 1, match.index)
      const own = /^\s|private/.test(before)
      const body = bodyAt(source, match.index)
      const words = /^(?:session: PageSession, )?(?:_ )?key: String/.test(match[2])
      const direct = words ? platform.direct.exec(body) : null
      const entry = { at: match.index, helper: direct ? platform.read(direct) : undefined,
        onSession: match[0].includes('PageSession.') }
      // Private, or written inside something else: its name says nothing about the other files.
      if (own) local.set(`${file}#${match[1]}`, [...(local.get(`${file}#${match[1]}`) ?? []), entry])
      else if (entry.helper) shared.set(match[1], entry.helper)
      if (direct || !words) continue
      const through = platform.prefixed.exec(body)
      if (!through) continue
      const put = helper => { if (own) entry.helper = helper; else shared.set(match[1], helper) }
      const [name] = [through[1], through[3], through[5]].filter(Boolean)
      waiting.push({ file, at: match.index, put, name, prefix: through[2] ?? through[4] ?? '' })
    }
  }
  // A helper that adds a prefix to another one's key; none goes deeper than this.
  for (let round = 0; round < 3; round += 1) {
    for (const { file, at, put, name, prefix } of waiting) {
      const target = find(file, name, at)
      if (target) put({ table: target.table, prefix: target.prefix + prefix })
    }
  }
  for (const [file, source] of sources) {
    for (const match of source.matchAll(/\b(\w+)\(/g)) {
      const receiver = source.slice(Math.max(0, match.index - 40), match.index)
      const helper = find(file, match[1], match.index, /\bsession\.\s*$/.test(receiver))
      if (!helper) continue
      // `row.text("kind")` reads a field of an answer; `session.inbox("…")` asks for words.
      if (/\.\s*$/.test(receiver) && !/\b(session|self|this)\.\s*$/.test(receiver)) continue
      if (/\b(func|fun) (\w+\.)?$/.test(receiver)) continue
      const words = platform.tables.get(helper.table)
      const start = match.index + match[0].length
      const first = /^\s*session,\s*/.exec(source.slice(start, start + 40))
      for (const text of keysIn(source, start + (first?.[0].length ?? 0))) {
        const key = helper.prefix + text
        checked += 1
        if (words?.has(key) || words?.has(`${key}_other`)) continue
        const line = source.slice(0, match.index).split('\n').length
        missing.push(`${file}:${line}: ${helper.table} has no "${key}"`)
      }
    }
  }
}

if (missing.length > 0) {
  console.error(`Native words that have no text (${missing.length} of ${checked} checked):`)
  for (const line of missing) console.error(`  ${line}`)
  process.exit(1)
}
console.log(`${checked} native words have their text.`)
