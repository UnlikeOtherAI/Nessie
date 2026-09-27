const { invoke, listen } = window.executorNative
const byId = (id) => document.getElementById(id)
let connections = []
let currentExecutorId = null
let description = null
let currentTab = 'teams'
let removing = null
const connectionNames = new Map()
const connectionLabel = (connection) => [connection?.organizationName, connection?.teamName].filter(Boolean).join(' / ')
const teamLabel = (executorId) => connectionLabel(connectionNames.get(executorId)) || `Team ${executorId.slice(0, 8)}`
const STATUS = {
  running: 'Running', starting: 'Starting…', stopping: 'Stopping…', stopped: 'Stopped',
  'running elsewhere': 'Running in another app',
}
const isRunning = (connection) => ['running', 'starting'].includes(connection.daemonStatus)
const reportError = (error) => { byId('error').textContent = String(error?.message ?? error); byId('error').hidden = false }
// Actions report their own failure and never lock the page while they run.
const attempt = (action) => {
  byId('error').hidden = true
  return Promise.resolve().then(action).catch(reportError)
}

/** A system notification; with notifications turned off, the footer says it instead. */
const notify = async (title, body) => {
  byId('saved').textContent = ''
  try { await invoke('executor_notify', { title, body }) } catch { byId('saved').textContent = `${title}: ${body}` }
}

const showTab = async (tab) => {
  currentTab = tab
  for (const button of document.querySelectorAll('[data-tab]')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
    byId(`tab-${button.dataset.tab}`).hidden = button.dataset.tab !== tab
  }
  if (!['folders', 'commands'].includes(tab)) return
  if (!currentExecutorId) { reportError('Add a team first, then choose its folders and commands.'); return }
  if (description?.executorId !== currentExecutorId) await loadDescription()
}

const loadDescription = async () => {
  const id = currentExecutorId
  const next = await invoke('executor_describe', { executorId: id })
  if (id !== currentExecutorId) return
  description = next
  renderPermissions(next, { fields: true })
}

const selectTeam = async (executorId) => {
  if (executorId === currentExecutorId) return
  // Pending edits belong to the team whose fields are still on screen.
  await autosave.flush()
  currentExecutorId = executorId
  description = null
  byId('connection').value = executorId ?? ''
  if (executorId && ['folders', 'commands'].includes(currentTab)) await loadDescription()
}

const renderConnections = () => {
  const list = byId('executors-list')
  const select = byId('connection')
  list.replaceChildren()
  select.replaceChildren()
  select.hidden = !connections.length
  byId('no-teams').hidden = connections.length > 0
  if (!connections.length) {
    const empty = document.createElement('p')
    empty.textContent = 'No teams paired yet. Add a team to get a pairing code.'
    list.append(empty)
  }
  for (const connection of connections) {
    const identity = connectionNames.get(connection.executorId)
    const option = document.createElement('option')
    option.value = connection.executorId
    option.textContent = teamLabel(connection.executorId)
    select.append(option)
    const row = document.createElement('div')
    row.className = 'connection-row'
    const name = document.createElement('div')
    name.className = 'connection-name'
    name.textContent = teamLabel(connection.executorId)
    const details = document.createElement('small')
    const server = identity?.apiBaseUrl ? new URL(identity.apiBaseUrl).host : 'Checking team…'
    details.textContent = `${STATUS[connection.daemonStatus] ?? connection.daemonStatus} · ${server}`
    name.append(details)
    if (connection.detail) {
      const reason = document.createElement('small')
      reason.className = 'connection-detail'
      reason.textContent = connection.detail
      name.append(reason)
    }
    const remove = document.createElement('button')
    remove.textContent = 'Remove'
    remove.onclick = () => openRemove(connection.executorId)
    row.append(name, remove)
    list.append(row)
  }
  if (!connections.some((connection) => connection.executorId === currentExecutorId)) {
    currentExecutorId = connections[0]?.executorId ?? null
    description = null
    if (currentExecutorId && ['folders', 'commands'].includes(currentTab)) attempt(loadDescription)
  }
  select.value = currentExecutorId ?? ''
  const on = connections.some(isRunning)
  byId('running').checked = on
  byId('running').disabled = !connections.length || byId('running').dataset.pending === 'true'
  byId('running-label').textContent = on ? 'On' : 'Off'
}

let renderedView = ''
// The five-second refresh repaints only when something changed, so an open
// team picker is never closed under the person's pointer.
const applyView = (view) => {
  if (view.kind !== 'reachable') throw new Error(view.reason)
  connections = view.executors
  const signature = JSON.stringify([connections, connections.map((connection) => [
    teamLabel(connection.executorId), connectionNames.get(connection.executorId)?.apiBaseUrl,
  ]), currentExecutorId, byId('running').dataset.pending])
  if (signature === renderedView) return
  renderedView = signature
  renderConnections()
}

const refresh = async () => {
  const view = await invoke('executor_view')
  if (view.kind !== 'reachable') throw new Error(view.reason)
  for (const connection of view.executors) {
    if (connectionNames.has(connection.executorId)) continue
    try {
      connectionNames.set(connection.executorId, await invoke('executor_pairing_status', { executorId: connection.executorId }))
    } catch { /* Offline servers keep the local row; the next refresh asks again. */ }
  }
  applyView(view)
}

const openRemove = (executorId) => {
  removing = executorId
  byId('remove-summary').textContent = `Remove ${teamLabel(executorId)} from this computer? `
    + 'Nessie will show this computer as disconnected for that team.'
  byId('remove-dialog').showModal()
}

byId('remove-confirm').onclick = () => attempt(async () => {
  const executorId = removing
  const label = teamLabel(executorId)
  byId('remove-confirm').disabled = true
  try {
    await autosave.flush()
    const result = await invoke('executor_remove', { executorId })
    byId('remove-dialog').close()
    connectionNames.delete(executorId)
    await refresh()
    if (result?.signedOff) await notify('Team removed', `${label}: Nessie now shows this computer as disconnected.`)
    else reportError(`${label} was removed from this computer, but Nessie could not be told. `
      + 'It will show this computer as offline until someone removes it there.')
  } finally { byId('remove-confirm').disabled = false }
})

byId('running').onchange = () => attempt(async () => {
  const toggle = byId('running')
  toggle.dataset.pending = 'true'
  toggle.disabled = true
  try { applyView(await invoke('executor_set_running', { running: toggle.checked })) } finally {
    delete toggle.dataset.pending
    await refresh()
  }
})
for (const button of document.querySelectorAll('.dialog-close')) button.onclick = () => button.closest('dialog').close()
for (const button of document.querySelectorAll('[data-tab]')) button.onclick = () => attempt(() => showTab(button.dataset.tab))
byId('connection').onchange = () => attempt(() => selectTeam(byId('connection').value))
byId('hide').onclick = () => attempt(async () => { await autosave.flush(); await invoke('executor_hide_status') })
byId('open-nessie').onclick = () => attempt(() => invoke('executor_open_nessie', {
  apiBaseUrl: connectionNames.get(currentExecutorId)?.apiBaseUrl ?? 'nessie',
}))
for (const [event, tab] of [['teams', 'teams'], ['settings', 'settings'], ['reach', 'folders'], ['tools', 'commands']]) {
  listen(`tray://section/${event}`, () => attempt(() => showTab(tab)))
}
listen('tray://pair', () => attempt(openPairDialog))
window.addEventListener('DOMContentLoaded', () => {
  attempt(async () => {
    for (const load of [refresh, restorePairing, loadAutostart]) {
      try { await load() } catch (error) { reportError(error) }
    }
  })
  setInterval(() => { refresh().catch(reportError) }, 5000)
})
