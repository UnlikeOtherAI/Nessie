import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = ['app.js', 'library.js', 'phone.js'].map(name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')).join('\n')
const translations = JSON.parse(readFileSync(new URL('../strings.json', import.meta.url), 'utf8'))
class Element {
  constructor() {
    this.textContent = ''; this.value = ''; this.hidden = false; this.children = []
    this.attributes = {}; this.dataset = {}; this.style = {}
    this.classList = { add() {}, remove() {}, toggle() {} }
  }
  setAttribute(key, value) { this.attributes[key] = value }
  removeAttribute(key) { delete this.attributes[key] }
  replaceChildren(...children) { this.children = children }
  append(...children) { this.children.push(...children) }
  focus() {}
  blur() {}
  showModal() { this.open = true }
  close() { this.open = false }
}
function fixture({ bar = false, platform = 'Win32' } = {}) {
  const elements = new Map()
  const element = id => {
    if (!elements.has(id)) elements.set(id, new Element())
    return elements.get(id)
  }
  const state = {
    status: { phase: 'downloading', enabled: false, downloadedBytes: 350, totalBytes: 1000 },
    settings: { shortcut: 'Control+Shift+Space', retainHistory: true, captureError: 'microphone' },
    history: [], appearance: '',
  }
  let rejectCopy = false, rejectShortcut = false
  const calls = [], requests = [], timers = new Map(), listeners = new Map()
  let timerId = 0
  const context = vm.createContext({
    translations, URLSearchParams, navigator: { language: 'en-GB', platform },
    document: {
      getElementById: element, querySelectorAll: () => [], createElement: () => new Element(),
      createElementNS: () => new Element(), documentElement: {}, body: new Element(),
    },
    window: {
      location: { search: bar ? '?surface=bar' : '' },
      __TAURI__: { event: { listen: async (name, handler) => {
        listeners.set(name, handler); return () => listeners.delete(name)
      } }, core: { invoke: async (_, { action, ...args }) => {
        calls.push(action); requests.push({ action, ...args })
        if (state.hold === action) await state.pending
        if (state.reject === action) throw new Error(state.rejectWith || 'failure')
        if (action === 'copy' && rejectCopy) throw new Error('clipboard')
        if (action === 'shortcut' && rejectShortcut) throw new Error('shortcut')
        if (action === 'shortcut') state.settings.shortcut = args.shortcut
        if (action === 'systemWide') state.settings.systemWide = args.enabled
        if (action === 'clearHistory') state.history = []
        return state[action]
      } } },
    },
    setTimeout(callback, delay) { timers.set(++timerId, { callback, delay }); return timerId },
    clearTimeout(id) { timers.delete(id) },
    setInterval() {},
  })
  vm.runInContext(source, context)
  const refresh = () => vm.runInContext('refresh()', context)
  return { element, state, refresh, calls, requests,
    appearanceChanged: () => listeners.get('dictation-appearance')?.(),
    nativeShortcut: payload => listeners.get('dictation-shortcut')?.({ payload }), expireToast: () => {
    for (const [id, timer] of timers) if (timer.delay === 2000) { timers.delete(id); timer.callback() }
  }, rejectCopy: value => { rejectCopy = value },
    rejectShortcut: value => { rejectShortcut = value } }
}
const chord = (code, modifiers = {}) => ({ key: code, code, preventDefault() {}, ...modifiers })
test('the library and recording bar accept live appearance changes and recover from a failed read', async () => {
  for (const bar of [false, true]) {
    const { state, element, appearanceChanged } = fixture({ bar });
    await appearanceChanged();
    state.appearance = ':root{--nav-surface:#181827;--surface:#fff;color-scheme:light;}';
    await appearanceChanged();
    assert.equal(element('appearance').textContent, state.appearance);
    state.reject = 'appearance';
    state.appearance = ':root{--nav-surface:#dfe7fd;--surface:#fff;color-scheme:light;}';
    await appearanceChanged();
    assert.match(element('appearance').textContent, /#181827/);
    state.reject = null;
    await appearanceChanged();
    assert.equal(element('appearance').textContent, state.appearance);
  }
});
test('first use asks before recording and declining keeps local dictation available', async () => {
  const { state, element, refresh, requests } = fixture()
  state.status.phase = 'ready'; state.status.enabled = true
  state.settings.captureError = false; state.settings.systemWide = null
  await refresh()
  assert.equal(element('scopeCard').hidden, false)
  assert.equal(element('readyCard').hidden, true)
  await element('scopeNessie').onclick()
  assert.equal(state.settings.systemWide, false)
  assert.equal(element('scopeCard').hidden, true)
  assert.equal(element('readyCard').hidden, false)
  assert.equal(element('shortcutKeys').hidden, true)
  assert.equal(element('shortcutInstruction').textContent, translations.en[200])
  assert.equal(element('systemWide').checked, false)
  assert.equal(requests.filter(({ action }) => action === 'record').length, 0)
  await refresh()
  assert.equal(element('scopeCard').hidden, true)
})
test('failed global enable preserves the question and offers shortcut recovery', async () => {
  const { state, element, refresh, requests } = fixture({ platform: 'MacIntel' })
  state.settings.captureError = false; state.settings.systemWide = null
  state.settings.shortcutConflict = true; state.reject = 'systemWide'; state.rejectWith = 'shortcut_conflict'
  await refresh(); await element('scopeEnable').onclick()
  assert.equal(state.settings.systemWide, null)
  assert.equal(element('scopeCard').hidden, false)
  assert.equal(element('scopeShortcutChange').hidden, false)
  assert.equal(element('error').textContent, translations.en[28])
  state.reject = null; state.settings.shortcutConflict = false; state.settings.accessibility = false
  await element('scopeEnable').onclick()
  assert.equal(state.settings.systemWide, true)
  assert.equal(element('scopeCard').hidden, true)
  assert.equal(element('accessibilityNotice').hidden, false)
  await element('accessibilitySettings').onclick()
  assert.equal(requests.some(({ action }) => action === 'accessibilitySettings'), true)
  assert.equal(requests.some(({ action }) => action === 'record'), false)
  state.settings.accessibility = true; await refresh()
  assert.equal(element('accessibilityNotice').hidden, true)
  state.settings.recording = true; await refresh()
  assert.equal(element('systemWide').disabled, true)
})
test('standalone keeps global dictation and permission guidance without a choice toggle', async () => {
  const { element, state, refresh, requests } = fixture({ platform: 'MacIntel' })
  state.status.phase = 'ready'; state.status.enabled = true; state.settings.captureError = false
  state.settings.systemWide = true; state.settings.systemWideChoice = false; state.settings.accessibility = false
  await refresh()
  assert.equal(element('scopeCard').hidden, true)
  assert.equal(element('readyCard').hidden, false)
  element('settingsNav').onclick(); await refresh()
  assert.equal(element('scopeSetting').hidden, true)
  assert.equal(element('accessibilityNotice').hidden, false)
  assert.equal(requests.some(({ action }) => action === 'systemWide'), false)
})
// Controlled native bridge: these tests do not establish physical shortcut,
// microphone, target insertion or window-focus behavior.
test('download survives navigation; persistent native failures and retry remain visible', async () => {
  const { element, state, refresh } = fixture()
  await refresh()
  assert.equal(element('downloadStatus').textContent, 'Downloading… 35%')
  assert.equal(element('status').textContent, 'Downloading… 35%')
  assert.equal(element('progress').value, 35)
  assert.equal(element('historySection').hidden, true)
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
  await element('shortcut').onkeydown(chord('KeyD', { ctrlKey: true, shiftKey: true }))
  assert.equal(state.settings.shortcut, 'Control+Shift+D')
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
  assert.equal(element('historySection').hidden, false)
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

test('the shortcut is recorded from the keys; incomplete or refused ones keep the saved keys', async () => {
  const { element, state, refresh, calls, rejectShortcut } = fixture()
  await refresh()
  await element('editShortcut').onclick()
  assert.equal(calls.includes('shortcutCapture'), true)
  assert.equal(element('settingsPage').hidden, false)
  assert.equal(element('shortcut').hidden, false)
  // Modifiers alone, and Shift with a letter, are ordinary typing rather than a shortcut.
  await element('shortcut').onkeydown(chord('ControlLeft', { ctrlKey: true }))
  await element('shortcut').onkeydown(chord('KeyD', { shiftKey: true }))
  assert.equal(calls.includes('shortcut'), false)
  assert.equal(element('shortcut').value, 'Shift + D')
  rejectShortcut(true)
  await element('shortcut').onkeydown(chord('KeyK', { ctrlKey: true, altKey: true }))
  assert.equal(state.settings.shortcut, 'Control+Shift+Space')
  assert.equal(element('shortcutKeys').children.at(-1).textContent, 'Space')
  assert.equal(element('error').textContent, translations.en[28])
  assert.equal(element('shortcut').hidden, false)
  rejectShortcut(false)
  await element('shortcut').onkeydown(chord('KeyK', { ctrlKey: true, altKey: true }))
  assert.equal(state.settings.shortcut, 'Control+Alt+K')
  assert.equal(element('shortcutShown').children.map(key => key.textContent).join(' '), 'Ctrl Alt K')
  assert.equal(element('shortcut').hidden, true)
  assert.equal(element('toast').textContent, translations.en[123])
  await element('shortcutChange').onclick()
  await element('shortcut').onkeydown(chord('Escape'))
  assert.equal(element('shortcut').hidden, true)
  element('settingsNav').onclick(); element('sharingTab').onclick()
  element('token').textContent = 'fixture-secret'
  element('privacyTab').onclick()
  assert.equal(element('token').textContent, '')
  assert.equal(element('privacyTab').attributes['aria-selected'], 'true')
  assert.equal(element('generalPanel').hidden, true)
})

test('Alt+Shift saves on release in either order on Windows and Mac, without losing ordinary chords', async () => {
  for (const platform of ['Win32', 'MacIntel']) for (const first of ['Alt', 'Shift']) {
    const { element, state, refresh, calls } = fixture({ platform })
    await refresh(); await element('editShortcut').onclick()
    await element('shortcut').onkeydown(chord(first + 'Left', first === 'Alt' ? { altKey: true } : { shiftKey: true }))
    await element('shortcut').onkeydown(chord(first === 'Alt' ? 'ShiftLeft' : 'AltLeft', { altKey: true, shiftKey: true }))
    assert.equal(calls.includes('shortcut'), false)
    await element('shortcut').onkeyup(chord(first + 'Left', first === 'Alt' ? { shiftKey: true } : { altKey: true }))
    assert.equal(calls.includes('shortcut'), false)
    await element('shortcut').onkeyup(chord(first === 'Alt' ? 'ShiftLeft' : 'AltLeft'))
    assert.equal(state.settings.shortcut, 'Alt+Shift')
    assert.equal(element('shortcut').hidden, true)
    await element('shortcutChange').onclick()
    await element('shortcut').onkeydown(chord('AltLeft', { altKey: true }))
    await element('shortcut').onkeydown(chord('ShiftLeft', { altKey: true, shiftKey: true }))
    await element('shortcut').onkeydown(chord('KeyD', { altKey: true, shiftKey: true }))
    assert.equal(state.settings.shortcut, 'Alt+Shift+D')
  }
})

test('modifier capture accepts OS key events without physical key codes', async () => {
  const { element, state, refresh } = fixture()
  await refresh(); await element('editShortcut').onclick()
  await element('shortcut').onkeydown({ ...chord(''), key: 'Alt', altKey: true })
  await element('shortcut').onkeydown({ ...chord(''), key: 'Shift', altKey: true, shiftKey: true })
  await element('shortcut').onkeyup({ ...chord(''), key: 'Shift', altKey: true })
  await element('shortcut').onkeyup({ ...chord(''), key: 'Alt' })
  assert.equal(state.settings.shortcut, 'Alt+Shift')
})

test('native modifier releases complete capture once when the WebView misses keyup', async () => {
  const { element, state, refresh, calls, nativeShortcut } = fixture()
  await refresh(); await nativeShortcut('Alt+Shift')
  assert.equal(calls.includes('shortcut'), false)
  await element('editShortcut').onclick()
  await nativeShortcut('unexpected')
  assert.equal(calls.includes('shortcut'), false)
  await nativeShortcut('Alt+Shift')
  assert.equal(state.settings.shortcut, 'Alt+Shift')
  assert.equal(element('shortcut').hidden, true)
  await nativeShortcut('Alt+Shift')
  assert.equal(calls.filter(action => action === 'shortcut').length, 1)
  assert.equal(calls.includes('record'), false)
})

test('the recording bar never requests history or exposes library controls', async () => {
  const { element, state, refresh, calls } = fixture({ bar: true })
  state.settings.recording = true; state.settings.captureError = false
  await refresh()
  assert.equal(element('app').hidden, true)
  assert.equal(element('recordingBar').hidden, false)
  assert.equal(element('barStatus').textContent, translations.en[59] + ' · 0:00')
  // A dictation runs past the engine's 55 seconds; only the hour's last minute counts down.
  state.settings.recordingSeconds = 75
  await refresh()
  assert.equal(element('barStatus').textContent, translations.en[59] + ' · 1:15')
  state.settings.recordingSeconds = 3594
  await refresh()
  assert.equal(element('barStatus').textContent, translations.en[76].replace('{seconds}', '6'))
  assert.equal(element('barStop').disabled, false)
  assert.equal(calls.includes('history'), false)
  state.settings.recording = false; state.settings.processing = true
  await refresh()
  assert.equal(element('barStatus').textContent, translations.en[17])
  assert.equal(element('barStop').disabled, true)
  // A note keeps the same bar, but a long recording cannot be thrown away from it.
  state.settings.processing = false; state.settings.note = { seconds: 754, text: '' }
  await refresh()
  assert.equal(element('barStatus').textContent, translations.en[89] + ' · 12:34')
  assert.equal(element('barCancel').hidden, true)
  await element('barStop').onclick()
  assert.equal(calls.includes('noteStop'), true)
  assert.equal(calls.includes('notes'), false)
})

test('native saves disable the next action immediately, then restore controls after acknowledgement', async () => {
  const { element, state, refresh } = fixture()
  state.status.phase = 'ready'; state.status.enabled = true; state.settings.captureError = false
  await refresh()
  let release
  state.hold = 'retainHistory'; state.pending = new Promise(resolve => { release = resolve })
  const saving = element('retain').onchange()
  assert.equal(element('service').disabled, true)
  assert.equal(element('shortcutChange').disabled, true)
  release(); await saving
  assert.equal(element('service').disabled, false)
  assert.equal(element('shortcutChange').disabled, false)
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

test('turning dictation off offers one press to turn it back on', async () => {
  const { element, state, refresh, requests } = fixture()
  state.status.phase = 'ready'; state.settings.captureError = false
  await refresh()
  assert.equal(element('record').hidden, true)
  assert.equal(element('turnOn').hidden, false)
  assert.equal(element('status').textContent, translations.en[31])
  assert.equal(element('dictateHint').textContent, translations.en[54])
  await element('turnOn').onclick()
  assert.equal(JSON.stringify(requests.find(request => request.action === 'enable')), '{"action":"enable","enabled":true}')
})

test('notes and dictionary stay hidden until the native side offers them, then read only the page on screen', async () => {
  const { element, state, refresh, calls, requests } = fixture()
  state.status.phase = 'ready'; state.status.enabled = true; state.settings.captureError = false
  await refresh()
  assert.equal(element('notesNav').hidden, true)
  assert.equal(element('dictionaryNav').hidden, true)
  state.settings.features = ['notes', 'dictionary']
  state.notes = [{ id: 7, createdAt: 1794574800, title: '', durationSeconds: 125, preview: 'Opening words' }]
  state.note = { id: 7, createdAt: 1794574800, title: '', durationSeconds: 125, text: '<b>Opening</b> words and the rest' }
  state.dictionary = [{ id: 1, word: 'Nessie', heardAs: ['nessy'] }]
  await refresh(); await refresh()
  assert.equal(element('notesNav').hidden, false)
  assert.equal(calls.includes('notes') || calls.includes('dictionary'), false)
  element('notesNav').onclick(); await refresh()
  const row = element('notes').children[1].children[0]
  assert.equal(row.children[0].children[0].textContent, translations.en[97])
  await row.onclick()
  assert.equal(element('noteText').textContent, '<b>Opening</b> words and the rest')
  assert.equal(element('notesList').hidden, true)
  element('noteTitle').value = ' Planning '
  await element('noteTitle').onchange()
  assert.equal(JSON.stringify(requests.find(request => request.action === 'noteSave').payload), '{"id":7,"title":"Planning"}')
  element('noteDelete').onclick()
  assert.equal(calls.includes('noteRemove'), false)
  await element('deleteConfirm').onclick()
  assert.equal(calls.includes('noteRemove'), true)
  assert.equal(element('noteDetail').hidden, true)
  state.settings.note = { seconds: 61, text: 'Live words' }
  await refresh()
  assert.equal(element('noteLive').hidden, false)
  assert.equal(element('noteClock').textContent, '1:01')
  assert.equal(element('noteStart').hidden, true)
  assert.equal(element('record').disabled, true)
  assert.equal(element('dictateHint').textContent, translations.en[122])
  element('noteDiscard').onclick()
  assert.equal(element('deleteDialog').open, true)
  assert.equal(calls.includes('noteDiscard'), false)
  await element('deleteConfirm').onclick()
  assert.equal(calls.includes('noteDiscard'), true)
  state.settings.note = null
  element('dictionaryNav').onclick(); await refresh()
  assert.equal(element('words').children.length, 1)
  element('word').value = ' Kubernetes '; element('heardAs').value = 'cooper netties, , kubernetties'
  await element('wordForm').onsubmit({ preventDefault() {} })
  assert.equal(JSON.stringify(requests.find(request => request.action === 'dictionarySave').payload),
    '{"id":null,"word":"Kubernetes","heardAs":["cooper netties","kubernetties"]}')
  assert.equal(element('word').value, '')
  element('words').children[0].children[1].onclick()
  assert.equal(element('word').value, 'Nessie')
  assert.equal(element('wordSave').textContent, translations.en[112])
  state.reject = 'dictionarySave'; state.rejectWith = 'duplicate'
  await element('wordForm').onsubmit({ preventDefault() {} })
  assert.equal(JSON.stringify(requests.findLast(request => request.action === 'dictionarySave').payload),
    '{"id":1,"word":"Nessie","heardAs":["nessy"]}')
  assert.equal(element('error').textContent, translations.en[120])
  assert.equal(element('word').value, 'Nessie')
})

test('the model catalogue grades every chosen language and saves the language choice', async () => {
  const { element, state, refresh, calls, requests } = fixture()
  state.status.phase = 'ready'; state.status.enabled = true; state.settings.captureError = false
  state.settings.features = ['models']; state.settings.languages = ['cs', 'en']
  state.models = [
    { id: 'english', grades: { en: 'A-' }, speed: 'fast', totalBytes: 731357568, phase: 'ready', active: true },
    { id: 'many', grades: { en: 'A-', de: 'B+', cs: 'C+', fr: 'B+', es: 'A', it: 'A+', mt: 'F' }, speed: 'medium',
      totalBytes: 739508576, downloadedBytes: 0, phase: 'missing', recommended: true },
  ]
  await refresh(); await refresh()
  assert.equal(element('modelsTab').hidden, false)
  assert.equal(calls.includes('models'), false)
  element('changeModel').onclick(); await refresh()
  assert.equal(element('modelsPanel').hidden, false)
  const [english, many] = element('models').children
  const marks = row => row.children[0].children[2].children.map(mark => mark.textContent + ' ' + mark.children[0].textContent)
  // Czech was chosen first and this model was never measured on it.
  assert.deepEqual(marks(english), ['CS —', 'EN A-'])
  assert.equal(english.children[0].children[0].children[0].textContent, 'English')
  assert.equal(english.children[0].children[0].children[1].textContent, translations.en[129])
  assert.deepEqual(marks(many), ['CS C+', 'EN A-', 'IT A+', 'ES A', 'DE B+', 'FR B+'])
  assert.equal(many.children[0].children[0].children[0].textContent, translations.en[137].replace('{count}', '6'))
  assert.equal(many.children[0].children[0].children[1].textContent, translations.en[133])
  await many.children[1].onclick()
  assert.equal(JSON.stringify(requests.findLast(request => request.action === 'modelDownload').payload), '{"id":"many"}')
  english.children[1].onclick()
  assert.equal(element('deleteDialog').open, true)
  assert.equal(calls.includes('modelRemove'), false)
  element('deleteCancel').onclick()
  assert.deepEqual(element('languages').children.map(chip => chip.textContent), ['Czech', 'English'])
  assert.deepEqual(element('languageAdd').children.map(option => option.value), ['', 'fr', 'de', 'it', 'mt', 'es'])
  element('languageAdd').value = 'de'
  await element('languageAdd').onchange()
  assert.equal(JSON.stringify(requests.findLast(request => request.action === 'languages').payload), '{"languages":["cs","en","de"]}')
  await element('languages').children[0].onclick()
  assert.equal(JSON.stringify(requests.findLast(request => request.action === 'languages').payload), '{"languages":["en"]}')
})
