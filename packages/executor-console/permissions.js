const lines = (id) => byId(id).value.split('\n').map((line) => line.trim()).filter(Boolean)
// A folder is shown by its own name, as the person's file manager shows it.
const folderLabel = (path) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

const renderChannel = (value) => {
  const configuration = value.existingClaudeChannelConfiguration
  byId('claude-steps').hidden = !configuration
  byId('claude-unavailable').hidden = Boolean(configuration)
  byId('claude-channel-config').textContent = configuration ? JSON.stringify(configuration, null, 2) : ''
}

const renderFolders = (value) => keepFocus(byId('reach-folders'), () => {
  const folders = byId('reach-folders')
  folders.replaceChildren()
  const last = value.reach.folders.length === 1
  for (const folder of value.reach.folders) {
    const row = document.createElement('div')
    row.className = 'folder-row'
    const name = document.createElement('div')
    name.className = 'folder-name'
    name.textContent = folderLabel(folder.path)
    const path = document.createElement('small')
    path.textContent = folder.path
    name.append(path)
    const remove = document.createElement('button')
    remove.textContent = 'Remove'
    remove.disabled = last
    remove.dataset.key = folder.name
    remove.setAttribute('aria-label', `Stop sharing ${folderLabel(folder.path)} with ${teamLabel(value.executorId)}`)
    remove.onclick = () => saveNow('folders', 'Folders', (base) => ({
      workspaceFolders: base.reach.folders.filter((entry) => entry.name !== folder.name),
    }))
    row.append(name, remove)
    folders.append(row)
  }
  byId('last-folder').hidden = !last
}, () => byId('add-folder'))

const renderAllowlistState = () => {
  const listed = byId('command-mode').value === 'allowlist'
  byId('command-allowlist').disabled = !listed
  byId('allowlist-unused').hidden = listed
  byId('allowlist-needed').hidden = !listed || lines('command-allowlist').length > 0
}

const renderCommandFields = (policy) => {
  byId('command-mode').value = policy.mode
  byId('command-allowlist').value = policy.allowlist.join('\n')
  byId('command-denylist').value = policy.denylist.join('\n')
  renderAllowlistState()
}

/**
 * `fields` repaints the editable inputs. It is set only when a team's
 * settings are first shown: repainting after a save would overwrite whatever
 * the person typed while that save was running.
 */
const renderPermissions = (value, { fields }) => {
  renderChannel(value)
  renderFolders(value)
  if (!fields) return
  byId('existing-coding-sessions').checked = value.existingCodingSessionsEnabled !== false
  renderCommandFields(value.commandPolicy)
}

/** Command rules that were refused stay in the fields when the person comes back to that team. */
const restoreDrafts = (executorId) => {
  const draft = saveProblems.get(`${executorId}:commands`)?.input?.commandPolicy
  if (draft) renderCommandFields(draft)
}

const sameRules = (left, right) => {
  const normal = (rules) => JSON.stringify(rules.map((rule) => rule.replace(/\s+/g, ' ').trim()).sort())
  return normal(left) === normal(right)
}
/** Whether the settings Nessie Executor now reports include this change. */
const applied = (input, saved) => {
  if (input.commandPolicy) {
    return saved.commandPolicy.mode === input.commandPolicy.mode
      && sameRules(saved.commandPolicy.allowlist, input.commandPolicy.allowlist)
      && sameRules(saved.commandPolicy.denylist, input.commandPolicy.denylist)
  }
  if (input.existingCodingSessionsEnabled !== undefined) {
    return (saved.existingCodingSessionsEnabled !== false) === input.existingCodingSessionsEnabled
  }
  return sameRules(saved.reach.folders.map((folder) => folder.name), input.workspaceFolders.map((folder) => folder.name))
}

/**
 * One save for one team. `changes` turns that team's current settings into
 * the change — captured when the person made it, never read from the page
 * later — so a retry sends exactly what was attempted, for the team it was
 * attempted for. Folders and operations are restated as the team reports
 * them, so a change in one section never narrows another.
 */
const saveSection = (group, executorId, section, changes) => async () => {
  const label = teamLabel(executorId)
  const retry = () => autosave.now(group, saveSection(group, executorId, section, changes))
  let input
  setSaveNote(`Saving and reconnecting ${label}…`)
  try {
    const base = description?.executorId === executorId ? description : await invoke('executor_describe', { executorId })
    input = changes(base)
    const next = await invoke('executor_configure', {
      executorId,
      configurationInput: { operationKeys: base.policy.operations, workspaceFolders: base.reach.folders, ...input },
    })
    if (executorId === currentExecutorId) {
      description = next
      renderPermissions(next, { fields: false })
      // A switch shows what is saved once nothing newer is waiting (after a retry it had been put back).
      if (input.existingCodingSessionsEnabled !== undefined && autosave.settling()) {
        byId('existing-coding-sessions').checked = next.existingCodingSessionsEnabled !== false
      }
    }
    setSaveProblem(group, null)
    if (!autosave.settling()) return
    setSaveNote('Settings saved')
    await notify('Settings saved', `${section} for ${label}`)
  } catch (error) {
    await reportSaveFailure({ group, executorId, section, input, retry, reason: error?.message ?? String(error) })
  }
}

/**
 * A save can fail before anything was written or after it — while reading
 * the result back or reconnecting. The team's settings are read again so the
 * footer says which, and the page shows what is really in force.
 */
const reportSaveFailure = async ({ group, executorId, section, input, retry, reason }) => {
  const label = teamLabel(executorId)
  let saved
  try { saved = await invoke('executor_describe', { executorId }) } catch {
    setSaveProblem(group, { input, retry, message: `Couldn’t confirm which settings are active for ${label}. ${reason}` })
    return
  }
  if (executorId === currentExecutorId) {
    description = saved
    renderPermissions(saved, { fields: false })
    byId('existing-coding-sessions').checked = saved.existingCodingSessionsEnabled !== false
  }
  setSaveProblem(group, input && applied(input, saved)
    ? { retry, message: `Settings saved, but ${label} couldn’t reconnect: ${reason}` }
    : { input, retry, message: `${section} for ${label} weren’t saved: ${reason} Your previous settings still apply.` })
}

const saveNow = (key, section, changes) => {
  if (!currentExecutorId) return reportError('Add a team first.')
  const group = `${currentExecutorId}:${key}`
  return autosave.now(group, saveSection(group, currentExecutorId, section, changes))
}

/**
 * The command rules as they stand now. Only listed commands with an empty
 * list would refuse everything, so that choice waits, visibly, until the list
 * has its first command.
 */
const saveCommands = (immediately) => {
  renderAllowlistState()
  if (!currentExecutorId) return
  const group = `${currentExecutorId}:commands`
  const commandPolicy = {
    mode: byId('command-mode').value, allowlist: lines('command-allowlist'), denylist: lines('command-denylist'),
  }
  if (commandPolicy.mode === 'allowlist' && !commandPolicy.allowlist.length) {
    autosave.cancel(group)
    setSaveProblem(group, { input: { commandPolicy }, message: 'Command changes not saved. Add at least one allowed command.' })
    return
  }
  const run = saveSection(group, currentExecutorId, 'Commands', () => ({ commandPolicy }))
  if (immediately) autosave.now(group, run)
  else autosave.schedule(group, run)
}

// A new folder is named after its directory, the way the runtime names one.
const folderName = (path, base) => {
  const stem = folderLabel(path).toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'folder'
  const taken = new Set(base.reach.folders.map((folder) => folder.name))
  let name = stem
  for (let index = 2; taken.has(name); index += 1) name = `${stem.slice(0, 36)}-${index}`
  return name
}

byId('add-folder').onclick = () => attempt(async () => {
  const path = await invoke('executor_choose_folder')
  // Native and runtime validation own path, overlap and name rules.
  if (path) await saveNow('folders', 'Folders', (base) => ({
    workspaceFolders: [...base.reach.folders, { name: folderName(path, base), path }],
  }))
})
byId('command-mode').onchange = () => saveCommands(true)
for (const id of ['command-allowlist', 'command-denylist']) {
  byId(id).oninput = () => saveCommands(false)
  byId(id).onblur = () => autosave.flush()
}
byId('existing-coding-sessions').onchange = () => {
  const existingCodingSessionsEnabled = byId('existing-coding-sessions').checked
  saveNow('sessions', 'Existing sessions', () => ({ existingCodingSessionsEnabled }))
}

byId('open-claude-channel').onclick = () => { clearErrors(); byId('claude-dialog').showModal() }
for (const button of document.querySelectorAll('[data-copy]')) {
  button.onclick = () => attempt(async () => {
    const block = byId(button.dataset.copy)
    try {
      await navigator.clipboard.writeText(block.textContent)
      button.textContent = 'Copied'
      setTimeout(() => { button.textContent = 'Copy' }, 2000)
    } catch {
      // The page may not be allowed to write to the clipboard; the text is selected instead.
      window.getSelection().selectAllChildren(block)
      throw new Error('Couldn’t copy. The text is selected: press ⌘C or Ctrl+C.')
    }
  })
}

const loadAutostart = async () => {
  byId('autostart').checked = (await invoke('executor_autostart')).enabled
}
byId('autostart').onchange = () => attempt(async () => {
  const enabled = byId('autostart').checked
  setSaveNote('Saving…')
  try {
    await invoke('executor_set_autostart', { enabled })
    setSaveNote('Settings saved')
    await notify('Settings saved', enabled ? 'Nessie Executor opens when you log in' : 'Nessie Executor no longer opens when you log in')
  } catch (error) {
    setSaveNote('')
    throw error
  } finally { await loadAutostart() }
})
