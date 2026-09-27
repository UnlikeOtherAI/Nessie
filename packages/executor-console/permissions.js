const lines = (id) => byId(id).value.split('\n').map((line) => line.trim()).filter(Boolean)
// A folder is shown by its own name, as the person's file manager shows it.
const folderLabel = (path) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

const renderChannel = (value) => {
  const configuration = value.existingClaudeChannelConfiguration
  byId('claude-steps').hidden = !configuration
  byId('claude-unavailable').hidden = Boolean(configuration)
  byId('claude-channel-config').textContent = configuration ? JSON.stringify(configuration, null, 2) : ''
}

const renderFolders = (value) => {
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
    remove.setAttribute('aria-label', `Stop sharing ${folderLabel(folder.path)} with ${teamLabel(value.executorId)}`)
    remove.onclick = () => saveNow('folders', 'Folders', () => ({
      workspaceFolders: description.reach.folders.filter((entry) => entry.name !== folder.name),
    }))
    row.append(name, remove)
    folders.append(row)
  }
  byId('last-folder').hidden = !last
}

const renderAllowlistState = () => {
  const listed = byId('command-mode').value === 'allowlist'
  byId('command-allowlist').disabled = !listed
  byId('allowlist-unused').hidden = listed
  byId('allowlist-needed').hidden = !listed || lines('command-allowlist').length > 0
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
  const policy = value.commandPolicy
  byId('command-mode').value = policy.mode
  byId('command-allowlist').value = policy.allowlist.join('\n')
  byId('command-denylist').value = policy.denylist.join('\n')
  renderAllowlistState()
}

/**
 * One save for one team. It restates the folders and operations exactly as
 * the team last reported them, so a change in one section never narrows
 * another. `changes` reads the page when the save runs, so a burst of typing
 * saves the latest text once; it answers null while the edit is incomplete.
 */
const saveSection = (key, executorId, section, changes, revert) => async () => {
  const input = changes()
  if (!input) return
  const label = teamLabel(executorId)
  setSaveStatus(`Saving and reconnecting ${label}…`)
  try {
    const base = description?.executorId === executorId ? description : await invoke('executor_describe', { executorId })
    const next = await invoke('executor_configure', {
      executorId,
      configurationInput: { operationKeys: base.policy.operations, workspaceFolders: base.reach.folders, ...input },
    })
    if (executorId === currentExecutorId) { description = next; renderPermissions(next, { fields: false }) }
    if (!autosave.settling()) return
    setSaveStatus('Settings saved')
    await notify('Settings saved', `${section} for ${label}`)
  } catch (error) {
    if (executorId === currentExecutorId && description) revert?.(description)
    const retry = () => autosave.now(key, saveSection(key, executorId, section, changes, revert))
    setSaveStatus(`${section} for ${label} weren’t saved: ${error?.message ?? error} Your previous settings still apply.`, retry)
  }
}
const saveNow = (key, section, changes, revert) => {
  if (!currentExecutorId) return reportError('Add a team first.')
  const group = `${currentExecutorId}:${key}`
  return autosave.now(group, saveSection(group, currentExecutorId, section, changes, revert))
}
const saveLater = (key, section, changes) => {
  if (!currentExecutorId) return
  const group = `${currentExecutorId}:${key}`
  autosave.schedule(group, saveSection(group, currentExecutorId, section, changes))
}

// Only listed commands with an empty list would refuse everything, so that
// choice waits, visibly, until the list has its first command.
const commandChanges = () => {
  renderAllowlistState()
  const mode = byId('command-mode').value
  if (mode === 'allowlist' && !lines('command-allowlist').length) return null
  return { commandPolicy: { mode, allowlist: lines('command-allowlist'), denylist: lines('command-denylist') } }
}

// A new folder is named after its directory, the way the runtime names one.
const folderName = (path) => {
  const base = folderLabel(path).toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'folder'
  const taken = new Set(description.reach.folders.map((folder) => folder.name))
  let name = base
  for (let index = 2; taken.has(name); index += 1) name = `${base.slice(0, 36)}-${index}`
  return name
}

byId('add-folder').onclick = () => attempt(async () => {
  const path = await invoke('executor_choose_folder')
  // Native and runtime validation own path, overlap and name rules.
  if (path) await saveNow('folders', 'Folders', () => ({
    workspaceFolders: [...description.reach.folders, { name: folderName(path), path }],
  }))
})
byId('command-mode').onchange = () => saveNow('commands', 'Commands', commandChanges)
for (const id of ['command-allowlist', 'command-denylist']) {
  byId(id).oninput = () => { renderAllowlistState(); saveLater('commands', 'Commands', commandChanges) }
  byId(id).onblur = () => autosave.flush()
}
byId('existing-coding-sessions').onchange = () => saveNow('sessions', 'Existing sessions', () => ({
  existingCodingSessionsEnabled: byId('existing-coding-sessions').checked,
}), (saved) => { byId('existing-coding-sessions').checked = saved.existingCodingSessionsEnabled !== false })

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
  try {
    await invoke('executor_set_autostart', { enabled })
    setSaveStatus('Settings saved')
    await notify('Settings saved', enabled ? 'Nessie Executor opens when you log in' : 'Nessie Executor no longer opens when you log in')
  } finally { await loadAutostart() }
})
