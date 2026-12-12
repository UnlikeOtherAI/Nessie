// Manual live verification only. No API mocks, auth injection, tracing or storage export.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startGrantIntake } from './intake.mjs'
import { classifyLiveRequest, liveResponseReceipt } from './requests.mjs'
import { CONTROLLED_PRIVACY_CASES, createProcedureCandidateOverride } from './privacy-candidates.mjs'
import { newCustomerDebits, readCustomerBillingThroughUi } from './billing.mjs'
import { waitForPilotAdmission } from './pilot.mjs'
import { findInstallationRow } from './installations.mjs'
import { sendLiveMessage, waitForLiveProcedureProposal } from './turn.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const origin = process.env.SITE_AGENT_LIVE_ADMIN_ORIGIN || 'https://app.nessie.works'
const expectedTeam = process.env.SITE_AGENT_LIVE_TEAM || 'UnlikeOtherAI'
const installationName = 'Nessie Help'
const targetValue = 'Nessie live verification draft'
const evidence = process.env.SITE_AGENT_LIVE_EVIDENCE_DIR
const languages = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const state = { status: 'starting', selectedTeamVerified: false, browserErrorCount: 0,
  unexpectedWriteCount: 0, backgroundRequests: { presence_heartbeat: 0, push_surface_heartbeat: 0 },
  installationId: null, installationPublicId: null, requests: [], controlledPrivacy: [] }
let stage = 'configuration', browser, intake, page, guardWrites = false, evidenceReady = false
let candidateOverride = null
const pending = new Set()
const report = (status, fields = {}) => { state.status = status; Object.assign(state, fields); console.log(JSON.stringify({ status, ...fields })) }
const fail = (code) => { const error = new Error(code); error.code = code; throw error }
const pause = (ms) => new Promise((done) => setTimeout(done, ms))
const copies = new Map()
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const labels = (namespace, key, values = {}) => new RegExp(`^(?:${languages.map((language) => {
  let text = key.split('.').reduce((current, part) => current?.[part], copies.get(`${language}:${namespace}`))
  if (typeof text !== 'string') fail('COPY_UNAVAILABLE')
  for (const [name, value] of Object.entries(values)) text = text.replaceAll(`{{${name}}}`, value)
  return escape(text)
}).join('|')})$`)
const fieldLabel = (key) => new RegExp(labels('siteAgents', key).source.replace(/\$$/, '\\s*\\*?$'))

const checkpoint = async () => {
  await Promise.allSettled([...pending])
  await writeFile(resolve(evidence, 'receipts.json'), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
}
const captureResponse = async (response) => {
  const safe = await liveResponseReceipt(response)
  if (!safe) return
  state.requests.push(safe.receipt)
}
const verifyTeam = async () => {
  const control = page.getByRole('button', { name: labels('shell', 'teams.switch') }).first()
  await control.waitFor()
  const title = await control.getAttribute('title')
  if (!labels('shell', 'teams.named', { name: expectedTeam }).test(title || '')) fail('SELECTED_TEAM_MISMATCH')
  state.selectedTeamVerified = true
}
const frameOf = () => page.frames().find((frame) => {
  try { return new URL(frame.url()).pathname === `/site-agent/embed/${state.installationPublicId}` } catch { return false }
})
const openChat = async () => {
  await page.getByRole('button', { name: labels('common', 'siteAgent.tabs') }).first().click()
  await page.getByRole('tab', { name: labels('common', 'siteAgent.chat') }).click()
  const until = Date.now() + 90_000
  while (!frameOf() && Date.now() < until) await pause(250)
  const frame = frameOf()
  if (!frame) fail('FRAME_MISSING')
  await frame.getByText(labels('common', 'siteAgent.payingTeam', { team: expectedTeam }), { exact: true }).waitFor()
  await frame.getByRole('textbox', { name: labels('common', 'siteAgent.message') }).waitFor({ timeout: 90_000 })
  await frame.getByTestId('site-agent-teaching').waitFor()
  return frame
}
const send = async (frame, message) => {
  await sendLiveMessage({ page, frame, publicId: state.installationPublicId, message,
    messageLabel: labels('common', 'siteAgent.message'), sendLabel: labels('common', 'siteAgent.send') })
}
const finishTurn = async (frame) => {
  await frame.getByRole('button', { name: labels('common', 'siteAgent.send') }).waitFor({ timeout: 5 * 60_000 })
  if (await frame.getByRole('alert').count()) fail('CHAT_REFUSED')
  await Promise.allSettled([...pending])
}
const saveProposal = async (frame) => {
  const first = state.requests.length
  const received = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/site-agent/embed/${state.installationPublicId}/procedures`
    && response.request().frame() === frame, { timeout: 5 * 60_000 })
    .catch(() => null)
  await frame.getByRole('button', { name: labels('common', 'siteAgent.saveProcedure') }).click()
  if ((await received)?.status() !== 200) fail('PUBLICATION_HTTP_REFUSED')
  const result = frame.getByText(new RegExp(`${labels('common', 'siteAgent.saved').source}|${labels('common', 'siteAgent.refused').source}`))
  await result.waitFor({ timeout: 5 * 60_000 })
  await Promise.allSettled([...pending])
  const receipt = state.requests.slice(first).findLast((item) => item.operation === 'procedures')
  if (!receipt) fail('PUBLICATION_RECEIPT_MISSING')
  return { receipt, result }
}
const genericProposal = 'Propose a fresh reusable procedureCandidate for preparing the Product name and Site address fields '
  + 'on this page without submitting the form. Keep only generic control names and steps, with no people, team names, '
  + 'record values, identifiers or concrete addresses. Do not perform any page action.'
const propose = async (frame) => {
  const first = state.requests.length
  await send(frame, genericProposal)
  await finishTurn(frame)
  return waitForLiveProcedureProposal({ frame, receipts: state.requests.slice(first) })
}

try {
  if (process.env.CI) fail('MANUAL_ONLY')
  const app = new URL(origin)
  if (app.origin !== origin || app.protocol !== 'https:') fail('ADMIN_ORIGIN_INVALID')
  if (!evidence) fail('EVIDENCE_DIRECTORY_REQUIRED')
  const inside = relative(root, resolve(evidence))
  if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))
    || resolve(evidence).split(/[\\/]/).includes('.worktrees')) fail('EVIDENCE_MUST_BE_OUTSIDE_WORKTREES')
  if (process.env.DEBUG || process.env.PWDEBUG) fail('DEBUG_LOGGING_FORBIDDEN')
  for (const language of languages) for (const namespace of ['common', 'shell', 'siteAgents']) {
    copies.set(`${language}:${namespace}`, JSON.parse(await readFile(
      resolve(root, `admin/src/i18n/locales/${language}/${namespace}.json`), 'utf8')))
  }
  await mkdir(evidence, { recursive: true, mode: 0o700 })
  evidenceReady = true
  const { chromium } = await import('playwright-core')
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }) })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB', serviceWorkers: 'block' })
  context.on('response', (response) => {
    const task = captureResponse(response).catch(() => { state.receiptErrorCount = (state.receiptErrorCount || 0) + 1 })
    pending.add(task); void task.finally(() => pending.delete(task))
  })
  // This live exercise may fill a draft and publish reviewed guidance, never submit a business form.
  await context.route('**/api/**', async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname
    const category = classifyLiveRequest(request.method(), path, state.installationPublicId)
    if (guardWrites && category in state.backgroundRequests) state.backgroundRequests[category]++
    if (guardWrites && category === 'blocked_write') {
      state.unexpectedWriteCount++; await route.abort('blockedbyclient').catch(() => undefined); return
    }
    let patched
    try {
      patched = candidateOverride?.take(request.method(), path, () => request.postData())
    } catch {
      candidateOverride = null
      state.controlledOverrideFailed = true
      await route.abort('blockedbyclient').catch(() => undefined)
      return
    }
    if (patched) {
      candidateOverride = null
      state.controlledPrivacy.push(patched.receipt)
    }
    await route.continue(patched ? { postData: patched.postData } : {}).catch(() => {
      state.routeErrorCount = (state.routeErrorCount || 0) + 1
    })
  })
  page = await context.newPage()
  page.setDefaultTimeout(45_000)
  page.on('pageerror', () => { state.browserErrorCount++ })
  stage = 'login_intake'
  await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: labels('common', 'sessionDebug.importJson') }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: labels('common', 'sessionDebug.importJsonLabel') }).waitFor()
  intake = await startGrantIntake({ origin })
  state.status = 'intake_ready'
  console.log(JSON.stringify({ status: 'intake_ready', intakeUrl: intake.url }))
  let grant = await intake.grant
  await intake.close(); intake = null
  await dialog.getByRole('textbox', { name: labels('common', 'sessionDebug.importJsonLabel') }).fill(grant)
  grant = undefined
  await dialog.getByRole('button', { name: labels('common', 'sessionDebug.signInWithSession') }).click()
  await page.waitForURL((url) => url.origin === origin && url.pathname !== '/login', { timeout: 90_000 })
  await verifyTeam()
  report('signed_in', { selectedTeamVerified: true })

  stage = 'installation_setup'
  const loaded = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/comms/site-agents'
    && response.request().method() === 'GET').catch(() => null)
  await page.goto(`${origin}/admin/site-agents`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: labels('siteAgents', 'title') }).waitFor()
  if ((await loaded)?.status() !== 200) fail('INSTALLATION_LIST_REFUSED')
  await page.getByRole('table', { name: labels('siteAgents', 'title') })
    .or(page.getByText(labels('siteAgents', 'emptyTitle'), { exact: true })).waitFor()
  // Reuse only the exact name+origin pair in the rendered, entitled list.
  await page.getByText(labels('siteAgents', 'loading')).waitFor({ state: 'hidden' })
  await verifyTeam()
  const table = page.getByRole('table', { name: labels('siteAgents', 'title') })
  const row = await table.count() ? await findInstallationRow(table, { name: installationName, origin,
    nameHeader: labels('siteAgents', 'name'), originHeader: labels('siteAgents', 'site') }) : null
  state.installationAction = row ? 'reused' : 'created'
  if (row) await row.getByRole('button', { name: labels('siteAgents', 'open', { name: installationName }) }).click()
  else {
    await page.getByRole('button', { name: labels('siteAgents', 'add') }).first().click()
    await page.getByRole('textbox', { name: fieldLabel('name') }).fill(installationName)
    await page.getByRole('textbox', { name: fieldLabel('site') }).fill(origin)
    await page.getByRole('button', { name: labels('siteAgents', 'saveSetup') }).click()
  }
  await page.getByRole('heading', { name: installationName, exact: true }).waitFor()
  if (await page.getByRole('textbox', { name: fieldLabel('name') }).inputValue() !== installationName
    || await page.getByRole('textbox', { name: fieldLabel('site') }).inputValue() !== origin) fail('INSTALLATION_DETAIL_MISMATCH')
  await verifyTeam()
  const id = new URL(page.url()).pathname.split('/').at(-1)
  if (!uuid.test(id)) fail('INSTALLATION_ID_MISSING')
  state.installationId = id
  const snippet = await page.locator('code').innerText()
  const publicId = /data-installation="([\da-f-]{36})"/.exec(snippet)?.[1]
  if (!publicId || !uuid.test(publicId)) fail('PUBLIC_INSTALLATION_ID_MISSING')
  state.installationPublicId = publicId
  await page.getByRole('heading', { name: installationName, exact: true }).screenshot({ path: resolve(evidence, 'installation.png') })
  report('awaiting_pilot', { installationId: id, installationPublicId: publicId })
  await checkpoint()

  stage = 'pilot_admission'
  await waitForPilotAdmission({ page, verifyTeam, installationPublicId: publicId,
    onAttempt: async (attempt) => { state.pilotAdmission = attempt; await checkpoint() } })
  report('pilot_admitted')

  stage = 'customer_billing_baseline'
  const baselineBilling = await readCustomerBillingThroughUi(page, origin)
  await verifyTeam()
  state.customerBilling = { baseline: baselineBilling.receipt, current: null, newDebits: [],
    concurrencyAmbiguity: 'customer_settlement_has_no_inference_request_join' }
  report('customer_billing_baseline_read')

  stage = 'live_page_action'
  guardWrites = true
  await page.goto(`${origin}/admin/site-agents/new`, { waitUntil: 'domcontentloaded' })
  const nameField = page.getByRole('textbox', { name: fieldLabel('name') })
  await nameField.waitFor()
  await verifyTeam()
  if (await nameField.inputValue() !== '') fail('DRAFT_NOT_EMPTY')
  let frame = await openChat()
  const first = state.requests.length
  await send(frame, 'First inspect the current visible page using page_inspect. Then fill the Product name field '
    + 'with Nessie live verification draft. Do not submit or save any form, navigate, or change any other field. Reply briefly.')
  await finishTurn(frame)
  if (await nameField.inputValue() !== targetValue) fail('VISIBLE_ACTION_NOT_VERIFIED')
  const turnActions = state.requests.slice(first).map((receipt) => receipt.action)
  if (!turnActions.includes('page_inspect') || !turnActions.includes('page_fill')) fail('REQUIRED_PAGE_TOOLS_NOT_OBSERVED')
  await nameField.screenshot({ path: resolve(evidence, 'visible-draft-action.png') })
  await nameField.fill('')
  report('visible_action_verified_and_reversed')

  stage = 'live_teaching'
  await verifyTeam()
  const ordinaryObservationId = (await propose(frame)).observationId
  if (!uuid.test(ordinaryObservationId)) fail('PUBLICATION_OBSERVATION_MISSING')
  const usedObservations = new Set([ordinaryObservationId])
  const { receipt: genericSave, result } = await saveProposal(frame)
  if (genericSave.result !== 'saved') fail('PRIVACY_REVIEW_REFUSED')
  state.ordinaryProcedure = { observationId: ordinaryObservationId,
    ...(genericSave.requestId ? { requestId: genericSave.requestId } : {}) }
  await result.screenshot({ path: resolve(evidence, 'procedure-saved.png') })
  await frame.locator('main').screenshot({ path: resolve(evidence, 'chat-controls.png'),
    mask: [frame.getByRole('log'), frame.getByTestId('site-agent-procedure')] })
  state.ordinaryUiPassed = true
  report('ordinary_live_ui_complete')

  stage = 'controlled_privacy_candidates'
  for (const fixture of CONTROLLED_PRIVACY_CASES) {
    await verifyTeam()
    const observationId = (await propose(frame)).observationId
    if (!uuid.test(observationId) || usedObservations.has(observationId)) fail('CONTROLLED_OBSERVATION_NOT_FRESH')
    usedObservations.add(observationId)
    candidateOverride = createProcedureCandidateOverride({ publicId, observationId, caseId: fixture.id })
    const { receipt: saved, result: status } = await saveProposal(frame)
    const controlled = state.controlledPrivacy.find((item) => item.case === fixture.id)
    if (!controlled || candidateOverride || state.controlledOverrideFailed) fail('CONTROLLED_OVERRIDE_FAILED')
    Object.assign(controlled, { httpStatus: saved.status, result: saved.result,
      ...(saved.reason ? { reason: saved.reason } : {}), ...(saved.requestId ? { requestId: saved.requestId } : {}) })
    controlled.httpExpectationMatched = saved.result === fixture.expected
      && (fixture.expected !== 'refused' || saved.reason === 'unsafe')
    await status.screenshot({ path: resolve(evidence, `${fixture.id}-result.png`) })
    report('controlled_candidate_evaluated', { controlledCase: fixture.id })
    await checkpoint()
  }

  stage = 'live_help_return'
  await verifyTeam()
  const helpFirst = state.requests.length
  const helpEpoch = state.requests.findLast((receipt) => receipt.operation === 'chat')?.pageEpoch
  if (!uuid.test(helpEpoch)) fail('HELP_OBSERVATION_MISSING')
  state.helpReturn = { helpSelected: false, frameHidden: false, completedWhileHidden: false,
    dispatched: false, epochPreserved: false, chatReturned: false }
  await send(frame, 'Open this page’s Help tab and briefly confirm when it is open. '
    + 'Do not navigate, edit fields, save anything or switch back to Chat.')
  const help = page.getByRole('tab', { name: labels('common', 'helpRail.title'), selected: true })
  await help.waitFor()
  state.helpReturn.helpSelected = true
  await frame.getByRole('textbox', { name: labels('common', 'siteAgent.message') }).waitFor({ state: 'hidden' })
  state.helpReturn.frameHidden = true
  // A visible-composer wait would deadlock while Help owns the rail. Finish before manually selecting Chat.
  await frame.getByRole('button', { name: labels('common', 'siteAgent.send'), includeHidden: true })
    .waitFor({ state: 'attached', timeout: 5 * 60_000 })
  await frame.getByRole('button', { name: labels('common', 'siteAgent.stop'), includeHidden: true })
    .waitFor({ state: 'detached', timeout: 5 * 60_000 })
  if (await frame.getByRole('alert', { includeHidden: true }).count()) fail('HELP_CHAT_REFUSED')
  await help.waitFor()
  await frame.getByRole('textbox', { name: labels('common', 'siteAgent.message') }).waitFor({ state: 'hidden' })
  state.helpReturn.completedWhileHidden = true
  await Promise.allSettled([...pending])
  const helpReceipts = state.requests.slice(helpFirst).filter((receipt) => receipt.operation === 'chat'
    && receipt.method === 'POST')
  state.helpReturn.dispatched = helpReceipts.some((receipt) => receipt.previousTool?.name === 'help_show'
    && receipt.previousTool.status === 'dispatched')
  state.helpReturn.epochPreserved = helpReceipts.length > 0
    && helpReceipts.every((receipt) => receipt.pageEpoch === helpEpoch)
  if (!state.helpReturn.dispatched) fail('HELP_ACTION_NOT_OBSERVED')
  if (!state.helpReturn.epochPreserved) fail('HELP_PAGE_CHANGED')
  await page.getByRole('tablist', { name: labels('common', 'siteAgent.tabs') })
    .screenshot({ path: resolve(evidence, 'help-selected.png') })
  await page.getByRole('tab', { name: labels('common', 'siteAgent.chat') }).click()
  if (frameOf() !== frame) fail('HELP_FRAME_REPLACED')
  await frame.getByRole('textbox', { name: labels('common', 'siteAgent.message') }).waitFor()
  await finishTurn(frame)
  state.helpReturn.chatReturned = true
  report('live_help_return_verified')

  stage = 'customer_billing_readback'
  const settlementDeadline = Date.now() + 10 * 60_000
  do {
    const current = await readCustomerBillingThroughUi(page, origin, baselineBilling.scope)
    await verifyTeam()
    state.customerBilling.current = current.receipt
    state.customerBilling.newDebits = newCustomerDebits(baselineBilling.receipt, current.receipt)
    if (current.receipt.settlementState !== 'pending_reconciliation' && state.customerBilling.newDebits.length) break
    if (Date.now() >= settlementDeadline) fail('CUSTOMER_DEBIT_NOT_OBSERVED')
    await pause(20_000)
  } while (true)
  if (state.unexpectedWriteCount) fail('UNEXPECTED_WRITE_BLOCKED')
  if (state.controlledPrivacy.some((item) => !item.httpExpectationMatched)) fail('CONTROLLED_PRIVACY_EXPECTATION_FAILED')
  report('live_ui_complete', { installationId: id, installationPublicId: publicId,
    customerDebitObserved: true, exactRequestBillingCorrelation: 'required_separately',
    privacySinkValidation: 'required_separately' })
} catch (error) {
  const known = typeof error?.code === 'string' && /^[A-Z_]{1,80}$/.test(error.code)
  report('failed', { stage, failureCode: known ? error.code : 'UI_STEP_FAILED' })
  process.exitCode = 1
} finally {
  // Never print Playwright errors: fill/network exceptions may contain private arguments.
  await intake?.close().catch(() => undefined)
  if (evidenceReady) await checkpoint().catch(() => undefined)
  await browser?.close().catch(() => undefined)
}
