import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startSiteAgentFixture } from './fixture-server.mjs'
import { openChatDoorway } from './header-doorway.mjs'

const directory = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
const fromRepo = directory && relative(REPO_ROOT, resolve(directory))
assert.ok(directory && fromRepo && (fromRepo.startsWith('..') || isAbsolute(fromRepo)), 'Evidence must be outside checkout')
await mkdir(directory, { recursive: true })
const publicId = '78000000-0000-4000-8000-000000000011'
const admin = await startSiteAgentFixture({ entries: ['global', 'frame'] })
let browser
const records = []
try {
  const hostHtml = await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/global.html`).then(response => response.text())
  const frameHtml = await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/frame.html`).then(response => response.text())
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    let teamId = '78000000-0000-4000-8000-000000000003'
    let handoffs = 0
    await context.route(`${ADMIN_URL}/projects**`, route => route.request().resourceType() === 'document'
      ? route.fulfill({ contentType: 'text/html', body: hostHtml }) : route.fallback())
    await context.route('**/__site-agent-fixture/auth', route => route.fulfill({ json: { teamId, signedIn: false } }))
    await context.route('**/site-agent/embed/*', route => route.fulfill({ contentType: 'text/html', body: frameHtml }))
    await context.route('**/api/auth/debug-login/*', route => {
      if (route.request().url().endsWith('/issue')) {
        handoffs++
        return route.fulfill({ json: { data: { url: ADMIN_URL, token: 'nessie-site-session-v1.fixture' } } })
      }
      return route.fulfill({ json: { data: { token: 'fixture-frame-token', frameRefreshToken: 'f'.repeat(43) } } })
    })
    await context.route('**/api/site-agent/**', route => {
      const bootstrap = new URL(route.request().url()).pathname.endsWith('/bootstrap')
      return route.fulfill({ json: { data: { installationPublicId: publicId,
        hostOrigin: ADMIN_URL, frameOrigin: ADMIN_URL, framePath: `/site-agent/embed/${publicId}`,
        ...(!bootstrap ? { enabled: true, canTeach: true } : {}),
      } } })
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${ADMIN_URL}/projects`)
    await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
    await page.waitForFunction(() => window.NessieSiteAgent?.mcp.describe()?.protocol === 'nessie-site-page-v1')
    await page.getByRole('button', { name: 'Assistant', exact: true }).or(
      page.getByRole('button', { name: 'More page actions', exact: true })).first().waitFor()
    await openChatDoorway(page, { hasHelp: false })
    const frame = await page.waitForEvent('framenavigated', {
      predicate: frame => frame.url().includes('/site-agent/embed/'), timeout: 1000,
    }).catch(() => page.frames().find(frame => frame.url().includes('/site-agent/embed/')))
    assert.ok(frame)
    await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    assert.ok(handoffs > 0, 'The real first-party host performs the frame session handoff')
    assert.equal(await page.evaluate(() => window.NessieSiteAgent.ready), true)
    let snapshot = await page.evaluate(() => window.NessieSiteAgent.mcp.call('page_inspect', {}))
    assert.equal(snapshot.status, 'observed')
    const draft = snapshot.value.controls.find(control => control.name === 'Draft name')
    assert.ok(draft)
    const filled = await page.evaluate(ref => window.NessieSiteAgent.mcp.call('page_fill', {
      fields: [{ ref, value: 'Changed through page MCP' }],
    }), draft.ref)
    assert.equal(filled.status, 'dispatched', JSON.stringify(filled))
    await page.getByTestId('global-draft').filter({ hasText: 'Changed through page MCP' }).waitFor()
    await page.evaluate(() => { window.__retiredPageBridge = window.NessieSiteAgent.mcp })
    teamId = '78000000-0000-4000-8000-000000000013'
    await page.evaluate(id => window.__siteAgentGlobalFixture.switchTeam(id), teamId)
    await page.waitForFunction(() => window.NessieSiteAgent?.mcp.describe()
      && window.NessieSiteAgent.mcp !== window.__retiredPageBridge)
    assert.equal(await page.evaluate(() => window.__retiredPageBridge.describe()), null)
    assert.equal((await page.evaluate(() => window.__retiredPageBridge.call('page_inspect', {}))).status, 'failed')
    assert.deepEqual(errors, [])
    records.push({ width, firstPartyMcp: true, protectedFrameHandoff: true, fieldWrite: true, teamRetirement: true })
    await page.screenshot({ path: resolve(directory, `host-bridge-${width}.png`) })
    await context.close()
  }
  await writeFile(resolve(directory, 'verification.json'), JSON.stringify({ records }, null, 2))
  console.log(JSON.stringify({ status: 'passed', records }))
} finally {
  await browser?.close()
  await admin.close()
}
