import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { URL, fileURLToPath } from 'node:url'

// The iPhone draws a run's stored failure notice (`metadata.agentFailureNotice`) from its own string
// catalogue, so its table must cover the shared notice keys with the web's own words in every locale.
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const swift = read('../../modules/nessie-chat/ios/ChatAgentFailureNotice.swift')
const catalogue = JSON.parse(read('../../modules/nessie-chat/ios/NativeChat.xcstrings')) as {
  strings: Record<string, { localizations: Record<string, { stringUnit?: { value: string } }> }>
}
const schema = read('../../../packages/schemas/src/agent-failure-notice.ts')
const locales = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const web = (locale: string) => (JSON.parse(read(`../../../admin/src/i18n/locales/${locale}/channels.json`)) as {
  agentFailure: Record<string, string>
}).agentFailure

const table = Object.fromEntries([...swift.slice(swift.indexOf('static let copy'), swift.indexOf('static func text'))
  .matchAll(/^\s+"([a-z_]+)": "((?:[^"\\]|\\.)*)",$/gm)].map(match => [match[1], match[2].replace(/\\(.)/g, '$1')]))
const keys = [...schema.slice(schema.indexOf('z.enum(['), schema.indexOf('])'))
  .matchAll(/^\s+'([a-z_]+)',/gm)].map(match => match[1])
// Native arguments are positional; the web names them.
const native = (text: string, names: string[]) => text.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
  names.length === 1 ? '%@' : `%${names.indexOf(name) + 1}$@`)
const argumentNames = (key: string) => key === 'provider_rejected' || key === 'image_rejected'
  ? ['providerDetail', 'modelDetail'] : key === 'work_idle' ? ['agent', 'subject']
    : key === 'local_cli_signed_out' ? ['subject', 'computer', 'command']
      : key === 'local_cli_stopped' ? ['computer'] : key.startsWith('local_cli_') ? ['subject', 'computer'] : []

test('the iPhone presenter covers every shared failure notice key', () => {
  assert.ok(keys.includes('local_pickup_deadline'))
  assert.deepEqual(Object.keys(table).sort(), [...keys].sort())
})

test('each notice reads with the web copy in every supported language', () => {
  for (const key of keys) {
    const entry = catalogue.strings[table[key]]
    assert.ok(entry, `${key} is not in NativeChat.xcstrings`)
    assert.equal(table[key], native(web('en-GB')[key], argumentNames(key)), `${key} English source`)
    for (const locale of locales) {
      assert.equal(entry.localizations[locale]?.stringUnit?.value, native(web(locale)[key], argumentNames(key)),
        `${key} in ${locale}`)
    }
  }
})
