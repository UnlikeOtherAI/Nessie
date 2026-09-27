let pairingView = null
let pairingBusy = false
let pairingPolling = false
// Each attempt has a number; an answer for an attempt that was cancelled is ignored.
let pairingAttempt = 0
const pairingOpen = (view) => ['waiting', 'confirmation', 'expired'].includes(view?.status)
const pairingActions = ['pairing-open-nessie', 'pairing-stop', 'pairing-renew', 'pairing-confirm', 'copy-code']
const secondsLeft = () => Math.max(0, Math.ceil((Date.parse(pairingView?.expiresAt ?? '') - Date.now()) / 1000) || 0)
const announcePairing = (text) => { byId('pairing-announce').textContent = text }

const renderPairing = (view) => {
  const stepChanged = view.status !== pairingView?.status
  pairingView = view
  const expired = view.status === 'expired' || (view.status === 'waiting' && secondsLeft() === 0)
  const open = pairingOpen(view)
  byId('pair-form').hidden = open
  byId('pairing-progress').hidden = !open
  byId('pairing-code').textContent = view.status === 'waiting' ? view.code ?? '' : ''
  byId('code-row').hidden = view.status !== 'waiting' || expired
  byId('copy-code').textContent = 'Copy'
  byId('pairing-title').textContent = view.status === 'confirmation' ? 'Confirm this team' : 'Add a team'
  byId('pairing-instruction').textContent = expired ? 'This code has expired.' : {
    waiting: 'In Nessie, select the team you want to connect, then open Admin › Computers › Pair a computer '
      + 'and paste this code.',
    confirmation: 'Only connect if this is the team you chose in Nessie.',
  }[view.status] ?? ''
  const destination = byId('pairing-destination')
  destination.hidden = view.status !== 'confirmation'
  destination.replaceChildren()
  if (view.status === 'confirmation') {
    const team = document.createElement('strong')
    team.textContent = connectionLabel(view)
    destination.append('Connect this computer to ', team, view.apiBaseUrl ? ` on ${new URL(view.apiBaseUrl).host}?` : '?')
  }
  byId('pairing-fingerprint-block').hidden = !view.fingerprint || expired
  byId('pairing-fingerprint').textContent = view.fingerprint ?? ''
  byId('pairing-confirm').hidden = view.status !== 'confirmation' || expired
  byId('pairing-renew').hidden = !expired
  byId('pairing-open-nessie').hidden = view.status !== 'waiting' || expired
  updatePairingTime()
  if (open && stepChanged && byId('pair-dialog').open) {
    byId('pairing-title').focus()
    announcePairing(byId('pairing-instruction').textContent)
  }
}

// The countdown is quiet for screen readers; only step changes are announced.
const updatePairingTime = () => {
  const counting = pairingView?.status === 'waiting' && secondsLeft() > 0
  const seconds = secondsLeft()
  byId('pairing-time').textContent = counting ? `Expires in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : ''
  // A code that runs out while shown turns into the expired step once.
  if (pairingView?.status === 'waiting' && seconds === 0 && byId('pairing-renew').hidden) renderPairing(pairingView)
  if (!pairingBusy) for (const id of pairingActions) byId(id).disabled = false
}

/** An attempt left open when the app last closed reopens its dialog. */
const restorePairing = async () => {
  const view = await invoke('executor_pairing_status')
  renderPairing(view)
  if (pairingOpen(view)) byId('pair-dialog').showModal()
  return view
}

const openPairDialog = async () => {
  await showTab('teams')
  clearErrors()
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
  await notify('Team added', `This computer is paired with ${connectionLabel(view) || 'the team'}.`)
}

/**
 * One pairing request at a time. The pressed button says what is happening,
 * every other action waits, and neither the countdown nor polling can re-enable
 * them meanwhile.
 */
const pairingStep = (button, pendingLabel, action) => attempt(async () => {
  const label = button.textContent
  const attemptId = pairingAttempt
  pairingBusy = true
  for (const id of pairingActions) byId(id).disabled = true
  button.disabled = true
  button.textContent = pendingLabel
  try {
    const view = await action()
    if (view && attemptId === pairingAttempt) await finishPairing(view)
  } finally {
    pairingBusy = false
    button.disabled = false
    button.textContent = label
    updatePairingTime()
  }
})

const startPairing = (button, apiBaseUrl) => pairingStep(button, 'Getting code…', () => (
  invoke('executor_pairing_start', { replace: false, apiBaseUrl })
))

const cancelPairing = (button) => pairingStep(button, 'Cancelling…', async () => {
  pairingAttempt += 1
  renderPairing(await invoke('executor_pairing_cancel'))
  byId('pair-dialog').close()
  await refresh()
})

byId('pair-form').onsubmit = (event) => {
  event.preventDefault()
  startPairing(byId('pair-form').querySelector('[type=submit]'), byId('pairing-server').value)
}
byId('copy-code').onclick = () => attempt(async () => {
  if (pairingView?.status !== 'waiting' || secondsLeft() === 0) return
  await invoke('executor_copy_code', { code: pairingView.code })
  byId('copy-code').textContent = 'Copied'
  announcePairing('Pairing code copied.')
})
byId('pairing-open-nessie').onclick = () => attempt(() => invoke('executor_open_nessie', {
  apiBaseUrl: pairingView?.apiBaseUrl ?? byId('pairing-server').value,
}))
byId('pairing-confirm').onclick = () => {
  const displayed = pairingView
  if (displayed?.status !== 'confirmation' || secondsLeft() === 0) return
  pairingStep(byId('pairing-confirm'), 'Connecting…', () => invoke('executor_pairing_confirm', { claimDigest: displayed.claimDigest }))
}
byId('pairing-stop').onclick = () => cancelPairing(byId('pairing-stop'))
byId('pairing-renew').onclick = () => {
  const server = pairingView?.apiBaseUrl ?? byId('pairing-server').value
  pairingStep(byId('pairing-renew'), 'Getting code…', async () => {
    await invoke('executor_pairing_cancel')
    return invoke('executor_pairing_start', { replace: false, apiBaseUrl: server })
  })
}
// Escape during an attempt cancels it, rather than hiding a code that stays valid.
byId('pair-dialog').addEventListener('cancel', (event) => {
  if (pairingBusy) { event.preventDefault(); return }
  if (!pairingOpen(pairingView)) return
  event.preventDefault()
  cancelPairing(byId('pairing-stop'))
})
setInterval(updatePairingTime, 1000)
setInterval(async () => {
  if (pairingBusy || pairingPolling || !byId('pair-dialog').open
    || !['waiting', 'confirmation'].includes(pairingView?.status)) return
  pairingPolling = true
  const attemptId = pairingAttempt
  try {
    const view = await invoke('executor_pairing_status')
    if (attemptId === pairingAttempt && !pairingBusy) await finishPairing(view)
  } catch (error) { reportError(error) } finally { pairingPolling = false }
}, 3000)
