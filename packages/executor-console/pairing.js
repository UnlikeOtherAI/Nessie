let pairingView = null
let pairingPolling = false
const pairingOpen = (view) => ['waiting', 'confirmation', 'expired'].includes(view?.status)

const renderPairing = (view) => {
  pairingView = view
  const open = pairingOpen(view)
  byId('pair-form').hidden = open
  byId('pairing-progress').hidden = !open
  byId('pairing-code').textContent = view.status === 'waiting' ? view.code ?? '' : ''
  byId('code-row').hidden = view.status !== 'waiting'
  byId('copy-code').textContent = 'Copy'
  byId('pairing-title').textContent = view.status === 'confirmation' ? 'Confirm this team' : 'Add a team'
  byId('pairing-instruction').textContent = {
    waiting: 'In Nessie, go to Admin › Computers › Pair a computer and paste this code.',
    confirmation: 'Connect only if this is the organisation and team you chose in Nessie.',
    expired: 'This code expired. Cancel, then get a new code.',
  }[view.status] ?? ''
  byId('pairing-destination').textContent = view.status === 'confirmation' ? connectionLabel(view) : ''
  byId('pairing-fingerprint').textContent = view.fingerprint ? `${view.machineName ?? 'This computer'} · ${view.fingerprint}` : ''
  byId('pairing-confirm').hidden = view.status !== 'confirmation'
  // An attempt that needs this computer brings its dialog back, even after it was closed.
  if (open && !byId('pair-dialog').open) byId('pair-dialog').showModal()
  updatePairingTime()
}

const updatePairingTime = () => {
  if (!pairingView?.expiresAt || !pairingOpen(pairingView)) { byId('pairing-time').textContent = ''; return }
  const seconds = Math.max(0, Math.ceil((Date.parse(pairingView.expiresAt) - Date.now()) / 1000))
  byId('pairing-time').textContent = seconds
    ? `Expires in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Code expired. Get a new code.'
  byId('pairing-confirm').disabled = seconds === 0
  byId('copy-code').disabled = seconds === 0
}

const restorePairing = async () => {
  const view = await invoke('executor_pairing_status')
  renderPairing(view)
  return view
}

const openPairDialog = async () => {
  await showTab('teams')
  if (!pairingOpen(pairingView)) renderPairing({ status: 'idle' })
  if (!byId('pair-dialog').open) byId('pair-dialog').showModal()
  if (!pairingOpen(pairingView)) byId('pairing-server').focus()
}

const finishPairing = async (view) => {
  renderPairing(view)
  if (view.status !== 'paired') return
  byId('pair-dialog').close()
  await refresh()
  if (view.executorId) await selectTeam(view.executorId)
  await notify('Team added', `${connectionLabel(view) || 'The team'} can now use this computer.`)
}

// Each pairing button disables itself only while its own request runs.
const pairingStep = (button, action) => () => attempt(async () => {
  button.disabled = true
  try { await action() } finally { button.disabled = false; updatePairingTime() }
})

byId('pair').onclick = () => attempt(openPairDialog)
byId('pair-form').onsubmit = (event) => {
  event.preventDefault()
  const submit = byId('pair-form').querySelector('[type=submit]')
  pairingStep(submit, async () => renderPairing(await invoke('executor_pairing_start', {
    replace: false, apiBaseUrl: byId('pairing-server').value,
  })))()
}
byId('copy-code').onclick = pairingStep(byId('copy-code'), async () => {
  if (pairingView?.status !== 'waiting' || Date.parse(pairingView.expiresAt) <= Date.now()) return
  await invoke('executor_copy_code', { code: pairingView.code })
  byId('copy-code').textContent = 'Copied'
})
byId('pairing-confirm').onclick = pairingStep(byId('pairing-confirm'), async () => {
  const displayed = pairingView
  if (displayed?.status !== 'confirmation' || Date.parse(displayed.expiresAt) <= Date.now()) return
  await finishPairing(await invoke('executor_pairing_confirm', { claimDigest: displayed.claimDigest }))
})
byId('pairing-stop').onclick = pairingStep(byId('pairing-stop'), async () => {
  renderPairing(await invoke('executor_pairing_cancel'))
  byId('pair-dialog').close()
  await refresh()
})
setInterval(updatePairingTime, 1000)
setInterval(async () => {
  if (pairingPolling || !['waiting', 'confirmation'].includes(pairingView?.status)) return
  pairingPolling = true
  try { await finishPairing(await invoke('executor_pairing_status')) } catch (error) { reportError(error) } finally {
    pairingPolling = false
  }
}, 3000)
