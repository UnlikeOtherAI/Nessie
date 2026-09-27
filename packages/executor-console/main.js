const { invoke, listen } = window.executorNative
const byId = (id) => document.getElementById(id)
let connections = []
let currentExecutorId = null
let description = null
let loadFailed = false
let currentTab = 'teams'
let retrySave = null
const TEAM_TABS = ['folders', 'commands']
const connectionNames = new Map()
const lookupFailed = new Set()
const connectionLabel = (connection) => [connection?.organizationName, connection?.teamName].filter(Boolean).join(' / ')
const teamLabel = (executorId) => connectionLabel(connectionNames.get(executorId))
  || (lookupFailed.has(executorId) ? 'Team name unavailable' : 'Checking team…')
const serverHost = (executorId) => {
  const url = connectionNames.get(executorId)?.apiBaseUrl
  return url ? new URL(url).host : null
}

/** A failure shows where the person is looking: in the open dialog, above its buttons, or under the tabs. */
const reportError = (error) => {
  const dialog = document.querySelector('dialog[open]')
  const inDialog = dialog && [...dialog.querySelectorAll('.dialog-error')]
    .find((node) => !node.parentElement.closest('[hidden]'))
  const target = inDialog ?? byId('error')
  target.textContent = String(error?.message ?? error)
  target.hidden = false
}
const clearErrors = () => { for (const node of document.querySelectorAll('#error, .dialog-error')) node.hidden = true }
// Actions report their own failure and never lock the page while they run.
const attempt = (action) => {
  clearErrors()
  return Promise.resolve().then(action).catch(reportError)
}

/** The footer line that always says what happened to the last change. */
const setSaveStatus = (text, retry = null) => {
  byId('save-status').textContent = text
  retrySave = retry
  byId('retry-save').hidden = !retry
}
/** A system notification; with notifications turned off, the footer says it instead. */
const notify = async (title, body) => {
  try { await invoke('executor_notify', { title, body }) } catch { setSaveStatus(`${title}: ${body}`) }
}

/**
 * Folders and Commands appear only once the picked team's settings have
 * loaded, so a field can never show one team's values while the picker names
 * another.
 */
const renderTeamState = () => {
  const scoped = TEAM_TABS.includes(currentTab)
  const loading = scoped && Boolean(currentExecutorId) && description?.executorId !== currentExecutorId
  byId('no-team').hidden = !(scoped && !currentExecutorId)
  byId('team-loading').hidden = !loading
  byId('team-loading-text').textContent = !loading ? ''
    : loadFailed ? `Couldn’t load settings for ${teamLabel(currentExecutorId)}.`
      : `Loading settings for ${teamLabel(currentExecutorId)}…`
  byId('team-reload').hidden = !loadFailed
  for (const tab of TEAM_TABS) byId(`tab-${tab}`).hidden = currentTab !== tab || !currentExecutorId || loading
}

const loadDescription = async () => {
  const id = currentExecutorId
  loadFailed = false
  renderTeamState()
  // Saves still waiting read the fields as they are; they finish before new values replace them.
  await autosave.flush()
  try {
    const next = await invoke('executor_describe', { executorId: id })
    if (id !== currentExecutorId) return
    description = next
    renderPermissions(next, { fields: true })
  } catch (error) {
    if (id !== currentExecutorId) return
    loadFailed = true
    throw new Error(`Couldn’t load settings for ${teamLabel(id)}. ${error?.message ?? error}`)
  } finally { renderTeamState() }
}

const selectTeam = async (executorId) => {
  if (executorId === currentExecutorId) return
  currentExecutorId = executorId
  description = null
  byId('connection').value = executorId ?? ''
  renderTeamState()
  if (executorId && TEAM_TABS.includes(currentTab)) await loadDescription()
}

const tabs = [...document.querySelectorAll('[role=tab]')]
const showTab = async (tab) => {
  currentTab = tab
  for (const button of tabs) {
    const selected = button.dataset.tab === tab
    button.setAttribute('aria-selected', String(selected))
    button.tabIndex = selected ? 0 : -1
  }
  byId('tab-teams').hidden = tab !== 'teams'
  byId('tab-settings').hidden = tab !== 'settings'
  renderTeamState()
  if (TEAM_TABS.includes(tab) && currentExecutorId && description?.executorId !== currentExecutorId) await loadDescription()
}
for (const button of tabs) {
  button.onclick = () => attempt(() => showTab(button.dataset.tab))
  button.onkeydown = (event) => {
    const index = tabs.indexOf(button)
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const target = tabs[(next + tabs.length) % tabs.length]
    target.focus()
    attempt(() => showTab(target.dataset.tab))
  }
}

for (const button of document.querySelectorAll('.dialog-close')) button.onclick = () => button.closest('dialog').close()
for (const button of document.querySelectorAll('[data-action=pair]')) button.onclick = () => attempt(openPairDialog)
byId('connection').onchange = () => attempt(() => selectTeam(byId('connection').value))
byId('team-reload').onclick = () => attempt(loadDescription)
byId('retry-save').onclick = () => { if (retrySave) retrySave() }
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
