const lines = (id) => byId(id).value.split('\n').map((line) => line.trim()).filter(Boolean)

/**
 * `fields` repaints the editable inputs. It is set only when a team's
 * settings are first shown: repainting after a save would overwrite whatever
 * the person typed while that save was running.
 */
const renderPermissions = (value, { fields }) => {
  byId('claude-channel-config').textContent = value.existingClaudeChannelConfiguration
    ? JSON.stringify(value.existingClaudeChannelConfiguration, null, 2)
    : 'Turn this team’s connection on to prepare its channel configuration.'
  const folders = byId('reach-folders')
  folders.replaceChildren()
  for (const folder of value.reach.folders) {
    const row = document.createElement('div')
    row.className = 'folder-row'
    const name = document.createElement('div')
    name.className = 'folder-name'
    name.textContent = folder.name
    const path = document.createElement('small')
    path.textContent = folder.path
    name.append(path)
    const remove = document.createElement('button')
    remove.textContent = 'Remove'
    remove.onclick = () => saveNow('folders', 'Folders', () => ({
      workspaceFolders: description.reach.folders.filter((entry) => entry.name !== folder.name),
    }))
    row.append(name, remove)
    folders.append(row)
  }
  byId('command-availability').textContent = value.policy.operations.includes('command.run') ? ''
    : 'Command rules are saved locally. Sandboxed command execution requires a configured guest runtime; interactive terminals run on this computer.'
  if (!fields) return
  byId('existing-coding-sessions').checked = value.existingCodingSessionsEnabled !== false
  const policy = value.commandPolicy
  byId('command-mode').value = policy.mode
  byId('command-allowlist').value = policy.allowlist.join('\n')
  byId('command-denylist').value = policy.denylist.join('\n')
  byId('command-allowlist').disabled = policy.mode === 'all'
}

/**
 * One save for one team. It restates the folders and operations exactly as
 * the team last reported them, so a change in one section never narrows
 * another. `changes` reads the page when the save runs, so a burst of typing
 * saves the latest text once.
 */
const saveSection = (executorId, section, changes) => async () => {
  const input = changes()
  if (!input) return
  try {
    const base = description?.executorId === executorId ? description : await invoke('executor_describe', { executorId })
    const next = await invoke('executor_configure', {
      executorId,
      configurationInput: { operationKeys: base.policy.operations, workspaceFolders: base.reach.folders, ...input },
    })
    if (executorId === currentExecutorId) { description = next; renderPermissions(next, { fields: false }) }
    if (autosave.settling()) await notify('Settings saved', `${section} for ${teamLabel(executorId)}`)
  } catch (error) { reportError(`${section} for ${teamLabel(executorId)} were not saved. ${error?.message ?? error}`) }
}
const saveNow = (key, section, changes) => {
  if (!currentExecutorId) return reportError('Add a team first.')
  return autosave.now(`${currentExecutorId}:${key}`, saveSection(currentExecutorId, section, changes))
}
const saveLater = (key, section, changes) => {
  if (!currentExecutorId) return
  autosave.schedule(`${currentExecutorId}:${key}`, saveSection(currentExecutorId, section, changes))
}

const commandChanges = () => ({ commandPolicy: {
  mode: byId('command-mode').value, allowlist: lines('command-allowlist'), denylist: lines('command-denylist'),
} })
// A new folder is named after its directory, the way the runtime names one.
const folderName = (path) => {
  const base = path.split(/[\\/]/).filter(Boolean).at(-1)?.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'folder'
  const taken = new Set(description.reach.folders.map((folder) => folder.name))
  let name = base
  for (let index = 2; taken.has(name); index += 1) name = `${base.slice(0, 36)}-${index}`
  return name
}

byId('add-folder').onclick = () => attempt(async () => {
  if (!description) throw new Error('Add a team first.')
  const path = await invoke('executor_choose_folder')
  // Native and runtime validation own path, overlap and name rules.
  if (path) await saveNow('folders', 'Folders', () => ({
    workspaceFolders: [...description.reach.folders, { name: folderName(path), path }],
  }))
})
byId('command-mode').onchange = () => {
  byId('command-allowlist').disabled = byId('command-mode').value === 'all'
  saveNow('commands', 'Commands', commandChanges)
}
for (const id of ['command-allowlist', 'command-denylist']) {
  byId(id).oninput = () => saveLater('commands', 'Commands', commandChanges)
  byId(id).onblur = () => autosave.flush()
}
byId('existing-coding-sessions').onchange = () => saveNow('sessions', 'Existing coding sessions', () => ({
  existingCodingSessionsEnabled: byId('existing-coding-sessions').checked,
}))
byId('open-claude-channel').onclick = () => byId('claude-dialog').showModal()

const loadAutostart = async () => {
  const setting = await invoke('executor_autostart')
  byId('autostart').checked = setting.enabled
  byId('autostart-note').textContent = setting.note
}
byId('autostart').onchange = () => attempt(async () => {
  try {
    await invoke('executor_set_autostart', { enabled: byId('autostart').checked })
    await notify('Settings saved', byId('autostart').checked ? 'Opens when you log in' : 'Does not open when you log in')
  } finally { await loadAutostart() }
})
