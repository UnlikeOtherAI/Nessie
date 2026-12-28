import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { ADMIN_URL, REPO_ROOT, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.SESSION_WEBMCP_EVIDENCE_DIR ?? '')
const relation = relative(REPO_ROOT, evidence)
assert.ok(process.env.SESSION_WEBMCP_EVIDENCE_DIR && relation && (relation.startsWith('..') || isAbsolute(relation)),
  'Set SESSION_WEBMCP_EVIDENCE_DIR outside the worktree')
const native = process.env.SITE_AGENT_NATIVE_WEBMCP === '1'
const source = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
await mkdir(evidence, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
let browser
const receipts = []
const invoke = (page, name, args = {}) => page.evaluate(async ({ name, args }) => {
  const bridge = window.sessionWebMcpFixture
  // Inspect and dispatch in one evaluation so a separate browser roundtrip cannot race the page lease.
  const snapshot = await bridge.inspect()
  if (snapshot.status !== 'observed') throw new Error(`Inspection failed: ${JSON.stringify(snapshot)}`)
  const capability = snapshot.value.capabilities.find((entry) => entry.name === `coding_session_${name}`)
  if (!capability) return { status: 'not_registered' }
  const result = await bridge.execute('page_tool_execute', { ref: capability.ref,
    capabilityFingerprint: snapshot.value.capabilityFingerprint, arguments: args })
  if (result.status !== 'dispatched') return result
  return result.value
}, { name, args })
const sent = (page) => page.evaluate(() => window.devFixture.delivered)
const open = async (page, query) => {
  await page.goto(`${ADMIN_URL}/e2e/session-webmcp/index.html?page=watch&${query}${native ? '&native=1' : ''}`)
  await page.getByText('The focused checks pass.', { exact: false }).waitFor()
  await page.waitForFunction(() => window.sessionWebMcpFixture)
  if (native) assert.equal(await page.evaluate(() => window.sessionWebMcpFixture.nativeAvailable), true)
  // The mounted composer registers its capabilities after the transcript appears.
  // Wait for a stable first observation here. Never repeat a dispatched operation.
  await page.waitForFunction(async () => {
    const snapshot = await window.sessionWebMcpFixture.inspect()
    if (snapshot.status === 'observed') return true
    if (snapshot.status === 'failed' && ['stale_page', 'page_changed'].includes(snapshot.error)) return false
    throw new Error('Initial inspection failed: ' + JSON.stringify(snapshot))
  }, undefined, { timeout: 5000, polling: 100 })
}
try {
  browser = await chromium.launch({ executablePath: chromiumPath(), headless: true,
    args: native ? ['--enable-features=WebMCP,WebMCPTesting'] : [] })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ locale: 'en-GB', viewport: { width, height: 900 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    for (const mode of ['managed', 'queue', 'push']) {
      await open(page, `conversation=${mode}`)
      const state = await invoke(page, 'inspect')
      assert.equal(state.identity.source, null)
      const id = '30000000-0000-4000-8000-000000000001'
      const input = { observation: state.observation, id, mode, message: 'Oprav to, pls.' }
      const result = await invoke(page, 'send', input)
      assert.equal(result.status, 'observed', JSON.stringify(result))
      assert.equal(result.receipt.state, 'pending')
      assert.equal((await sent(page)).length, 1)
      assert.equal((await invoke(page, 'send', input)).status, 'observed')
      assert.equal((await sent(page)).length, 1)
      assert.equal(await page.evaluate(() => window.sessionWebMcpFixture.actionPosts()), 1)
      receipts.push({ width, mode, outcome: 'one_action_same_id_receipt_recovery' })
    }
    await open(page, 'conversation=queue')
    let state = await invoke(page, 'inspect')
    await page.evaluate(() => window.sessionWebMcpFixture.loseNext())
    const lostInput = { observation: state.observation, id: '30000000-0000-4000-8000-000000000002',
      mode: 'queue', message: 'Continue with the checks.' }
    assert.equal((await invoke(page, 'send', lostInput)).status, 'outcome_unknown')
    assert.equal((await invoke(page, 'status', { id: lostInput.id })).receipt.state, 'accepted')
    assert.equal((await sent(page)).length, 1)
    assert.equal(await page.evaluate(() => window.sessionWebMcpFixture.actionPosts()), 1)

    await open(page, 'conversation=readonly')
    assert.equal((await invoke(page, 'send')).status, 'not_registered')
    state = await invoke(page, 'inspect')
    assert.equal(state.canInteract, false)
    assert.equal((await invoke(page, 'read', { observation: state.observation, messageIndex: 0, partIndex: 0 })).messageId, 'm1')

    await open(page, 'conversation=queue')
    state = await invoke(page, 'inspect')
    await page.evaluate(() => window.sessionWebMcpFixture.denyView())
    const denied = await invoke(page, 'send', { ...lostInput, observation: state.observation })
    assert.ok(['refused', 'not_registered', 'failed'].includes(denied.status), JSON.stringify(denied))
    assert.equal((await sent(page)).length, 0)
    assert.equal(await page.evaluate(() => window.sessionWebMcpFixture.actionPosts()), 0)

    await open(page, 'conversation=managed&requests=secret')
    state = await invoke(page, 'inspect')
    assert.equal(state.requests[0].sensitive, true)
    assert.equal((await invoke(page, 'answer')).status, 'not_registered')
    assert.equal((await invoke(page, 'send')).status, 'not_registered')
    assert.equal(await page.evaluate(() => window.sessionWebMcpFixture.actionPosts()), 0)

    await open(page, 'conversation=managed&requests=command')
    state = await invoke(page, 'inspect')
    const request = await invoke(page, 'request', { observation: state.observation,
      requestId: state.requests[0].id, field: 'command' })
    assert.ok(request.text)
    assert.equal((await invoke(page, 'answer', { observation: state.observation,
      id: '30000000-0000-4000-8000-000000000003', answer: { requestId: state.requests[0].id, decision: 'decline' } })).status,
    'observed')
    assert.equal((await sent(page)).length, 1)

    await open(page, 'conversation=queue')
    state = await invoke(page, 'inspect')
    assert.equal(state.canInteract, true)
    const retiredInput = { ...lostInput, observation: state.observation }
    const retired = await page.evaluate(input => window.sessionWebMcpFixture.retireWithObservedSend(input), retiredInput)
    assert.deepEqual(retired, { status: 'refused', reason: 'page_retired' })
    await page.locator('main [data-session-composer]').waitFor({ state: 'detached' })
    assert.equal((await invoke(page, 'send', retiredInput)).status, 'not_registered')
    assert.equal(await page.evaluate(() => window.sessionWebMcpFixture.actionPosts()), 0)
    assert.equal((await sent(page)).length, 0)
    assert.deepEqual(errors, [])
    receipts.push({ width, outcome: 'denied_secret_revoked_lost_response_paths_checked' })
    await page.close()
  }
  await writeFile(resolve(evidence, 'receipts.json'),
    JSON.stringify({ source, browser: browser.version(), native, receipts }, null, 2))
} finally {
  await browser?.close()
  await stopProcess(admin)
}
