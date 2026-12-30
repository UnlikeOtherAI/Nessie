// Builds mobile/modules/nessie-chat/ios/Dev.xcstrings from the admin's own Dev wording, so
// the native screens say exactly what the web pages say in every language. Run it after
// changing a Dev string the apps show, then `node interface/compile.mjs` for Android's copy.
// `--check` fails when the catalogue is behind the admin's wording.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const LOCALES = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const read = (locale, ns) => JSON.parse(readFileSync(join(root, 'admin/src/i18n/locales', locale, ns + '.json'), 'utf8'))
const flat = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) =>
  typeof value === 'object' && value !== null ? flat(value, prefix + key + '.') : [[prefix + key, String(value)]])

// Whole groups of the admin's `dev` namespace the native screens draw.
const GROUPS = ['work', 'ticket', 'workStage', 'stageReason', 'admission', 'sessionState', 'sessionWaiting',
  'sessionRole', 'sessionSource', 'sessionAnswerIn', 'pull', 'platform', 'machineKind', 'machines',
  'availability', 'pauseAll', 'placement', 'log', 't3', 'doorway', 't3Session', 't3Organize', 'newSession',
  'ciPage', 'build', 'builderella', 'modelPreferences', 'monitor', 'dashboard', 'chat', 'request', 'nav', 'detail', 'watch',
  'notice', 'row', 'sections', 'stage', 'subscriptions']
const SINGLE = ['title', 'monitor.retry', 'monitor.notFound']
// Keys from another namespace, stored under `<namespace>.<key>`.
const FOREIGN = [
  ['triggers', 'facts.recentDeliveries'],
  ...['observed', 'partial', 'unverified', 'waiting', 'sent', 'superseded', 'unmatched']
    .map(key => ['triggers', 'repository.feedback.' + key]),
  ...['all', 'codex', 'claude', 't3', 'terminal'].map(name => ['executors', 'catalog.sources.' + name])]
for (const key of ['description', 'email', 'add', 'remove', 'error', 'loading', 'loadError', 'private', 'doorway']) {
  FOREIGN.push(['executors', 'sharing.' + key])
}
FOREIGN.push(['workflows', 'v2.ticket'], ['executors', 'catalog.source'], ['executors', 'localT3.untitled'],
  ...['waiting', 'paused', 'empty', 'serviceOnly'].map(key => ['executors', 'localT3.' + key]),
  ['executors', 'catalog.more'], ['executors', 'catalog.emptyReported'],
  ...['more', 'show'].map(key => ['executors', 'localT3.' + key]),
  ['executors', 'retainedImport.discover'], ['executors', 'sessions.shared'], ['executors', 'sessions.yours'],
  ...['closed', 'failed', 'interrupted', 'starting', 'unknown', 'waiting_for_input', 'working']
    .map(key => ['statusSentences', 'session.' + key + '.label']),
  ['common', 'autosave.failed'], ['common', 'autosave.retry'], ['common', 'helpRail.guide'], ['common', 'save'], ['common', 'cancel'], ['executors', 'catalog.monitor'], ['executors', 'sessions.list'], ['executors', 'catalog.computerView'],
  ['computersHome', 'presence.online.label'], ['computersHome', 'presence.offline.label'],
  ['common', 'setupDoorway.action'], ['shell', 'navigation.admin'], ['shell', 'adminNav.adminNavigation.groups.computers'])
// Words only the native screens need.
const NATIVE = {
  ...JSON.parse(readFileSync(join(root, 'interface/dev-dashboard-strings.json'), 'utf8')),
  // Why a computer's T3 Code could not be read, by the code the server sends beside its English sentence.
  ...JSON.parse(readFileSync(join(root, 'interface/dev-bridge-strings.json'), 'utf8')),
  // A computer's own sessions, as one of three tabs on a phone: the web's "Computer sessions" does not fit.
  'native.machine.sessions': {
    'en-GB': 'Sessions', 'en-US': 'Sessions', cs: 'Relace', de: 'Sitzungen', es: 'Sesiones', fr: 'Sessions',
    it: 'Sessioni',
  },
  // These pins belong to the connection list on this device, independently of thread pins and T3 model stars.
  'native.machine.others': {
    'en-GB': 'Other computers', 'en-US': 'Other computers', cs: 'Ostatní počítače', de: 'Andere Computer',
    es: 'Otros ordenadores', fr: 'Autres ordinateurs', it: 'Altri computer',
  },
  'native.machine.pin': {
    'en-GB': 'Pin {{computer}}', 'en-US': 'Pin {{computer}}', cs: 'Připnout {{computer}}', de: '{{computer}} anheften',
    es: 'Fijar {{computer}}', fr: 'Épingler {{computer}}', it: 'Fissa {{computer}}',
  },
  'native.machine.unpin': {
    'en-GB': 'Unpin {{computer}}', 'en-US': 'Unpin {{computer}}', cs: 'Odepnout {{computer}}', de: '{{computer}} lösen',
    es: 'Desfijar {{computer}}', fr: 'Désépingler {{computer}}', it: 'Rimuovi {{computer}} dai computer fissati',
  },
  'native.machine.showConnection': {
    'en-GB': 'Show connection details for {{computer}}', 'en-US': 'Show connection details for {{computer}}',
    cs: 'Zobrazit podrobnosti o připojení k počítači {{computer}}', de: 'Verbindungsdetails für {{computer}} anzeigen',
    es: 'Mostrar los detalles de conexión de {{computer}}', fr: 'Afficher les détails de connexion de {{computer}}',
    it: 'Mostra i dettagli della connessione a {{computer}}',
  },
  'native.machine.hideConnection': {
    'en-GB': 'Hide connection details for {{computer}}', 'en-US': 'Hide connection details for {{computer}}',
    cs: 'Skrýt podrobnosti o připojení k počítači {{computer}}', de: 'Verbindungsdetails für {{computer}} ausblenden',
    es: 'Ocultar los detalles de conexión de {{computer}}', fr: 'Masquer les détails de connexion de {{computer}}',
    it: 'Nascondi i dettagli della connessione a {{computer}}',
  },
  'native.otherSessions.title': {
    'en-GB': 'Sessions without a ticket', 'en-US': 'Sessions without a ticket', cs: 'Relace bez tiketu',
    de: 'Sitzungen ohne Ticket', es: 'Sesiones sin ticket', fr: 'Sessions sans ticket', it: 'Sessioni senza ticket',
  },
  'lease.machineSection': {
    'en-GB': 'Local app access', 'en-US': 'Local app access', cs: 'Přístup k místním aplikacím',
    de: 'Zugriff auf lokale Apps', es: 'Acceso a apps locales', fr: 'Accès aux applications locales',
    it: 'Accesso alle app locali',
  },
  'native.otherSessions.description': {
    'en-GB': 'Your own coding sessions that were started without a ticket.',
    'en-US': 'Your own coding sessions that were started without a ticket.',
    cs: 'Vaše vlastní programovací relace spuštěné bez tiketu.',
    de: 'Ihre eigenen Programmiersitzungen, die ohne Ticket gestartet wurden.',
    es: 'Tus propias sesiones de programación iniciadas sin ticket.',
    fr: 'Vos propres sessions de programmation lancées sans ticket.',
    it: 'Le tue sessioni di programmazione avviate senza un ticket.',
  },
}

const copies = new Map()
const put = (key, locale, value) => {
  if (!copies.has(key)) copies.set(key, {})
  copies.get(key)[locale] = value
}
for (const locale of LOCALES) {
  const dev = Object.fromEntries(flat(read(locale, 'dev')))
  for (const [key, value] of flat(read(locale, 'deepTest'))) {
    if (/^(?:reviewState|ticket|severity|home\.tabs|projects|access\.agreement|access\.you|access\.people\.state|agreement)\./.test(key)
      || key === 'access.people.title') {
      put('deepTest.' + key, locale, value)
    }
  }
  for (const [key, value] of Object.entries(dev)) {
    if (GROUPS.some(group => key.startsWith(group + '.')) || SINGLE.includes(key)) put(key, locale, value)
  }
  // The machine's live leases, as the executors catalogue words them.
  const executors = Object.fromEntries(flat(read(locale, 'executors')))
  for (const key of ['localApps', 'until', 'agent', 'end', 'endFailed', 'endOnComputer']) {
    if (executors['lease.' + key]) put('lease.' + key, locale, executors['lease.' + key])
  }
  for (const [ns, key] of FOREIGN) {
    const value = Object.fromEntries(flat(read(locale, ns)))[key]
    if (value) put(ns + '.' + key, locale, value)
  }
}
for (const [key, values] of Object.entries(NATIVE)) for (const locale of LOCALES) put(key, locale, values[locale])

// A plural form one language has and another lacks takes that language's `other`.
for (const [key, values] of [...copies]) {
  const plural = /^(.*)_(one|few|many|other)$/.exec(key)
  if (!plural) continue
  for (const locale of LOCALES) {
    if (values[locale] === undefined) values[locale] = copies.get(plural[1] + '_other')?.[locale]
  }
}

const strings = {}
for (const key of [...copies.keys()].sort()) {
  const values = copies.get(key)
  const missing = LOCALES.filter(locale => !values[locale]?.trim())
  if (missing.length) throw new Error(`${key} has no ${missing.join(', ')}`)
  const unit = value => ({ stringUnit: { state: 'translated', value } })
  strings[key] = {
    extractionState: 'manual',
    localizations: Object.fromEntries([...LOCALES, 'en'].sort().map(locale =>
      [locale, unit(values[locale === 'en' ? 'en-GB' : locale])])),
  }
}
const out = join(root, 'mobile/modules/nessie-chat/ios/Dev.xcstrings')
const source = JSON.stringify({ sourceLanguage: 'en', strings, version: '1.0' }, null, 2) + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8') !== source) throw new Error('Regenerate Dev.xcstrings: node interface/dev-strings.mjs')
} else writeFileSync(out, source)
