import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const translations = JSON.parse(readFileSync(new URL('../strings.json', import.meta.url), 'utf8'))
// Execute the bundled UI against a controlled native bridge; this is a DOM
// fixture, not OS shortcut delivery or physical microphone acceptance.
test('native polling shows progress and a persistent shortcut failure after opening', async () => {
  const elements = new Map()
  const element = id => {
    if (!elements.has(id)) elements.set(id, { textContent: '', value: '', replaceChildren() {} })
    return elements.get(id)
  }
  const state = {
    status: { phase: 'downloading', enabled: false, downloadedBytes: 350, totalBytes: 1000 },
    settings: { shortcut: 'Control+Shift+Space', retainHistory: true, captureError: true }, history: [],
  }
  const context = vm.createContext({
    navigator: { language: 'en-GB' },
    document: { getElementById: element, createElement: () => ({}) },
    window: { __TAURI__: { core: { invoke: async (_, { action }) => state[action] } } },
    setTimeout() {},
  })
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/u)[1]
    .replace('__NESSIE_DICTATION_STRINGS__', JSON.stringify(translations)), context)
  await vm.runInContext('refresh()', context)
  assert.equal(element('status').textContent, 'Downloading… 35%')
  assert.equal(element('error').textContent, translations.en[18])
  state.status.downloadedBytes = 750
  await vm.runInContext('refresh()', context)
  assert.equal(element('status').textContent, 'Downloading… 75%')
  assert.equal(element('error').textContent, translations.en[18])
})
