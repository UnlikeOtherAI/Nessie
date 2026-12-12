// Shell, dictation home and settings. library.js (Notes, Dictionary) and phone.js follow in the same bundle.
const language = navigator.language.split('-')[0];
const t = translations[language] || translations.en;
const el = id => document.getElementById(id);
const invoke = (action, args = {}) => window.__TAURI__.core.invoke('dictation_local', { action, ...args });
const bar = new URLSearchParams(window.location.search).get('surface') === 'bar';
const isMac = /Mac/.test(navigator.platform);
const modifierShortcut = isMac || /Win/.test(navigator.platform);
document.documentElement.lang = translations[language] ? language : 'en';
for (const node of document.querySelectorAll('[data-text]')) node.textContent = t[Number(node.dataset.text)];
for (const [id, index] of [['search', 47], ['noteSearch', 95], ['wordSearch', 117], ['shortcut', 37],
  ['word', 126], ['heardAs', 110], ['noteTitle', 97]]) el(id).placeholder = t[index];
for (const [id, index] of [['search', 47], ['noteSearch', 95], ['wordSearch', 117], ['noteTitle', 98],
  ['barCancel', 4], ['barStop', 3]]) el(id).setAttribute('aria-label', t[index]);
el('barCancel').title = t[4];
el('barStop').title = t[3];
el('paste').textContent = t[isMac ? 73 : 26];
if (modifierShortcut) el('shortcutHelp').textContent = t[201];
el('noteLiveText').dataset.placeholder = t[92];
if (bar) {
  document.body.classList.add('bar');
  el('app').hidden = true;
  el('recordingBar').hidden = false;
}
let page = 'home', tab = 'general', last = { s: {}, p: {} }, lastHistory = '', lastShortcut = '', history = [], serviceOn = false;
let toastTimer, actionError = '', busy = false, generation = 0, retain = true, confirmRun = null;
let clockBase = null, clockNote = false;
let modifierCandidate = '', shortcutCapturing = false;
const actionControls = ['scopeEnable', 'scopeNessie', 'systemWide', 'accessibilitySettings', 'download', 'record', 'turnOn', 'cancel', 'enabled', 'retain', 'shortcutChange', 'clear',
  'deleteConfirm', 'service', 'serviceKey', 'reveal', 'copyAddress', 'copyToken', 'barStop', 'barCancel',
  'phoneEnabled', 'phonePair', 'pairingCancel',
  'noteStart', 'noteStop', 'noteDiscard', 'noteDelete', 'wordSave', 'changeModel', 'otherModels', 'languageAdd'];
const keyNames = Object.fromEntries(Object.entries({ control: ['⌃', 'Ctrl'], ctrl: ['⌃', 'Ctrl'],
  alt: ['⌥', 'Alt'], option: ['⌥', 'Alt'], shift: ['⇧', 'Shift'], command: ['⌘', 'Win'], cmd: ['⌘', 'Win'],
  super: ['⌘', 'Win'], meta: ['⌘', 'Win'], commandorcontrol: ['⌘', 'Ctrl'], cmdorctrl: ['⌘', 'Ctrl'],
}).map(([key, names]) => [key, names[isMac ? 0 : 1]]));
const keyLabel = key => keyNames[key.toLowerCase()] ?? key;
// Sizes read as they do in Finder (decimal) and in Explorer (binary).
const megabytes = bytes => {
  const step = isMac ? 1000 : 1024, size = bytes / step ** 2, large = size >= 1000;
  return new Intl.NumberFormat(navigator.language, { style: 'unit', unit: large ? 'gigabyte' : 'megabyte',
    maximumFractionDigits: large ? 1 : 0 }).format(large ? size / step : size);
};
const DICTATION_MAX_SECONDS = 3600;
const clock = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#' + name + '-icon'); svg.append(use); svg.setAttribute('aria-hidden', 'true');
  return svg;
}
function error(message) {
  for (const id of ['error', 'deleteError']) { el(id).textContent = message; el(id).hidden = !message; }
}
function toast(index) {
  clearTimeout(toastTimer);
  el('toast').textContent = t[index]; el('toast').hidden = false;
  toastTimer = setTimeout(() => { el('toast').hidden = true; }, 2000);
}
function failure(action, reason) {
  const code = typeof reason === 'string' ? reason : reason?.message;
  if (code === 'runtime') return t[62];
  if (action === 'shortcut' || code === 'shortcut' || code === 'shortcut_conflict') return t[28];
  if (action === 'copy' || code === 'clipboard') return t[60];
  if (code === 'microphone') return t[isMac ? 63 : 78];
  if (code === 'not_ready' || code === 'unsupported') return t[64];
  if (code === 'note_active') return t[122];
  if (code === 'duplicate') return t[120];
  if (code === 'busy') return t[77];
  if (action.startsWith('dictionary')) return t[119];
  if (action.startsWith('note')) return t[121];
  if (action.startsWith('model')) return t[142];
  if (action === 'languages') return t[150];
  return t[{ systemWide: 196, download: 56, enable: 61, retainHistory: 61, service: 66, serviceKey: 185, phoneKeyboard: 180,
    phonePair: 181, phoneRemove: 182, token: 67, clearHistory: 68, record: 65, cancel: 65 }[action] ?? 62];
}
const pages = ['home', 'notes', 'dictionary', 'settings'];
function showPage(name) {
  page = name;
  for (const id of pages) {
    el(id + 'Page').hidden = id !== name;
    el(id + 'Nav').classList.toggle('selected', id === name);
    if (id === name) el(id + 'Nav').setAttribute('aria-current', 'page');
    else el(id + 'Nav').removeAttribute('aria-current');
  }
  if (name !== 'settings') { el('token').textContent = ''; capture(false); for (const left of tabLeft) left(null); }
  if (name !== 'notes') showNote(null);
  el('main').scrollTop = 0;
  refresh().catch(() => {});
}
const tabs = ['general', 'models', 'privacy', 'sharing', 'phone'], tabLeft = [];
function showTab(name) {
  tab = name;
  for (const left of tabLeft) left(name);
  for (const id of tabs) {
    el(id + 'Panel').hidden = id !== name;
    el(id + 'Tab').setAttribute('aria-selected', String(id === name));
    el(id + 'Tab').tabIndex = id === name ? 0 : -1;
  }
  if (name !== 'sharing') el('token').textContent = '';
  if (name !== 'general') capture(false);
}
function openTab(name) { showTab(name); refresh().catch(() => {}); }
// The narrow layout shows icons only, so every destination also carries its name.
for (const [name, index] of [['home', 30], ['notes', 79], ['dictionary', 80], ['settings', 6]]) {
  el(name + 'Nav').onclick = () => showPage(name);
  el(name + 'Nav').title = t[index];
  el(name + 'Nav').setAttribute('aria-label', t[index]);
}
for (const name of tabs) {
  el(name + 'Tab').onclick = () => openTab(name);
  el(name + 'Tab').onkeydown = event => {
    const shown = tabs.filter(id => !el(id + 'Tab').hidden), index = shown.indexOf(name);
    const next = event.key === 'ArrowRight' ? shown[(index + 1) % shown.length]
      : event.key === 'ArrowLeft' ? shown[(index + shown.length - 1) % shown.length]
      : event.key === 'Home' ? shown[0] : event.key === 'End' ? shown.at(-1) : null;
    if (!next) return;
    event.preventDefault(); openTab(next); el(next + 'Tab').focus();
  };
}
showTab('general');
el('changeModel').onclick = el('otherModels').onclick = () => { showPage('settings'); showTab('models'); };

async function act(action, args = {}) {
  if (busy) return false;
  busy = true; generation++; actionError = ''; error('');
  clearTimeout(toastTimer);
  const focused = document.activeElement;
  const previous = actionControls.map(id => [id, el(id).disabled]);
  for (const id of actionControls) el(id).disabled = true;
  el('toast').hidden = true;
  let succeeded = false;
  try { succeeded = await invoke(action, args) ?? true; }
  catch (reason) { actionError = failure(action, reason); }
  finally {
    busy = false;
    await refresh().catch(() => {
      for (const [id, disabled] of previous) el(id).disabled = disabled;
      actionError ||= t[62]; error(actionError);
    });
    // A disabled control drops keyboard focus; hand it back once the action settles.
    if (focused?.isConnected && !focused.disabled && document.activeElement !== focused) focused.focus();
  }
  return succeeded;
}
async function copy(text, source) {
  if (!await act('copy', { text })) return;
  toast(21);
  if (!source) return;
  source.classList.add('copied');
  setTimeout(() => source.classList.remove('copied'), 1600);
}
function confirmDelete(title, help, label, run) {
  el('deleteTitle').textContent = t[title]; el('deleteHelp').textContent = t[help];
  el('deleteConfirm').textContent = t[label];
  el('deleteError').hidden = true; confirmRun = run;
  el('deleteDialog').showModal(); el('deleteCancel').focus();
}
el('deleteCancel').onclick = () => el('deleteDialog').close();
el('deleteConfirm').onclick = async () => { if (await confirmRun()) el('deleteDialog').close(); };
el('download').onclick = () => act('download');
el('microphoneSettings').onclick = () => act('microphoneSettings');
el('record').onclick = () => act('record');
el('barStop').onclick = () => act(last.p.note ? 'noteStop' : 'record');
el('cancel').onclick = el('barCancel').onclick = () => act('cancel');
el('turnOn').onclick = () => act('enable', { enabled: true });
el('enabled').onchange = () => act('enable', { enabled: el('enabled').checked });
el('retain').onchange = () => act('retainHistory', { enabled: el('retain').checked });
el('clear').onclick = () => confirmDelete(69, 70, 71, () => act('clearHistory'));
el('service').onchange = () => { el('token').textContent = ''; return act('service', { enabled: el('service').checked }); };
el('serviceKey').onclick = async () => { el('token').textContent = ''; if (await act('serviceKey')) toast(186); };
el('copyAddress').onclick = () => copy(el('endpoint').textContent);
async function accessKey() {
  const epoch = generation;
  try {
    const result = await invoke('token');
    if (epoch === generation && serviceOn && !el('sharingPanel').hidden && page === 'settings') return result.token;
  } catch (reason) { actionError = failure('token', reason); error(actionError); }
  return '';
}
el('reveal').onclick = async () => {
  el('token').textContent = el('token').textContent ? '' : await accessKey();
  el('reveal').textContent = t[el('token').textContent ? 85 : 25];
};
el('copyToken').onclick = async () => {
  const key = el('token').textContent || await accessKey();
  if (key) await copy(key);
};

// The shortcut is recorded from the keys themselves and saved as soon as it is complete.
async function capture(on) {
  modifierCandidate = '';
  shortcutCapturing = false;
  try { await invoke('shortcutCapture', { enabled: on }); }
  catch (reason) { error(failure('shortcut', reason)); return; }
  shortcutCapturing = on;
  el('shortcutShown').hidden = el('shortcutChange').hidden = on;
  el('shortcut').hidden = el('shortcutCancel').hidden = !on;
  el('shortcut').value = '';
  if (on) el('shortcut').focus();
}
el('shortcutChange').onclick = () => capture(true);
el('shortcutCancel').onclick = async () => { await capture(false); el('shortcutChange').focus(); };
el('editShortcut').onclick = async () => {
  showPage('settings'); showTab('general');
  if (last.p.systemWide !== false) await capture(true);
};
el('scopeShortcutChange').onclick = el('editShortcut').onclick;
async function chooseScope(enabled) {
  if (!await act('systemWide', { enabled })) return;
  toast(enabled ? 198 : 199);
  if (page === 'home') el(last.s.phase === 'ready' ? last.s.enabled ? 'record' : 'turnOn' : 'download').focus();
}
el('scopeEnable').onclick = () => chooseScope(true);
el('scopeNessie').onclick = () => chooseScope(false);
el('systemWide').onchange = () => chooseScope(el('systemWide').checked);
el('accessibilitySettings').onclick = () => act('accessibilitySettings');
el('shortcut').onblur = event => { if (event.relatedTarget !== el('shortcutCancel')) capture(false); };
async function saveShortcut(shortcut) {
  shortcutCapturing = false;
  modifierCandidate = '';
  if (await act('shortcut', { shortcut })) { await capture(false); toast(123); el('shortcutChange').focus(); }
  else { await capture(true); el('shortcut').value = ''; }
}
el('shortcut').onkeyup = async event => {
  if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
  const shortcut = modifierCandidate;
  if (shortcut) {
    modifierCandidate = '';
    await saveShortcut(shortcut);
  } else if (!event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) el('shortcut').value = '';
};
// Native release events also cover OS-managed modifier chords whose final
// keyup never reaches the WebView. Both paths use the same save operation.
window.__TAURI__.event?.listen('dictation-shortcut', ({ payload }) => {
  if (shortcutCapturing && modifierShortcut && payload === 'Alt+Shift') return saveShortcut(payload);
}).catch(() => {});
el('shortcut').onkeydown = async event => {
  if (event.key === 'Tab') return;
  event.preventDefault();
  if (event.key === 'Escape') return el('shortcutCancel').onclick();
  const code = event.code || '';
  const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5)
    : code === 'Space' ? code : '';
  const keys = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift',
    event.metaKey && (isMac ? 'Command' : 'Super'), key].filter(Boolean);
  el('shortcut').value = keys.map(keyLabel).join(' + ');
  // Wait for release: Alt+Shift+D must not save or activate Alt+Shift first.
  const modifierKey = ['Alt', 'Shift'].includes(event.key) || /^(Alt|Shift)(Left|Right)$/.test(code);
  modifierCandidate = !key && modifierKey && modifierShortcut
    && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey ? 'Alt+Shift' : '';
  if (!key || !(event.ctrlKey || event.altKey || event.metaKey)) return;
  await saveShortcut(keys.join('+'));
};

function dayGroups(rows, build) {
  const nodes = [], today = new Date(), yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  let previous = '', group;
  for (const row of rows) {
    const date = new Date(row.createdAt * 1000);
    const label = date.toDateString() === today.toDateString() ? t[74]
      : date.toDateString() === yesterday.toDateString() ? t[75]
      : date.toLocaleDateString(navigator.language, { day: 'numeric', month: 'long', year: 'numeric' });
    if (label !== previous) {
      nodes.push(make('h3', 'list-date', label));
      group = make('div', 'list-group'); nodes.push(group); previous = label;
    }
    const time = make('time', '', date.toLocaleTimeString(navigator.language, { hour: 'numeric', minute: '2-digit' }));
    time.dateTime = date.toISOString();
    group.append(build(row, time));
  }
  return nodes;
}
function renderHistory() {
  const query = el('search').value.trim().toLocaleLowerCase();
  const rows = history.filter(row => row.text.toLocaleLowerCase().includes(query));
  el('history').replaceChildren(...dayGroups(rows, (row, time) => {
    const button = make('button', 'transcript');
    const mark = make('span', 'row-mark');
    mark.append(icon('copy'), icon('check'));
    button.append(time, make('span', 'transcript-text', row.text), mark);
    button.onclick = () => copy(row.text, button);
    return button;
  }));
  el('emptyHistory').hidden = !!rows.length;
  el('emptyTitle').textContent = t[query ? 48 : !retain ? 50 : 29];
  el('emptyHelp').textContent = t[query ? 49 : !retain ? 51 : 39];
}
el('search').oninput = renderHistory;

function syncClock(seconds, note) {
  if (seconds === null) { clockBase = null; return; }
  const base = Date.now() - seconds * 1000;
  // The native clock reports whole seconds; only follow it when it disagrees with ours.
  if (clockBase === null || clockNote !== note || Math.abs(base - clockBase) > 1500) clockBase = base;
  clockNote = note; paintClock();
}
function paintClock() {
  if (clockBase === null) return;
  const seconds = Math.max(0, Math.floor((Date.now() - clockBase) / 1000));
  if (clockNote) {
    el('noteClock').textContent = clock(seconds);
    el('barStatus').textContent = t[89] + ' · ' + clock(seconds);
    return;
  }
  // A dictation records until it is stopped; the hour is only a safety limit.
  const capped = Math.min(DICTATION_MAX_SECONDS, seconds), left = DICTATION_MAX_SECONDS - capped;
  el('liveClock').textContent = clock(capped);
  el('liveProgress').value = capped;
  el('barProgress').style.width = capped / DICTATION_MAX_SECONDS * 100 + '%';
  el('recordingBar').classList.toggle('ending', left <= 60);
  el('barStatus').textContent = left <= 60 ? t[76].replace('{seconds}', String(left))
    : t[59] + ' · ' + clock(capped);
}
setInterval(paintClock, 250);

async function refresh() {
  const epoch = generation;
  const [s, p, h, extra] = await Promise.all([invoke('status'), invoke('settings'),
    bar ? [] : invoke('history'), bar ? null : libraryRequests()]);
  if (epoch !== generation) return;
  last = { s, p };
  for (const id of actionControls) el(id).disabled = busy;
  const downloading = s.phase === 'downloading', ready = s.phase === 'ready', note = !!p.note;
  const percent = Math.max(0, Math.min(100, Math.floor(100 * s.downloadedBytes / Math.max(1, s.totalBytes))));
  const model = t[ready ? (s.enabled ? 15 : 54) : downloading ? 19 : s.phase === 'checking' ? 55
    : s.phase === 'unsupported' ? 58 : 20] + (downloading ? ' ' + percent + '%' : '');
  const live = p.recording || p.processing;
  el('status').textContent = live || note ? t[p.processing ? 17 : p.recording ? 59 : 89]
    : ready ? t[s.enabled ? 15 : 31] : downloading ? model : t[s.phase === 'checking' ? 55 : 124];
  el('status').dataset.state = p.recording || note ? 'live'
    : p.processing || downloading || s.phase === 'checking' ? 'busy' : ready && s.enabled ? 'ready' : 'off';
  syncClock(p.recording ? p.recordingSeconds || 0 : note ? p.note.seconds || 0 : null, note && !p.recording);
  if (p.processing || !(p.recording || note)) el('barStatus').textContent = p.processing ? t[17] : '';
  el('barStop').disabled = !(p.recording || note) || busy;
  el('barCancel').disabled = !p.recording || busy;
  el('barCancel').hidden = note && !p.recording;
  if (bar) return;
  const scopePending = p.systemWide === null;
  el('scopeCard').hidden = !scopePending;
  el('scopeShortcutChange').hidden = !p.shortcutConflict;
  el('homeSubtitle').textContent = t[p.systemWide === false || scopePending ? 197 : 33];
  el('shortcutKeys').hidden = p.systemWide === false;
  el('shortcutInstruction').textContent = t[p.systemWide === false ? 200 : 36];
  el('editShortcut').textContent = t[p.systemWide === false ? 191 : 38];
  el('systemWide').checked = p.systemWide === true;
  el('scopeSetting').hidden = p.systemWideChoice === false || p.systemWide === undefined;
  el('systemWide').disabled = busy || live || note;
  const permissionParent = el(page === 'settings' ? 'generalPermissions' : 'homePermissions');
  if (el('accessibilityNotice').parentElement !== permissionParent) permissionParent.append(el('accessibilityNotice'));
  el('accessibilityNotice').hidden = !(p.systemWide === true && p.accessibility === false);
  el('setupCard').hidden = scopePending || ready;
  el('readyCard').hidden = scopePending || !ready;
  el('historySection').hidden = scopePending || (!ready && !h.length);
  el('downloadProgress').hidden = !downloading;
  el('downloadStatus').textContent = model;
  el('downloadSize').textContent = t[81].replace('{done}', megabytes(s.downloadedBytes))
    .replace('{total}', megabytes(s.totalBytes));
  el('progress').value = percent;
  el('requirements').textContent = t[27] + ' ' + t[82].replace('{size}', megabytes(s.totalBytes));
  el('setupStatus').textContent = s.phase === 'error' ? t[56] : ['checking', 'unsupported'].includes(s.phase) ? model : '';
  el('setupStatus').hidden = !el('setupStatus').textContent;
  el('download').hidden = !['missing', 'error'].includes(s.phase);
  el('download').textContent = t[s.phase === 'error' ? 57 : 1];
  el('idleView').hidden = live;
  el('liveView').hidden = !live;
  el('liveStatus').textContent = t[p.processing ? 17 : 59];
  el('liveView').dataset.state = p.processing ? 'busy' : 'live';
  el('liveClock').hidden = el('liveProgress').hidden = !p.recording;
  el('record').hidden = !s.enabled;
  el('record').disabled = p.processing || note || busy;
  el('record').textContent = t[p.recording ? 3 : 2];
  el('turnOn').hidden = s.enabled;
  el('cancel').hidden = !p.recording;
  el('editShortcut').hidden = live;
  el('dictateHint').textContent = !s.enabled ? t[54] : note ? t[122] : '';
  el('dictateHint').hidden = !el('dictateHint').textContent;
  serviceOn = !!s.serviceUrl;
  el('service').checked = serviceOn;
  el('service').disabled = busy;
  el('sharingStatus').textContent = t[serviceOn ? 52 : 53];
  el('connection').hidden = !serviceOn;
  el('endpoint').textContent = s.serviceUrl || '';
  if (!serviceOn) el('token').textContent = '';
  el('reveal').textContent = t[el('token').textContent ? 85 : 25];
  el('enabled').checked = s.enabled;
  el('enabled').disabled = !ready || busy;
  el('modelStatus').textContent = model;
  el('retain').checked = p.retainHistory;
  el('historySync').hidden = !p.historySync;
  const syncIndex = { icloud_connecting: 152, icloud_ready: 153, icloud_pending: 154,
    icloud_signed_out: 155, icloud_unavailable: 156, icloud_account_changed: 157, icloud_error: 158 }[p.historySync];
  el('historySync').textContent = p.historySync ? t[151] + ' ' + t[syncIndex ?? 158] : '';
  el('clear').disabled = h.length === 0 || busy;
  if (p.shortcut !== lastShortcut) {
    lastShortcut = p.shortcut;
    for (const id of ['shortcutKeys', 'shortcutShown']) {
      el(id).replaceChildren(...p.shortcut.split('+').map(key => make('kbd', '', keyLabel(key))));
    }
  }
  el('microphoneSettings').hidden = p.captureError !== 'microphone';
  error(actionError || (p.shortcutConflict ? t[28] : p.captureError ? failure('record', p.captureError) : ''));
  const historyKey = JSON.stringify([h, p.retainHistory]);
  if (historyKey !== lastHistory) {
    history = h; retain = p.retainHistory; lastHistory = historyKey; renderHistory();
  }
  renderLibrary(s, p, extra);
  if (scopePending) { el('notesNav').hidden = true; el('dictionaryNav').hidden = true; }
  renderPhone(p);
}
const reportRefresh = () => { refresh().catch(() => error(t[62])); };
let appearanceRequest = 0;
async function refreshAppearance() {
  const request = ++appearanceRequest;
  try {
    const css = await invoke('appearance');
    if (request === appearanceRequest && typeof css === 'string') el('appearance').textContent = css;
  } catch { /* Keep the palette served with the document if the bridge is unavailable. */ }
}
const events = window.__TAURI__.event;
if (events) {
  events.listen('dictation-appearance', refreshAppearance).then(refreshAppearance, refreshAppearance);
  events.listen('dictation-updated', reportRefresh).then(reportRefresh).catch(() => error(t[62]));
  events.listen('dictation-level', event => {
    const level = Number(event.payload);
    el('barLevel').firstElementChild.style.width = (Number.isFinite(level) ? Math.min(1, Math.max(0, level) * 4) * 100 : 0) + '%';
  }).catch(() => {});
} else setTimeout(reportRefresh);
window.addEventListener?.('focus', reportRefresh);
window.addEventListener?.('focus', refreshAppearance);
