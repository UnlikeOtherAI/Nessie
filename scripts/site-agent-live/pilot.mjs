import { liveResponseReceipt } from './requests.mjs'

export const PILOT_RELOAD_INTERVAL_MS = 60_000
const MAX_CONSECUTIVE_FAILURES = 3
const fail = (code) => { throw Object.assign(new Error(code), { code }) }
const pause = (ms) => new Promise((done) => setTimeout(done, ms))

/** Await this reload's GET, even when the persisted team control renders first. */
export const reloadPilot = async (page, verifyTeam) => {
  const pendingResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/site-agent/pilot', { timeout: 45_000 }).catch(() => null)
  try { await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 }) }
  catch { return { failureCode: 'PILOT_RELOAD_FAILED' } }
  try { await verifyTeam() }
  catch (error) {
    // A rendered different team is a hard boundary, not a rollout interruption.
    if (error?.code) throw error
    return { failureCode: 'PILOT_TEAM_CONTROL_UNAVAILABLE' }
  }
  const response = await pendingResponse
  try { return response ? await liveResponseReceipt(response) : null }
  catch { return { failureCode: 'PILOT_RESPONSE_UNAVAILABLE' } }
}

/** Fresh, exact admission only. Reloads also consume the server's browser-instance budget. */
export const waitForPilotAdmission = async ({ page, verifyTeam, installationPublicId, onAttempt,
  now = Date.now, sleep = pause, timeoutMs = 45 * 60_000 }) => {
  const deadline = now() + timeoutMs
  let consecutiveFailures = 0
  while (true) {
    const received = await reloadPilot(page, verifyTeam)
    const pilot = received?.pilot, receipt = received?.receipt
    const failureCode = received?.failureCode
      ?? (!receipt ? 'PILOT_RESPONSE_UNAVAILABLE'
        : receipt.status >= 500 ? 'PILOT_SERVICE_UNAVAILABLE'
          : receipt.status === 200 && receipt.bodyUnavailable ? 'PILOT_RESPONSE_UNAVAILABLE' : null)
    const attempt = { httpStatus: receipt?.status ?? null, enabled: pilot?.enabled === true,
      canTeach: pilot?.canTeach === true, installationMatches: pilot?.installationPublicId === installationPublicId,
      ...(receipt?.code ? { code: receipt.code } : {}), ...(failureCode ? { failureCode } : {}) }
    await onAttempt(attempt)
    if (failureCode) {
      if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) fail('PILOT_RELOAD_FAILURE_LIMIT')
    } else {
      consecutiveFailures = 0
      if (receipt.status !== 200) fail('PILOT_ADMISSION_REFUSED')
      if (attempt.enabled && attempt.canTeach && attempt.installationMatches) return
    }
    // At least 60 seconds between new documents: at most 11 starts in a closed
    // ten-minute window, below the existing 16-instance session limit.
    const remaining = deadline - now()
    if (remaining <= 0) fail('PILOT_ADMISSION_TIMEOUT')
    await sleep(Math.min(PILOT_RELOAD_INTERVAL_MS, remaining))
    if (now() >= deadline) fail('PILOT_ADMISSION_TIMEOUT')
  }
}
