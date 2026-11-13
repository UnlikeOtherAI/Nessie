import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8')
const translations = JSON.parse(readFileSync(new URL('../strings.json', import.meta.url), 'utf8'))
class Element {
  constructor() {
    this.textContent = ''; this.value = ''; this.hidden = false; this.children = []
    this.attributes = {}; this.dataset = {}
    this.classList = { add() {}, toggle() {} }
  }
  setAttribute(key, value) { this.attributes[key] = value }
  removeAttribute(key) { delete this.attributes[key] }
  replaceChildren(...children) { this.children = children }
  append(...children) { this.children.push(...children) }
  focus() {}
  showModal() { this.open = true }
  close() { this.open = false }
}
function fixture({ bar = false } = {}) {
  const elements = new Map()
  const element = id => {
    if (!elements.has(id)) elements.set(id, new Element())
    return elements.get(id)
  }
  const state = {
    status: { phase: 'downloading', enabled: false, downloadedBytes: 350, totalBytes: 1000 },
    settings: { shortcut: 'Control+Shift+Space', retainHistory: true, captureError: 'microphone' },
    history: [],
  }
  let rejectCopy = false, rejectShortcut = false
  const calls = [], timers = new Map()
  let timerId = 0
  const context = vm.createContext({
    translations, URLSearchParams, navigator: { language: 'en-GB', platform: 'Win32' },
    document: {
      getElementById: element, querySelectorAll: () => [], createElement: () => new Element(),
      createElementNS: () => new Element(), documentElement: {}, body: new Element(),
    },
    window: {
      location: { search: bar ? '?surface=bar' : '' },
      __TAURI__: { core: { invoke: async (_, { action, ...args }) => {
        calls.push(action)
        if (state.hold === action) await state.pending
        if (action === 'copy' && rejectCopy) throw new Error('clipboard')
        if (action === 'shortcut' && rejectShortcut) throw new Error('shortcut')
        if (action === 'shortcut') state.settings.shortcut = args.shortcut
        if (action === 'clearHistory') state.history = []
        if (state.reject === action) throw new Error('failure')
        return state[action]
      } } },
    },
    setTimeout(callback, delay) { timers.set(++timerId, { callback, delay }); return timerId },
    clearTimeout(id) { timers.delete(id) },
  })
  vm.runInContext(source, context)
  const refresh = () => vm.runInContext('refresh()', context)
  return { element, state, refresh, calls, expireToast: () => {
    for (const [id, timer] of timers) if (timer.delay === 2000) { timers.delete(id); timer.callback() }
  }, rejectCopy: value => { rejectCopy = value },
    rejectShortcut: value => { rejectShortcut = value } }
}
// Controlled native bridge: these tests do not establish physical shortcut,
// microphone, target insertion or window-focus behavior.
test('download survives navigation; persistent native failures and retry remain visible', async () => {
  const { element, state, refresh } = fixture()
  await refresh()
  assert.equal(element('downloadStatus').textContent, 'Downloading… 35%')
  assert.equal(element('progress').value, 35)
  assert.equal(element('error').textContent, translations.en[78])
  element('settingsNav').onclick()
  state.status.downloadedBytes = 750
  await refresh()
  assert.equal(element('homePage').hidden, true)
  element('homeNav').onclick()
  assert.equal(element('downloadStatus').textContent, 'Downloading… 75%')
  assert.equal(element('error').hidden, false)
  state.settings.captureError = false
  state.settings.shortcutConflict = true
  await refresh()
  assert.equal(element('error').textContent, translations.en[28])
  state.settings.shortcutConflict = false
  await element('save').onclick()
  assert.equal(element('error').hidden, true)
  state.status.phase = 'error'
  await refresh()
  assert.equal(element('download').textContent, translations.en[57])
  assert.equal(element('setupStatus').textContent, translations.en[56])
  state.status.phase = 'unsupported'
  await refresh()
  assert.equal(element('download').hidden, true)
  assert.equal(element('setupStatus').textContent, translations.en[58])
})

test('history search and date groups keep text safe; clipboard feedback expires without replacing readiness', async () => {
  const { element, state, refresh, rejectCopy, expireToast } = fixture()
  state.status.phase = 'ready'; state.status.enabled = true; state.settings.captureError = false
  state.history = [
    { text: '<script>Public sample</script>', createdAt: 1794574800 },
    { text: 'Another transcript', createdAt: 1794488400 },
  ]
  await refresh()
  assert.equal(element('readyCard').hidden, false)
  assert.equal(element('setupCard').hidden, true)
  assert.equal(element('history').children.length, 4)
  const row = element('history').children[1].children[0]
  assert.equal(row.children[1].textContent, '<script>Public sample</script>')
  await row.onclick(); await refresh()
  assert.equal(element('status').textContent, translations.en[15])
  assert.equal(element('toast').hidden, false)
  expireToast()
  assert.equal(element('toast').hidden, true)
  rejectCopy(true)
  await row.onclick(); await refresh()
  assert.equal(element('status').textContent, translations.en[15])
  assert.equal(element('toast').hidden, true)
  assert.equal(element('error').textContent, translations.en[60])
  element('search').value = 'ANOTHER'; element('search').oninput()
  assert.equal(element('history').children.length, 2)
  element('search').value = 'not present'; element('search').oninput()
  assert.equal(element('emptyTitle').textContent, translations.en[48])
  element('search').value = ''; state.history = []; state.settings.retainHistory = false
  await refresh()
  assert.equal(element('emptyTitle').textContent, translations.en[50])
  assert.equal(element('clear').disabled, true)
})

test('failed shortcut changes preserve the saved keys, and settings hide the access key on departure', async () => {
  const { element, state, refresh, rejectShortcut } = fixture()
  await refresh()
  element('shortcut').value = 'Control+Shift'; rejectShortcut(true)
  await element('save').onclick()
  assert.equal(state.settings.shortcut, 'Control+Shift+Space')
  assert.equal(element('shortcutKeys').children.at(-1).textContent, 'Space')
  assert.equal(element('error').textContent, translations.en[28])
  element('settingsNav').onclick(); element('sharingTab').onclick()
  element('token').textContent = 'fixture-secret'
  element('privacyTab').onclick()
  assert.equal(element('token').textContent, '')
  assert.equal(element('privacyTab').attributes['aria-selected'], 'true')
  assert.equal(element('generalPanel').hidden, true)
})

test('the recording bar never requests history or exposes library controls', async () => {
  const { element, state, refresh, calls } = fixture({ bar: true })
  state.settings.recording = true; state.settings.captureError = false
  await refresh()
  assert.equal(element('app').hidden, true)
  assert.equal(element('recordingBar').hidden, false)
  assert.equal(element('barStatus').textContent, translations.en[59] + ' · 0:00')
  state.settings.recordingSeconds = 49
  await refresh()
  assert.equal(element('barStatus').textContent, translations.en[76].replace('{seconds}', '6'))
  assert.equal(element('barStop').disabled, false)
  assert.equal(calls.includes('history'), false)
  state.settings.recording = false; state.settings.processing = true
  await refresh()
  assert.equal(element('barStatus').textContent, translations.en[17])
  assert.equal(element('barStop').disabled, true)
})

test('native saves disable the next action immediately, then restore controls after acknowledgement', async () => {
  const { element, state, refresh } = fixture()
  state.status.phase = 'ready'; state.status.enabled = true; state.settings.captureError = false
  await refresh()
  let release
  state.hold = 'retainHistory'; state.pending = new Promise(resolve => { release = resolve })
  const saving = element('retain').onchange()
  assert.equal(element('service').disabled, true)
  assert.equal(element('save').disabled, true)
  release(); await saving
  assert.equal(element('service').disabled, false)
  assert.equal(element('save').disabled, false)
})


test('history deletion requires confirmation and Cancel preserves transcripts', async () => {
  const { element, state, refresh, calls } = fixture()
  state.history = [{ text: 'Keep this until confirmed', createdAt: 1794574800 }]
  await refresh()
  element('clear').onclick()
  assert.equal(element('deleteDialog').open, true)
  assert.equal(calls.includes('clearHistory'), false)
  element('deleteCancel').onclick()
  assert.equal(element('deleteDialog').open, false)
  assert.equal(state.history.length, 1)
  element('clear').onclick()
  await element('deleteConfirm').onclick()
  assert.equal(state.history.length, 0)
  assert.equal(element('deleteDialog').open, false)
})

test('action and persistent native errors identify the failed capability', async () => {
  const { element, state, refresh } = fixture()
  for (const [code, index] of [['clipboard', 60], ['not_ready', 64], ['runtime', 62], ['audio', 65]]) {
    state.settings.captureError = code
    await refresh()
    assert.equal(element('error').textContent, translations.en[index])
  }
  state.settings.captureError = null
  for (const [action, control, index] of [['enable', 'enabled', 61], ['service', 'service', 66], ['token', 'reveal', 67]]) {
    state.reject = action
    await (element(control).onclick || element(control).onchange)()
    assert.equal(element('error').textContent, translations.en[index])
  }
})
