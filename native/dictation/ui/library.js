// Notes and Dictionary. Each page appears only when the native side lists it in settings.features,
// so a build without that capability never shows a page that cannot work.
let noteRows = [], wordRows = [], openNote = null, noteRequest = 0, editingWord = null;
let lastNotes = '', lastWords = '', lastModels = '', modelRows = [], searchTimer;
const openGrades = new Set();
const duration = seconds => new Intl.NumberFormat(navigator.language, seconds < 60
  ? { style: 'unit', unit: 'second', unitDisplay: 'narrow' }
  : { style: 'unit', unit: 'minute', unitDisplay: 'short' }).format(seconds < 60 ? seconds : Math.round(seconds / 60));
const has = feature => (last.p.features || []).includes(feature);

// Lists are read only for the page on screen; a note's full text is read when it is opened.
function libraryRequests() {
  return Promise.all([
    page === 'notes' && has('notes') ? invoke('notes', { payload: { query: el('noteSearch').value.trim() } }) : null,
    page === 'dictionary' && has('dictionary') ? invoke('dictionary') : null,
    page === 'settings' && tab === 'models' && has('models') ? invoke('models') : null,
  ]);
}
function renderLibrary(s, p, [notes, words, models]) {
  el('notesNav').hidden = !has('notes');
  el('dictionaryNav').hidden = !has('dictionary');
  el('modelsTab').hidden = el('changeModel').hidden = el('otherModels').hidden = !has('models');
  el('modelTitle').textContent = t[has('models') ? 30 : 32];
  const note = !!p.note, finishing = !!p.noteProcessing;
  el('noteLive').hidden = !note && !finishing;
  el('noteLive').dataset.state = note ? 'live' : 'busy';
  el('noteLiveStatus').textContent = t[note ? 89 : 17];
  el('noteClock').hidden = !note;
  el('noteLiveText').textContent = p.note?.text || '';
  el('noteStop').disabled = el('noteDiscard').disabled = !note || busy;
  el('noteStart').hidden = note || finishing;
  el('noteStart').disabled = !s.enabled || p.recording || p.processing || busy;
  el('noteHint').hidden = !!s.enabled;
  const notesKey = JSON.stringify([notes, el('noteSearch').value.trim()]);
  if (notes && notesKey !== lastNotes) { noteRows = notes; lastNotes = notesKey; renderNotes(); }
  const wordsKey = JSON.stringify(words);
  if (words && wordsKey !== lastWords) { wordRows = words; lastWords = wordsKey; renderWords(); }
  const modelsKey = JSON.stringify([models, p.languages]);
  if (models && modelsKey !== lastModels) { lastModels = modelsKey; renderModels(models); }
}

// The catalogue is data: a model is described by the languages it handles, how well, how fast and how large.
const gradeOrder = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F'];
const languageNames = new Intl.DisplayNames(navigator.language, { type: 'language' });
const languageName = code => {
  const name = languageNames.of(code);
  return name.charAt(0).toLocaleUpperCase(navigator.language) + name.slice(1);
};
const saveLanguages = languages => act('languages', { payload: { languages } });
function renderLanguages(rows, chosen) {
  el('languages').replaceChildren(...chosen.map(code => {
    const chip = make('button', 'chip', languageName(code));
    chip.append(icon('close'));
    chip.setAttribute('aria-label', t[147].replace('{language}', languageName(code)));
    chip.onclick = () => saveLanguages(chosen.filter(value => value !== code));
    return chip;
  }));
  const offered = [...new Set(rows.flatMap(row => (row.languages || Object.keys(row.grades))))].filter(code => !chosen.includes(code))
    .map(code => [code, languageName(code)]).sort((a, b) => a[1].localeCompare(b[1], navigator.language));
  el('languageAdd').replaceChildren(...[['', t[146]], ...offered].map(([code, name]) => {
    const option = make('option', '', name);
    option.value = code;
    return option;
  }));
  el('languageAdd').value = '';
  el('languageAdd').hidden = !offered.length;
  el('languageAdd').onchange = () => el('languageAdd').value && saveLanguages([...chosen, el('languageAdd').value]);
}
// Marks are US school grades per language. The chosen languages come first, so a weak fit is hard to miss.
function gradeMarks(row, chosen) {
  // Missing measurements are unknown, not failed language support.
  const grade = code => row.grades[code] ?? '—';
  const rank = code => gradeOrder.includes(grade(code)) ? gradeOrder.indexOf(grade(code)) : 99;
  const place = code => chosen.includes(code) ? chosen.indexOf(code) : chosen.length;
  const codes = [...new Set([...chosen, ...(row.languages || Object.keys(row.grades))])]
    .filter(code => chosen.includes(code) || grade(code) !== 'F')
    .sort((a, b) => place(a) - place(b) || rank(a) - rank(b) || a.localeCompare(b));
  const open = openGrades.has(row.id) || codes.length <= 8;
  const marks = make('div', 'grades');
  marks.append(...codes.slice(0, open ? codes.length : 8).map(code => {
    const mark = make('span', chosen.includes(code) ? 'grade mine' : 'grade', code.toUpperCase());
    mark.append(make('b', '', grade(code)));
    mark.dataset.grade = grade(code).charAt(0);
    mark.title = languageName(code) + ': ' + grade(code);
    return mark;
  }));
  if (!open) {
    const more = make('button', 'text-button', t[148].replace('{count}', String(codes.length)));
    more.onclick = () => { openGrades.add(row.id); renderModels(modelRows); };
    marks.append(more);
  }
  return marks;
}
function renderModels(rows) {
  const chosen = last.p.languages || [];
  const gigabytes = new Intl.NumberFormat(navigator.language, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 0 });
  modelRows = rows;
  renderLanguages(rows, chosen);
  el('models').replaceChildren(...rows.map(row => {
    const item = make('div', 'model-row'), main = make('div', 'model-main'), title = make('div', 'model-title');
    const spoken = (row.languages || Object.keys(row.grades)).filter(code => row.grades[code] !== 'F'), request = { payload: { id: row.id } };
    title.append(make('strong', '', spoken.length > 4 ? t[137].replace('{count}', String(spoken.length))
      : new Intl.ListFormat(navigator.language, { type: 'conjunction' }).format(spoken.map(languageName))));
    if (row.active) title.append(make('span', 'tag active', t[129]));
    else if (row.recommended) title.append(make('span', 'tag', t[133]));
    main.append(title, make('span', 'muted small',
      [t[{ fast: 134, medium: 135, slow: 136 }[row.speed]], megabytes(row.totalBytes)].filter(Boolean).join(' · ')),
    gradeMarks(row, chosen));
    item.append(main);
    if (row.phase === 'unsupported') {
      item.append(make('span', 'muted small', t[138].replace('{memory}', gigabytes.format(row.minimumMemoryBytes / 2 ** 30))));
    } else if (row.phase === 'downloading' || row.phase === 'checking') {
      const percent = Math.floor(100 * row.downloadedBytes / Math.max(1, row.totalBytes)), progress = make('progress');
      progress.max = 100; progress.value = percent;
      main.append(progress, make('span', 'muted small', t[row.phase === 'checking' ? 55 : 19]
        + (row.phase === 'checking' ? '' : ' ' + percent + '%')));
    } else if (row.phase === 'ready') {
      const remove = make('button', 'icon-button danger'), use = make('button', 'primary', t[130]);
      use.onclick = () => act('modelUse', request);
      remove.append(icon('trash')); remove.title = t[132]; remove.setAttribute('aria-label', t[132]);
      remove.onclick = () => confirmDelete(140, 141, 132, () => act('modelRemove', request));
      item.append(...row.active ? [remove] : [use, remove]);
    } else {
      const download = make('button', '', t[row.phase === 'error' ? 57 : 131]);
      download.onclick = () => act('modelDownload', request);
      item.append(...row.phase === 'error' ? [make('span', 'danger small', t[143]), download] : [download]);
    }
    return item;
  }));
}

function renderNotes() {
  const query = el('noteSearch').value.trim();
  el('notes').replaceChildren(...dayGroups(noteRows, (row, time) => {
    const button = make('button', 'note-row');
    const main = make('span', 'note-main'), meta = make('span', 'note-meta');
    main.append(make('strong', '', row.title || t[97]), make('span', 'note-preview', row.preview));
    meta.append(time, make('span', '', duration(row.durationSeconds)));
    button.append(main, meta);
    button.onclick = () => showNote(row.id);
    return button;
  }));
  el('emptyNotes').hidden = !!noteRows.length;
  el('emptyNotesTitle').textContent = t[query ? 96 : 93];
  el('emptyNotesHelp').textContent = t[query ? 49 : 94];
}
async function showNote(id) {
  const request = ++noteRequest;
  openNote = null;
  for (const control of ['noteTitle', 'noteCopy', 'noteDelete']) el(control).disabled = true;
  el('notesList').hidden = id !== null;
  el('noteDetail').hidden = id === null;
  if (id === null) return;
  el('noteTitle').value = el('noteMeta').textContent = el('noteText').textContent = '';
  try {
    const note = await invoke('note', { payload: { id } });
    if (request !== noteRequest) return;
    openNote = note;
    el('noteTitle').value = note.title;
    for (const control of ['noteTitle', 'noteCopy', 'noteDelete']) el(control).disabled = false;
    el('noteMeta').textContent = new Date(note.createdAt * 1000).toLocaleString(navigator.language,
      { dateStyle: 'long', timeStyle: 'short' }) + ' · ' + duration(note.durationSeconds);
    el('noteText').textContent = note.text || t[106];
    el('noteText').classList.toggle('muted', !note.text);
    el('main').scrollTop = 0;
  } catch (reason) {
    if (request !== noteRequest) return;
    showNote(null); actionError = failure('note', reason); error(actionError);
  }
}
el('noteBack').onclick = () => showNote(null);
el('noteStart').onclick = () => act('noteStart');
el('noteStop').onclick = () => act('noteStop');
el('noteDiscard').onclick = () => confirmDelete(103, 104, 91, () => act('noteDiscard'));
el('noteCopy').onclick = () => openNote && copy(openNote.text);
el('noteDelete').onclick = () => openNote && confirmDelete(101, 102, 71, async () => {
  const removed = await act('noteRemove', { payload: { id: openNote.id } });
  if (removed) showNote(null);
  return removed;
});
el('noteTitle').onchange = () => openNote
  && act('noteSave', { payload: { id: openNote.id, title: el('noteTitle').value.trim() } });
el('noteTitle').onkeydown = event => { if (event.key === 'Enter') el('noteTitle').blur(); };
el('noteSearch').oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { refresh().catch(() => {}); }, 200);
};

function renderWords() {
  const query = el('wordSearch').value.trim().toLocaleLowerCase();
  const rows = wordRows.filter(row => [row.word, ...row.heardAs]
    .some(value => value.toLocaleLowerCase().includes(query)));
  el('words').replaceChildren(...rows.map(row => {
    const item = make('div', 'word-row'), main = make('div', 'word-main');
    main.append(make('strong', '', row.word));
    if (row.heardAs.length) main.append(make('span', 'muted small', t[114].replace('{words}', row.heardAs.join(', '))));
    const edit = make('button', 'icon-button'), remove = make('button', 'icon-button danger');
    edit.append(icon('edit')); edit.title = t[113]; edit.setAttribute('aria-label', t[113]);
    edit.onclick = () => editWord(row);
    remove.append(icon('trash')); remove.title = t[71]; remove.setAttribute('aria-label', t[71]);
    remove.onclick = async () => {
      if (await act('dictionaryRemove', { payload: { id: row.id } }) && editingWord === row.id) editWord(null);
    };
    item.append(main, edit, remove);
    return item;
  }));
  el('words').hidden = !rows.length;
  el('emptyWords').hidden = !!rows.length;
  el('emptyWordsTitle').textContent = t[query ? 118 : 115];
  el('emptyWordsHelp').textContent = t[query ? 49 : 116];
}
function editWord(row) {
  editingWord = row ? row.id : null;
  el('word').value = row ? row.word : '';
  el('heardAs').value = row ? row.heardAs.join(', ') : '';
  el('wordSave').textContent = t[row ? 112 : 111];
  el('wordCancel').hidden = !row;
  if (row) el('word').focus();
}
el('wordCancel').onclick = () => editWord(null);
el('wordSearch').oninput = renderWords;
el('wordForm').onsubmit = async event => {
  event.preventDefault();
  const word = el('word').value.trim();
  if (!word) return;
  const heardAs = el('heardAs').value.split(',').map(value => value.trim()).filter(Boolean);
  if (await act('dictionarySave', { payload: { id: editingWord, word, heardAs } })) { editWord(null); el('word').focus(); }
};
editWord(null);
