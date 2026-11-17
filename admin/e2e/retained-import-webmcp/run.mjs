import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { ADMIN_URL, REPO_ROOT, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(process.env.SESSION_WEBMCP_EVIDENCE_DIR ?? '')
const relation = relative(REPO_ROOT, output)
assert.ok(process.env.SESSION_WEBMCP_EVIDENCE_DIR && relation && (relation.startsWith('..') || isAbsolute(relation)),
  'SESSION_WEBMCP_EVIDENCE_DIR must be outside this checkout')
const native = process.env.SITE_AGENT_NATIVE_WEBMCP === '1'
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const publicRevision = execFileSync('git', ['-C', 'executor', 'rev-parse', 'HEAD'],
  { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
const flows = []
const invoke = (page, method, input) => page.evaluate(async ({ method, input }) => {
  const bridge = window.sessionWebMcpFixture
  const observed = await bridge.inspect()
  if (observed.status !== 'observed') return observed
  const name = window.retainedToolFixture.names[method]
  const tool = observed.value.capabilities.find(row => row.name === name)
  if (!tool) return { status: 'not_registered' }
  const result = await bridge.execute('page_tool_execute', { ref: tool.ref,
    capabilityFingerprint: observed.value.capabilityFingerprint, arguments: input })
  return result.status === 'dispatched' ? result.value : result
}, { method, input })
const open = async page => {
  await page.goto(`${ADMIN_URL}/e2e/retained-import-webmcp/index.html?page=computer${native ? '&native=1' : ''}`)
  await page.waitForFunction(() => window.retainedToolFixture && window.sessionWebMcpFixture)
  if (native) assert.equal(await page.evaluate(() => window.sessionWebMcpFixture.nativeAvailable), true)
  const tab = page.getByRole('tab', { name: 'Computer sessions', exact: true })
  if (await tab.isVisible()) await tab.click()
  else {
    await page.getByRole('button', { name: 'Computer view', exact: true }).click()
    await page.getByRole('option', { name: 'Computer sessions', exact: true }).click()
  }
  await page.locator('main [data-session-catalog]').waitFor()
  return page.evaluate(() => ({ ids: window.retainedToolFixture.ids, request: window.retainedToolFixture.request }))
}
try {
  browser = withShellBoot(await chromium.launch({ executablePath: chromiumPath(), headless: true,
    args: native ? ['--enable-features=WebMCP,WebMCPTesting'] : [] }))
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    const { ids, request } = await open(page)
    for (const [method, input] of [
      ['discover', { executorId: ids.executor }], ['requestIssuer', { offerId: ids.offer, requestId: ids.request }],
      ['readIssuer', { enrollmentId: ids.enrollment }], ['listGrants', { executorId: ids.executor }],
      ['readGrant', { grantId: ids.grant }],
    ]) {
      const result = await invoke(page, method, input)
      assert.equal(result.status, 'observed', JSON.stringify(result))
      assert.equal(/nonce|publicKey|nativeSignature|recipient/.test(JSON.stringify(result)), false)
      flows.push({ width, method, outcome: 'observed_controlled_response' })
    }
    await page.evaluate(() => window.retainedToolFixture.lose())
    assert.equal((await invoke(page, 'requestImport', request)).status, 'outcome_unknown')
    assert.equal((await invoke(page, 'requestImport', request)).status, 'observed')
    const attempts = await page.evaluate(() => window.retainedToolFixture.calls
      .filter(row => row.path.endsWith('/challenges')))
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[0].body, attempts[1].body)
    for (const [method, input] of [
      ['revokeGrant', { grantId: ids.grant }], ['revokeIssuer', { enrollmentId: ids.enrollment }],
    ]) assert.equal((await invoke(page, method, input)).status, 'observed')
    const chooseSource = async name => {
      const scope = page.locator('main [data-session-catalog]')
      const radio = scope.getByRole('radio', { name, exact: true })
      if (await radio.isVisible()) await radio.click()
      else {
        await scope.getByRole('button', { name: 'Session source', exact: true }).click()
        await page.getByRole('option', { name, exact: true }).click()
      }
    }
    await chooseSource('Codex')
    assert.equal((await invoke(page, 'discover', { executorId: ids.executor })).status, 'not_registered')
    await chooseSource('T3')
    assert.equal((await invoke(page, 'discover', { executorId: ids.executor })).status, 'observed')
    // An outer private container retires both semantic and generic access.
    await page.locator('main [data-session-catalog]').evaluate(element => {
      element.setAttribute('data-nessie-private', '')
    })
    assert.equal((await invoke(page, 'discover', { executorId: ids.executor })).status, 'not_registered')
    await open(page)
    await page.evaluate(() => window.retainedToolFixture.deny())
    const denied = await invoke(page, 'requestIssuer', { offerId: ids.offer, requestId: ids.request })
    assert.equal(denied.status, 'refused')
    await page.evaluate(() => window.sessionWebMcpFixture.retireTeam())
    assert.ok(['not_registered', 'refused', 'failed'].includes(
      (await invoke(page, 'discover', { executorId: ids.executor })).status))
    flows.push({ width, outcome: 'denial_private_fence_revoke_and_same_id_retry' })
    await page.close()
  }
  await writeFile(resolve(output, 'retained-import-webmcp.json'), JSON.stringify({ revision, publicRevision,
    native, browser: browser.version(), evidence: 'controlled_http_not_live_authority', flows }, null, 2))
} finally { await browser?.close(); await stopProcess(server) }
