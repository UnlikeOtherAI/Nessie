const language = navigator.language.split('-')[0];
const t = translations[language] || translations.en;
const el = id => document.getElementById(id);
const invoke = (action, args = {}) => window.__TAURI__.core.invoke('dictation_local', { action, ...args });
const bar = new URLSearchParams(window.location.search).get('surface') === 'bar';
document.documentElement.lang = translations[language] ? language : 'en';
for (const node of document.querySelectorAll('[data-text]')) node.textContent = t[Number(node.dataset.text)];
el('search').placeholder = t[47];
el('search').setAttribute('aria-label', t[47]);
el('barCancel').setAttribute('aria-label', t[4]);
el('barStop').setAttribute('aria-label', t[3]);
el('barCancel').title = t[4];
el('barStop').title = t[3];
const isMac = /Mac/.test(navigator.platform);
el('paste').textContent = el('insertionHelp').textContent = t[isMac ? 73 : 26];
if (bar) {
  document.body.classList.add('bar');
  el('app').hidden = true;
  el('recordingBar').hidden = false;
}
let loaded = false, lastHistory = '', lastShortcut = '', history = [], serviceOn = false;
let toastTimer, actionError = '', busy = false, generation = 0, retain = true;
const actionControls = ['download', 'record', 'cancel', 'enabled', 'retain', 'save',
  'clear', 'deleteConfirm', 'service', 'reveal', 'copyAddress', 'barStop', 'barCancel'];
function error(message) {
  el('error').textContent = message;
  el('error').hidden = !message;
  el('deleteError').textContent = message;
  el('deleteError').hidden = !message;
}
function failure(action, reason) {
  const code = typeof reason === 'string' ? reason : reason?.message;
  if (code === 'runtime') return t[62];
  if (action === 'shortcut') return t[28];
  if (action === 'copy' || code === 'clipboard') return t[60];
  if (code === 'microphone') return t[isMac ? 63 : 78];
  if (code === 'not_ready' || code === 'unsupported') return t[64];
  if (code === 'busy') return t[77];
  return t[{ download: 56, enable: 61, retainHistory: 61, service: 66,
    token: 67, clearHistory: 68, record: 65, cancel: 65 }[action] ?? 62];
}
function showPage(settings) {
  el('homePage').hidden = settings;
  el('settingsPage').hidden = !settings;
  for (const [id, active] of [['homeNav', !settings], ['settingsNav', settings]]) {
    el(id).classList.toggle('selected', active);
    if (active) el(id).setAttribute('aria-current', 'page');
    else el(id).removeAttribute('aria-current');
  }
  if (!settings) el('token').textContent = '';
}
function showTab(tab) {
  for (const name of ['general', 'privacy', 'sharing']) {
    const active = tab === name;
    el(name + 'Panel').hidden = !active;
    el(name + 'Tab').setAttribute('aria-selected', String(active));
    el(name + 'Tab').tabIndex = active ? 0 : -1;
  }
  if (tab !== 'sharing') el('token').textContent = '';
}
el('homeNav').onclick = () => showPage(false);
el('settingsNav').onclick = () => showPage(true);
el('editShortcut').onclick = () => { showPage(true); showTab('general'); el('shortcut').focus(); };
const tabs = ['general', 'privacy', 'sharing'];
for (const [index, name] of tabs.entries()) {
  el(name + 'Tab').onclick = () => showTab(name);
  el(name + 'Tab').onkeydown = event => {
    const next = event.key === 'ArrowRight' ? (index + 1) % 3
      : event.key === 'ArrowLeft' ? (index + 2) % 3 : event.key === 'Home' ? 0 : event.key === 'End' ? 2 : null;
    if (next === null) return;
    event.preventDefault(); showTab(tabs[next]); el(tabs[next] + 'Tab').focus();
  };
}
showTab('general');

async function act(action, args = {}) {
  if (busy) return false;
  busy = true; generation++; actionError = ''; error('');
  clearTimeout(toastTimer);
  const previous = actionControls.map(id => [id, el(id).disabled]);
  for (const id of actionControls) el(id).disabled = true;
  el('toast').hidden = true;
  let succeeded = false;
  try { await invoke(action, args); succeeded = true; }
  catch (reason) { actionError = failure(action, reason); }
  finally {
    busy = false;
    await refresh().catch(() => {
      for (const [id, disabled] of previous) el(id).disabled = disabled;
      actionError ||= t[62]; error(actionError);
    });
  }
  return succeeded;
}
async function copy(text) {
  if (await act('copy', { text })) {
    el('toast').textContent = t[21]; el('toast').hidden = false;
    toastTimer = setTimeout(() => { el('toast').hidden = true; }, 2000);
  }
}
el('download').onclick = () => act('download');
el('record').onclick = el('barStop').onclick = () => act('record');
el('cancel').onclick = el('barCancel').onclick = () => act('cancel');
el('enabled').onchange = () => act('enable', { enabled: el('enabled').checked });
el('retain').onchange = () => act('retainHistory', { enabled: el('retain').checked });
el('save').onclick = () => act('shortcut', { shortcut: el('shortcut').value });
el('clear').onclick = () => {
  el('deleteError').hidden = true;
  el('deleteDialog').showModal(); el('deleteCancel').focus();
};
el('deleteCancel').onclick = () => el('deleteDialog').close();
el('deleteConfirm').onclick = async () => {
  if (await act('clearHistory')) el('deleteDialog').close();
};
el('service').onclick = () => { el('token').textContent = ''; return act('service', { enabled: !serviceOn }); };
el('copyAddress').onclick = () => copy(el('endpoint').textContent);
el('reveal').onclick = async () => {
  const epoch = generation;
  try {
    const result = await invoke('token');
    if (epoch === generation && serviceOn && !el('sharingPanel').hidden && !el('settingsPage').hidden) {
      el('token').textContent = result.token;
    }
  } catch (reason) { actionError = failure('token', reason); error(actionError); }
};
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function renderHistory() {
  const query = el('search').value.trim().toLocaleLowerCase();
  const rows = history.filter(row => row.text.toLocaleLowerCase().includes(query));
  const nodes = [];
  let previousDate = '', group;
  for (const row of rows) {
    const date = new Date(row.createdAt * 1000);
    const today = new Date(), yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
    const label = date.toDateString() === today.toDateString() ? t[74]
      : date.toDateString() === yesterday.toDateString() ? t[75]
      : date.toLocaleDateString(navigator.language, { day: 'numeric', month: 'long', year: 'numeric' });
    if (label !== previousDate) {
      nodes.push(make('h3', 'history-date', label));
      group = make('div', 'history-group'); nodes.push(group); previousDate = label;
    }
    const button = make('button', 'transcript');
    const time = make('time', '', date.toLocaleTimeString(navigator.language, { hour: 'numeric', minute: '2-digit' }));
    time.dateTime = date.toISOString();
    const text = make('span', 'transcript-text', row.text);
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#copy-icon'); icon.append(use); icon.setAttribute('aria-hidden', 'true');
    button.append(time, text, icon); button.onclick = () => copy(row.text); group.append(button);
  }
  el('history').replaceChildren(...nodes);
  el('emptyHistory').hidden = !!rows.length;
  el('emptyTitle').textContent = t[query ? 48 : !retain ? 50 : 29];
  el('emptyHelp').textContent = t[query ? 49 : !retain ? 51 : 39];
}
el('search').oninput = renderHistory;
async function refresh() {
  const epoch = generation;
  const [s, p, h] = await Promise.all([invoke('status'), invoke('settings'), bar ? Promise.resolve([]) : invoke('history')]);
  if (epoch !== generation) return;
  for (const id of actionControls) el(id).disabled = busy;
  const downloading = s.phase === 'downloading';
  const ready = s.phase === 'ready';
  const percent = Math.max(0, Math.min(100, Math.floor(100 * s.downloadedBytes / Math.max(1, s.totalBytes))));
  const status = t[p.processing ? 17 : p.recording ? 16 : ready ? (s.enabled ? 15 : 54)
    : downloading ? 19 : s.phase === 'checking' ? 55 : s.phase === 'unsupported' ? 58 : 20]
    + (downloading ? ' ' + percent + '%' : '');
  el('status').textContent = status;
  const seconds = Math.min(55, Math.max(0, p.recordingSeconds || 0));
  el('barStatus').textContent = p.processing ? t[17] : seconds >= 45
    ? t[76].replace('{seconds}', String(55 - seconds))
    : t[59] + ' · 0:' + String(seconds).padStart(2, '0');
  el('barStop').disabled = !p.recording || busy;
  el('barCancel').disabled = !p.recording || busy;
  if (bar) return;
  el('setupCard').hidden = ready;
  el('readyCard').hidden = !ready;
  el('downloadProgress').hidden = !downloading;
  el('downloadStatus').textContent = status;
  el('progress').value = percent;
  el('setupStatus').textContent = s.phase === 'error' ? t[56] : ['checking', 'unsupported'].includes(s.phase) ? status : '';
  el('setupStatus').hidden = !el('setupStatus').textContent;
  el('download').hidden = !['missing', 'error'].includes(s.phase);
  el('download').disabled = busy;
  el('download').textContent = t[s.phase === 'error' ? 57 : 1];
  el('record').disabled = !s.enabled || p.processing || busy;
  el('record').textContent = t[p.recording ? 3 : 2];
  el('cancel').hidden = !p.recording;
  el('cancel').disabled = busy;
  el('shortcutInstruction').textContent = t[36];
  serviceOn = !!s.serviceUrl;
  el('service').textContent = t[serviceOn ? 24 : 23];
  el('service').disabled = !s.enabled || busy;
  el('sharingStatus').textContent = t[serviceOn ? 52 : 53];
  el('connection').hidden = !serviceOn;
  el('endpoint').textContent = s.serviceUrl || '';
  if (!serviceOn) el('token').textContent = '';
  el('enabled').checked = s.enabled;
  el('enabled').disabled = !ready || busy;
  el('modelStatus').textContent = status;
  el('retain').checked = p.retainHistory;
  el('clear').disabled = h.length === 0 || busy;
  if (!loaded || (document.activeElement !== el('shortcut') && el('shortcut').value === lastShortcut)) {
    el('shortcut').value = p.shortcut; loaded = true;
  }
  if (p.shortcut !== lastShortcut) {
    lastShortcut = p.shortcut;
    el('shortcutKeys').replaceChildren(...p.shortcut.split('+').map(key => make('kbd', '', key)));
  }
  error(actionError || (p.shortcutConflict ? t[28] : p.captureError ? failure('record', p.captureError) : ''));
  const historyKey = JSON.stringify([h, p.retainHistory]);
  if (historyKey !== lastHistory) {
    history = h; retain = p.retainHistory; lastHistory = historyKey; renderHistory();
  }
}
async function poll() {
  try { await refresh(); } catch { error(t[62]); }
  setTimeout(poll, 800);
}
poll();
