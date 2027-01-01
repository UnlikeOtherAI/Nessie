#!/usr/bin/env node

// Signing out leaves nothing of a person on their phone.
//
// `PersonStore.swift` and `PersonStore.kt` take away what one person wrote and
// chose, and leave the device's other accounts alone. That works for as long as
// everything the apps keep is known. This check finds every place that opens
// storage which outlives the app, and fails when one is not on the list below,
// or when a file opens it more often than the list says.
//
// To add a store: put a person's files on a `PersonStore` shelf and name the
// person in a preference's key. Then list the file here, with how it is emptied.
// The temporary folders (`temporaryDirectory`, `cacheDir`) need no line. They
// are emptied whole.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

/** How what a file keeps leaves the device. */
export const WAYS = {
  person: 'Goes with its person: `PersonStore`, or a preference whose key has their id in it.',
  session: 'Goes when a session ends or another begins, whoever it was.',
  phone: 'Goes when the last person leaves (`forgetSharedHere`): it does not say whose it is.',
  device: 'Stays: how this device shows things. It says nothing about a person.',
}

const CHAT_IOS = 'mobile/modules/nessie-chat/ios/'
const CHAT_ANDROID = 'mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/'
const DICTATION_ANDROID = 'mobile/modules/nessie-dictation/android/src/main/java/expo/modules/nessiedictation/'

/** `[file, lines that open storage, way out]`. */
export const STORES = [
  [`${CHAT_IOS}PersonStore.swift`, 3, 'person'],
  [`${CHAT_IOS}ChannelBrowserMiniature.swift`, 2, 'person'],
  [`${CHAT_IOS}ChannelsHomeStore.swift`, 9, 'person'],
  // The recent channels, under a key with the person's id.
  [`${CHAT_IOS}ShellAttention.swift`, 3, 'person'],
  // The business chosen in a team, the team's default and whether it has several, each under a `PersonStore` key.
  [`${CHAT_IOS}Finance/FinanceHomeData.swift`, 6, 'person'],
  [`${CHAT_IOS}ChannelsHomeTreeStore.swift`, 2, 'person'],
  [`${CHAT_IOS}ChatTicketCreateView.swift`, 2, 'person'],
  // The installation's own files are in `VoiceUsageRelay.swift`, and go before their number does.
  [`${CHAT_IOS}ChatVoiceProvisioner.swift`, 5, 'person'],
  [`${CHAT_IOS}ClientsAccountsConnect.swift`, 2, 'person'],
  [`${CHAT_IOS}ClientsInboxForms.swift`, 2, 'person'],
  [`${CHAT_IOS}ClientsInboxTicketOptions.swift`, 2, 'person'],
  // The receipts of an earlier version, which `PersonStore` removes by the start of their keys.
  [`${CHAT_IOS}mail/MailComposeDraftStore.swift`, 3, 'person'],
  [`${CHAT_IOS}ClientsMailboxOrder.swift`, 2, 'person'],
  // The server puts the person into `preferenceScope`.
  [`${CHAT_IOS}DevPreferences.swift`, 2, 'person'],
  // The T3 groups this person folded, under a `PersonStore` key.
  [`${CHAT_IOS}DevT3List.swift`, 2, 'person'],
  // The pin key includes the person's id in ChatAPI.cacheScope. PersonStore.forget removes it on sign-out.
  [`${CHAT_IOS}T3/T3Computers.swift`, 2, 'person'],
  [`${CHAT_IOS}Finance/FinanceOperation.swift`, 3, 'person'],
  // The widgets of the app group and their feed keys. `HomeWidgetLibrary.forget` takes the person's.
  [`${CHAT_IOS}HomeWidgets/Shared/HomeWidgetStore.swift`, 2, 'person'],
  [`${CHAT_IOS}InstalledRelease.swift`, 1, 'person'],
  [`${CHAT_IOS}NativeListCards.swift`, 1, 'person'],
  [`${CHAT_IOS}NativeTicketCompareCard.swift`, 2, 'person'],
  [`${CHAT_IOS}ReleaseNotes.swift`, 2, 'person'],
  [`${CHAT_IOS}Tables/TableLayoutModel.swift`, 3, 'person'],
  [`${CHAT_IOS}Admin/Agents/AdminAgentConnections.swift`, 2, 'person'],
  [`${CHAT_IOS}Admin/Automations/AutoStepGraph.swift`, 3, 'person'],
  ['mobile/modules/nessie-voice-call/ios/VoiceUsageRelay.swift', 1, 'person'],

  // The skin tone chosen in the emoji picker.
  [`${CHAT_IOS}ChatMedia.swift`, 1, 'device'],
  [`${CHAT_ANDROID}conversation/ConversationEmojiPicker.kt`, 1, 'device'],

  // `keepReads` and `clearCachedHome`.
  [`${CHAT_IOS}ChatReadCache.swift`, 1, 'session'],
  [`${CHAT_IOS}ChannelsHomeCache.swift`, 3, 'session'],
  [`${CHAT_IOS}DevSnapshots.swift`, 1, 'session'],
  ['mobile/modules/nessie-session/ios/KeychainItems.swift', 1, 'session'],

  [`${CHAT_IOS}ClientsInboxPage.swift`, 1, 'device'],
  [`${CHAT_IOS}ClientsOutreachReaderPanels.swift`, 1, 'device'],
  [`${CHAT_IOS}Docs/DocsBrowser.swift`, 1, 'device'],
  [`${CHAT_IOS}Finance/FinanceDocuments.swift`, 2, 'device'],
  [`${CHAT_IOS}PadColumnParts.swift`, 2, 'device'],
  [`${CHAT_IOS}PadColumnResizing.swift`, 3, 'device'],
  [`${CHAT_IOS}mail/NativeThreadsInboxView.swift`, 1, 'device'],
  [`${CHAT_IOS}Projects/SearchPages.swift`, 2, 'device'],
  [`${CHAT_IOS}Admin/Apps/AppsStoreList.swift`, 1, 'device'],
  ['mobile/modules/nessie-session/ios/EarlierInstall.swift', 1, 'device'],
  // It keeps nothing: it takes away what the web page of an earlier version kept.
  ['mobile/modules/nessie-kelpie/ios/EarlierPage.swift', 1, 'device'],
  // The API's address, and the random keys of the progress that was on this phone. Leaving ends all of it first.
  ['mobile/modules/nessie-live-progress/ios/LiveProgressReports.swift', 1, 'device'],

  ['mobile/modules/nessie-dictation/ios/KeyboardHandoff.swift', 1, 'phone'],
  ['mobile/modules/nessie-dictation/ios/NessieDictationModule.swift', 2, 'phone'],
  ['mobile/modules/nessie-phone-keyboard/ios/ComputerLinkStore.swift', 1, 'phone'],

  [`${CHAT_ANDROID}PersonStore.kt`, 2, 'person'],
  // Where an earlier version kept a file. It is only read from there.
  [`${CHAT_ANDROID}ClientDraftStore.kt`, 1, 'person'],
  [`${CHAT_ANDROID}voice/VoiceLedger.kt`, 1, 'person'],
  // One preference file for each person and team, with the person in its name.
  [`${CHAT_ANDROID}mail/MailboxOrder.kt`, 1, 'person'],

  // Which design each place of the Home Screen shows: random ids, which lead nowhere once their person has left.
  [`${CHAT_ANDROID}homewidgets/HomeWidgetPlaces.kt`, 1, 'device'],

  // `retireScope`, `keepReads` and `remember(origin, false)` in `AndroidPagesModule.kt`.
  [`${CHAT_ANDROID}AndroidPagesModule.kt`, 1, 'session'],
  [`${CHAT_ANDROID}ReadScopes.kt`, 1, 'session'],
  [`${CHAT_ANDROID}dev/DevSnapshots.kt`, 1, 'session'],
  [`${CHAT_ANDROID}home/ChannelsLaunchCache.kt`, 2, 'session'],
  // The credentials of the sessions, and the feed keys of a person's widgets under a key with their id.
  [`${CHAT_ANDROID}SealedValues.kt`, 2, 'session'],

  [`${CHAT_ANDROID}InboxPages.kt`, 1, 'device'],
  [`${CHAT_ANDROID}outreach/OutboxPanels.kt`, 1, 'device'],
  [`${CHAT_ANDROID}docs/DocsSort.kt`, 1, 'device'],
  [`${CHAT_ANDROID}finance/FinanceDocuments.kt`, 1, 'device'],
  [`${CHAT_ANDROID}projects/SearchPages.kt`, 1, 'device'],
  [`${CHAT_ANDROID}admin/apps/AppsStoreList.kt`, 1, 'device'],
  // A random label and the times of the last secret copy, never the value. It stays until the clip is gone.
  [`${CHAT_ANDROID}SecretClipboard.kt`, 1, 'device'],
  // The same as `LiveProgressReports.swift`.
  ['mobile/modules/nessie-live-progress/android/src/main/java/works/nessie/progress/LiveProgressMemory.kt', 1, 'device'],

  [`${DICTATION_ANDROID}DictationCore.kt`, 3, 'phone'],
  [`${DICTATION_ANDROID}DictationEngine.kt`, 7, 'phone'],
  [`${DICTATION_ANDROID}DictationKeyboard.kt`, 6, 'phone'],
  [`${DICTATION_ANDROID}DictationModel.kt`, 1, 'phone'],
  [`${DICTATION_ANDROID}NessieDictationModule.kt`, 4, 'phone'],
  [`${DICTATION_ANDROID}SharedEngine.kt`, 10, 'phone'],

  // The people who are here (`people.ts`), the billing reminder each of them closed, the announcement this
  // device closed, and its counts without a person.
  ['mobile/src/core/services/installed.tsx', 5, 'person'],
  // Where the last run was, which `leave` clears, and which groups of a list are open on this device.
  ['mobile/src/core/navigation/create-core.ts', 3, 'session'],
  ['mobile/src/core/navigation/storage.ts', 2, 'session'],
  // What an earlier version kept. It is only removed.
  ['mobile/src/core/navigation/earlier-builds.ts', 5, 'session'],
  ['mobile/src/i18n/use-native-locale.ts', 4, 'device'],
  ['mobile/src/lib/push-notifications.ts', 3, 'device'],
  ['mobile/src/lib/use-direct-android-update.ts', 4, 'device'],
  // The speech model. The texts are in the dictation module's own database.
  ['mobile/src/lib/dictation-download-store.ts', 2, 'device'],
  ['mobile/src/lib/local-dictation.ts', 1, 'device'],
]

const OPENS = {
  swift: new RegExp([
    'UserDefaults', '@AppStorage', '@SceneStorage', '\\bAppStorage\\(', '\\bSceneStorage\\(',
    'pplicationSupportDirectory',
    'cachesDirectory', 'documentDirectory', 'libraryDirectory', 'forSecurityApplicationGroupIdentifier', 'SecItemAdd',
    'NSPersistentContainer', 'ModelContainer\\(', 'sqlite3_open',
  ].join('|')),
  kt: new RegExp([
    'getSharedPreferences', '\\b(?:noBackupF|f)ilesDir\\b', 'getDatabasePath', 'openOrCreateDatabase',
    'SQLiteOpenHelper',
    'databaseBuilder', 'preferencesDataStore', 'getExternalFilesDir', 'AndroidKeyStore',
  ].join('|')),
  ts: /\bAsyncStorage\b|['"]expo-(?:file-system|secure-store|sqlite)|react-native-mmkv/,
}
const languageOf = file => ({ '.swift': 'swift', '.kt': 'kt', '.ts': 'ts', '.tsx': 'ts' })[path.extname(file)] ?? null

const SOURCES = ['mobile/src', 'mobile/modules', 'mobile/plugins', 'packages/mobile-ui/ios/Sources',
  'packages/mobile-ui/android', 'packages/mobile-ui/src']
const SKIPPED = new Set(['node_modules', 'Pods', 'build', 'dist', 'test', 'tests', 'gallery-app', '.gradle'])

/** How many lines of a source open storage. A comment is no use of it. */
export const usesIn = (file, text) => {
  const language = languageOf(file)
  if (!language || /\.test\.tsx?$/.test(file)) return 0
  return text.split('\n').filter(line => !/^\s*(?:\/\/|\/?\*)/.test(line) && OPENS[language].test(line)).length
}

/** What is wrong between the sources and the list, one sentence each. */
export const problemsOf = (found, listed) => {
  const known = new Map(listed.map(([file, uses, way]) => [file, { uses, way }]))
  const problems = []
  if (known.size !== listed.length) problems.push('The list names a file twice.')
  for (const [file, { way }] of known) {
    if (!(way in WAYS)) problems.push(`${file}: "${way}" is no way out of the device.`)
  }
  for (const [file, uses] of found) {
    const entry = known.get(file)
    if (!entry) problems.push(`${file} keeps something on the device (${uses}) and is not on the list.`)
    else if (entry.uses !== uses) problems.push(`${file} opens storage ${uses} times. The list knows ${entry.uses}.`)
  }
  for (const file of known.keys()) {
    if (!found.has(file)) problems.push(`${file} keeps nothing any more. Take it off the list.`)
  }
  return problems
}

const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  if (SKIPPED.has(entry.name)) return []
  const full = path.join(directory, entry.name)
  return entry.isDirectory() ? walk(full) : [full]
})

export const storesOf = root => {
  const found = new Map()
  for (const file of SOURCES.map(source => path.join(root, source)).filter(fs.existsSync).flatMap(walk)) {
    if (!languageOf(file)) continue
    const uses = usesIn(file, fs.readFileSync(file, 'utf8'))
    if (uses) found.set(path.relative(root, file).split(path.sep).join('/'), uses)
  }
  return found
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const problems = problemsOf(storesOf(REPO_ROOT), STORES)
  if (problems.length) {
    console.error('lint-person-stores: every store of the apps has to say how it leaves with its person.')
    for (const problem of problems) console.error(`  ${problem}`)
    console.error('Read the head of scripts/lint-person-stores.mjs before you change the list.')
    process.exit(1)
  }
  console.log(`lint-person-stores: ${STORES.length} files keep something on the phone, and all of them are known`)
}
