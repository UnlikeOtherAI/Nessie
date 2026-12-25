// One copy of the Admin translations for SwiftUI and Android's page-copy.gradle: the words a
// conversation's Triggers section says about one trigger (AgentTriggerRow.tsx, trigger-presentation.ts,
// lib/schedule-words.ts and lib/status-sentences.ts).
import { readFileSync, writeFileSync } from 'node:fs'


const locales = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const uses = {
  triggers: [
    'circuit.count', 'circuit.errors', 'circuit.paused', 'circuit.resumeHelp',
    'document.action', 'document.duration', 'document.kinds', 'document.scope', 'document.summary',
    'emailReceived.label', 'emailReceived.legacy', 'emailReceived.sourceError', 'emailReceived.sourceUnavailable',
    'health',
    'intake.name',
    'managedSource.inbound', 'managedSource.responder', 'managedSource.service',
    'relative', 'repository.name', 'runState',
    'schedule', 'summary',
    'ticket.both', 'ticket.manual',
    'visibility.private', 'visibility.privateTitle',
    'watch.summary', 'watch.type',
  ],
  agents: ['triggers.lastRun', 'triggers.nextRun', 'triggers.notRunYet'],
  statusSentences: ['trigger.active.label', 'trigger.done.label', 'trigger.error.label',
    'trigger.needs_reauthorization.label', 'trigger.paused.label', 'unknown.label', 'trigger.watch'],
}
const strings = {}
function add(source, key, locale) {
  if (typeof source === 'string' && source.trim()) {
    const entry = strings[key] ??= { extractionState: 'manual', localizations: {} }
    const translated = { stringUnit: { state: 'translated', value: source } }
    entry.localizations[locale] = translated
    if (locale === 'en-GB') entry.localizations.en = translated
  } else if (source && typeof source === 'object') {
    for (const [name, child] of Object.entries(source)) add(child, key + '.' + name, locale)
  } else throw new Error('Missing trigger translation ' + locale + ' ' + key)
}
/** Every label of a catalogue event: `internalEvents.<name parts>.label`, and nothing else of an event. */
const addEventLabels = (events, locale) => {
  const visit = (node, path) => {
    for (const [name, child] of Object.entries(node)) {
      if (child && typeof child === 'object') visit(child, path + '.' + name)
      else if (name === 'label') add(child, path + '.label', locale)
    }
  }
  visit(events, 'internalEvents')
}
for (const locale of locales) {
  for (const [ns, keys] of Object.entries(uses)) {
    const url = new URL('../admin/src/i18n/locales/' + locale + '/' + ns + '.json', import.meta.url)
    const data = JSON.parse(readFileSync(url, 'utf8'))
    for (const key of keys) {
      add(key.split('.').reduce((obj, field) => obj?.[field], data), ns === 'triggers' ? key : ns + '.' + key, locale)
    }
    if (ns === 'triggers') addEventLabels(data.internalEvents, locale)
  }
}
for (const [key, entry] of Object.entries(strings)) {
  for (const locale of locales) {
    const other = key.replace(/_(one|few|many)$/, '_other')
    entry.localizations[locale] ??= strings[other]?.localizations[locale]
    if (!entry.localizations[locale]) throw new Error('Missing trigger translation ' + locale + ' ' + key)
  }
}
const out = new URL('../mobile/modules/nessie-chat/ios/Triggers.xcstrings', import.meta.url)
const sorted = Object.fromEntries(Object.entries(strings).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
const source = JSON.stringify({ sourceLanguage: 'en', strings: sorted, version: '1.0' }, null, 2) + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8').replaceAll('\r\n', '\n') !== source) throw new Error('Run node interface/trigger-strings.mjs')
} else writeFileSync(out, source)
