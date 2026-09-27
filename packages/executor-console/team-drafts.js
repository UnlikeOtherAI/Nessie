/**
 * What a person has asked a team's settings to become, as one complete
 * configuration — never a list of separate edits. Every edit changes the
 * team's draft; a save sends the whole draft, and Try again sends the draft as
 * it is now, so no save or retry can carry stale values, drop an earlier edit
 * or undo a newer one. A team has at most one draft and one problem.
 */
const drafts = new Map()
const changesGroup = (executorId) => `${executorId}:changes`
const incompleteGroup = (executorId) => `${executorId}:incomplete`
const connectionRunning = (executorId) => ['running', 'starting'].includes(
  connections.find((connection) => connection.executorId === executorId)?.daemonStatus,
)

/** The folders the page shows: the draft's while one is waiting, otherwise what is saved. */
const shownFolders = (value) => drafts.get(value.executorId)?.workspaceFolders ?? value.reach.folders

/**
 * Changes the current team's draft. `mutate` answers false when the edit
 * changes nothing, and then nothing is saved.
 */
const editTeam = (section, mutate, immediately) => {
  const executorId = currentExecutorId
  if (!executorId || description?.executorId !== executorId) return
  const draft = drafts.get(executorId) ?? {
    revision: 0, savedRevision: 0, sections: new Set(),
    workspaceFolders: description.reach.folders.map((folder) => ({ name: folder.name, path: folder.path })),
    commandPolicy: { ...description.commandPolicy },
    existingCodingSessionsEnabled: description.existingCodingSessionsEnabled !== false,
  }
  if (mutate(draft) === false) return
  drafts.set(executorId, draft)
  draft.revision += 1
  draft.sections.add(section)
  setSaveProblem(changesGroup(executorId), null)
  setSaveNote('Saving…')
  const run = saveTeam(executorId)
  if (immediately) autosave.now(changesGroup(executorId), run)
  else autosave.schedule(changesGroup(executorId), run)
}

const sameRules = (left, right) => {
  const normal = (rules) => JSON.stringify(rules.map((rule) => rule.replace(/\s+/g, ' ').trim()).sort())
  return normal(left) === normal(right)
}
/** Whether what the team now reports is what was sent. */
const matches = (sent, saved) => (saved.existingCodingSessionsEnabled !== false) === sent.existingCodingSessionsEnabled
  && saved.commandPolicy.mode === sent.commandPolicy.mode
  && sameRules(saved.commandPolicy.allowlist, sent.commandPolicy.allowlist)
  && sameRules(saved.commandPolicy.denylist, sent.commandPolicy.denylist)
  && sameRules(saved.reach.folders.map((folder) => folder.name), sent.workspaceFolders.map((folder) => folder.name))

const retryDraft = (executorId) => () => {
  if (!drafts.has(executorId)) return
  setSaveProblem(changesGroup(executorId), null)
  setSaveNote('Saving…')
  attempt(() => autosave.now(changesGroup(executorId), saveTeam(executorId)))
}

/** Sends the team's draft as it is when the save runs. A later edit gets its own save. */
const saveTeam = (executorId) => async () => {
  const draft = drafts.get(executorId)
  if (!draft || draft.revision === draft.savedRevision) return
  const revision = draft.revision
  const sent = {
    workspaceFolders: draft.workspaceFolders.map((folder) => ({ ...folder })),
    commandPolicy: { ...draft.commandPolicy },
    existingCodingSessionsEnabled: draft.existingCodingSessionsEnabled,
  }
  const sections = [...draft.sections].join(' and ')
  const label = teamLabel(executorId)
  const wasRunning = connectionRunning(executorId)
  setSaveNote(`Saving and reconnecting ${label}…`)
  try {
    const base = description?.executorId === executorId ? description : await invoke('executor_describe', { executorId })
    const next = await invoke('executor_configure', {
      executorId, configurationInput: { operationKeys: base.policy.operations, ...sent },
    })
    draft.savedRevision = revision
    if (drafts.get(executorId) === draft && draft.revision === revision) drafts.delete(executorId)
    if (executorId === currentExecutorId) {
      description = next
      renderPermissions(next, { fields: false })
      if (!drafts.has(executorId)) byId('existing-coding-sessions').checked = next.existingCodingSessionsEnabled !== false
    }
    if (drafts.has(executorId)) return
    setSaveProblem(changesGroup(executorId), null)
    savedSinceIdle = `${sections} for ${label}`
  } catch (error) {
    await reportSaveFailure({ executorId, draft, revision, sent, sections, wasRunning, reason: error?.message ?? String(error) })
  }
}

/**
 * A save can fail before anything was written or after it — while reading
 * the result back or reconnecting. The team's settings and connection are
 * read again so the footer says which. Only the outcome for the draft as it
 * still stands is reported; a newer edit has its own save.
 */
const reportSaveFailure = async ({ executorId, draft, revision, sent, sections, wasRunning, reason }) => {
  const label = teamLabel(executorId)
  const group = changesGroup(executorId)
  const latest = () => drafts.get(executorId) === draft && draft.revision === revision
  if (!latest()) return
  let saved
  try { saved = await invoke('executor_describe', { executorId }) } catch {
    if (latest()) setSaveProblem(group, { retry: retryDraft(executorId), message: `Couldn’t confirm which settings are active for ${label}. ${reason}` })
    return
  }
  if (!latest()) return
  if (executorId === currentExecutorId) { description = saved; renderPermissions(saved, { fields: false }) }
  if (!matches(sent, saved)) {
    setSaveProblem(group, { retry: retryDraft(executorId), message: `${sections} for ${label} weren’t saved: ${reason} Your previous settings still apply.` })
    return
  }
  // Written. Whether the team is connected as it was decides what is left to do.
  drafts.delete(executorId)
  if (executorId === currentExecutorId) byId('existing-coding-sessions').checked = saved.existingCodingSessionsEnabled !== false
  let view = null
  try { view = await invoke('executor_view') } catch { /* reported below as unchecked */ }
  if (view) applyView(view)
  if (view && (!wasRunning || connectionRunning(executorId))) {
    setSaveProblem(group, null)
    savedSinceIdle = `${sections} for ${label}`
    return
  }
  setSaveProblem(group, { retry: reconnect(executorId), message: view
    ? `Settings saved, but ${label} isn’t connected: ${reason}`
    : `Settings saved for ${label}, but its connection couldn’t be checked. ${reason}` })
}

/**
 * Turns team connections on again and waits, up to ten seconds, for this
 * team to connect. It shares the switch's place in the queue, so a later Off
 * still wins.
 */
const reconnect = (executorId) => () => attempt(() => autosave.now('switch', async () => {
  const label = teamLabel(executorId)
  const group = changesGroup(executorId)
  setSaveNote(`Reconnecting ${label}…`)
  applyView(await invoke('executor_set_running', { running: true }))
  for (let waited = 0; !connectionRunning(executorId) && waited < 10_000; waited += 500) {
    await new Promise((resume) => setTimeout(resume, 500))
    applyView(await invoke('executor_view'))
  }
  if (connectionRunning(executorId)) {
    setSaveProblem(group, null)
    setSaveNote(`${label} is connected again.`)
  } else {
    setSaveNote('')
    setSaveProblem(group, { retry: reconnect(executorId), message: `${label} still isn’t connected. Try again, or check the team on Teams.` })
  }
}))
