#!/usr/bin/env node

// The iOS and Android apps draw everything themselves.
//
// They used to keep the web app in a hidden web view and show it wherever a
// screen was missing. That page is gone, and with it a second session, a second
// set of drafts and a second way back. This check fails when a web engine is
// named again under `mobile/`, the design systems or the shared packages the
// apps bundle, when a manifest there or a workspace patch depends on one, when
// any library brings `react-native-webview` along, or when Expo's own web views
// are linked.
//
// It reads this repository, not the native code of libraries. Two of them link
// the system's engine: `expo-constants` can read a web view's user agent, which
// nothing calls, and React Native reads Android's `CookieManager` for requests
// and sockets. Neither shows a page.
//
// The browser an agent works in (`mobile/modules/nessie-kelpie/`) is a web
// engine by purpose and is not checked. The system's browser, its sign-in sheet
// and its file preview are not web views of the app and may be used.
//
// A page only the web has: build its screen, or open the system's browser.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const APPS = ['mobile/', 'packages/mobile-ui/', 'packages/family-ui/', 'packages/screen-bar/', 'packages/schemas/']
const BROWSER = 'mobile/modules/nessie-kelpie/'
const APP_MANIFEST = 'mobile/package.json'
const WORKSPACE = 'pnpm-workspace.yaml'
const LOCK = 'pnpm-lock.yaml'

const ENGINE = new RegExp([
  '\\b(?:WKWebView|UIWebView)\\b', '\\bimport\\s+WebKit\\b', '<WebKit/', '[\'"]WebKit(?:/[^\'"]*)?[\'"]',
  '\\bandroidx?\\.webkit\\b', '\\breact-native-webview\\b',
  '@nessie/admin-host', 'pages/admin/native-admin', '\\bmetro-admin\\b',
].join('|'), 'g')

/** Libraries that are a web engine. Expo brings the second and third along, so autolinking has to leave them out. */
const EXPO_ENGINES = ['@expo/dom-webview', '@expo/log-box']
const ENGINE_LIBRARIES = ['react-native-webview', ...EXPO_ENGINES]

/** Files that may name an engine, each with its reason. One that names none any more leaves the list. */
export const EXEMPT = new Map([
  ['mobile/test/family-native/run.sh', 'puts back what an older app kept of its web page, to prove the app removes it'],
])

const checked = file => APPS.some(app => file.startsWith(app)) && !file.startsWith(BROWSER)

/** Every engine a text names, with its line. */
export const enginesIn = text => text.split('\n').flatMap((line, index) =>
  [...line.matchAll(ENGINE)].map(([name]) => ({ line: index + 1, name })))

const manifestProblems = (file, text) => {
  const manifest = JSON.parse(text)
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
  const problems = ENGINE_LIBRARIES
    .filter(library => sections.some(section => manifest[section]?.[library]))
    .map(library => `${file} depends on ${library}.`)
  if (file !== APP_MANIFEST) return problems
  const left = manifest.expo?.autolinking?.exclude ?? []
  return problems.concat(EXPO_ENGINES.filter(library => !left.includes(library))
    .map(library => `${file} lets Expo link ${library}. Name it in expo.autolinking.exclude.`))
}

/** What is wrong, one sentence each. `files` holds every tracked file of the apps and the workspace's manifest. */
export const problemsOf = (files, exempt = EXEMPT) => {
  const problems = []
  for (const [file, text] of files) {
    if (file === WORKSPACE) {
      const patched = text.split('\n').filter(line => ENGINE_LIBRARIES.some(library => line.includes(library)))
      for (const line of patched) problems.push(`${file} patches a web engine: ${line.trim()}`)
      continue
    }
    if (file === LOCK) {
      const brought = text.split('\n').some(line => /^ {2}'?react-native-webview@/.test(line))
      if (brought) problems.push(`${file} installs react-native-webview. Find who brings it with pnpm why -r.`)
      continue
    }
    if (!checked(file)) continue
    if (path.posix.basename(file) === 'package.json') problems.push(...manifestProblems(file, text))
    if (exempt.has(file)) continue
    for (const { line, name } of enginesIn(text)) problems.push(`${file}:${line} names ${name}.`)
  }
  for (const file of exempt.keys()) {
    if (!enginesIn(files.get(file) ?? '').length) problems.push(`${file} names no web engine. Take it off the list.`)
  }
  return problems
}

const trackedFiles = root => {
  const listed = execFileSync('git', ['ls-files', '-z', '--', ...APPS, WORKSPACE, LOCK],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean)
  const files = new Map()
  for (const file of listed) {
    const full = path.join(root, file)
    // A file that is deleted and not staged yet is still listed.
    if ((![WORKSPACE, LOCK].includes(file) && !checked(file)) || !fs.existsSync(full) || !fs.statSync(full).isFile()) continue
    const bytes = fs.readFileSync(full)
    if (!bytes.includes(0)) files.set(file, bytes.toString('utf8'))
  }
  return files
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const files = trackedFiles(REPO_ROOT)
  const problems = problemsOf(files)
  if (problems.length) {
    console.error('lint-no-web-engine: the iOS and Android apps carry no web engine.')
    for (const problem of problems) console.error(`  ${problem}`)
    console.error('Read the head of scripts/lint-no-web-engine.mjs for what to use instead.')
    process.exit(1)
  }
  console.log(`lint-no-web-engine: ${files.size} files of the apps name no web engine`
    + (EXEMPT.size ? `, except ${EXEMPT.size} on its list` : ''))
}
