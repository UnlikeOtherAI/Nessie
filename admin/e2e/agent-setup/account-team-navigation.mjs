import assert from 'node:assert/strict'
import { waitForRetainedRoute } from '../support/retained-route.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

if (process.env.MODEL_NAV_PHASE === 'before') {
  console.log('Team-prefix final contract is not asserted on the historical popup baseline')
  process.exit(0)
}

// React Router owns the team basename; route actions must never prefix it again.
process.env.NESSIE_AGENT_SETUP_E2E_FIXTURE = '1'
process.env.NESSIE_AGENT_STORE_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, hasTouch: true,
    locale: 'en-GB', reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  const basename = '/support-team'
  const query = 'navigation=1&unlinked=1&retained=1&scenario=new&mode=configure&levels=none&basename=/support-team'
  await page.goto(`${ADMIN_URL}/e2e/agent-setup/index.html?${query}`)
  await page.addScriptTag({ type: 'module', content: `
    import { configureTeamPath } from '/src/lib/team-path.ts'
    configureTeamPath('/support-team')
  ` })
  await page.locator('#agent-name').fill('Team account draft')
  await page.locator('#agent-model').click()
  await page.getByRole('option', { name: 'Link a personal subscription…', exact: true }).click()
  await page.getByText('No personal subscriptions linked', { exact: true }).waitFor()
  const path = () => page.evaluate(() => window.__agentSetupRouter.state.location.pathname)
  assert.equal(await path(), `${basename}/settings/accounts`)
  assert.equal(await page.evaluate(() => window.__agentSetupRouter.state.location.search), '?tab=ai')
  assert.equal(context.pages().length, 1)
  await page.evaluate(() => window.__fixtureHistoryBack())
  await waitForRetainedRoute(page, '/admin/agents/new')
  await page.locator('#agent-name').waitFor()
  assert.equal(await path(), `${basename}/admin/agents/new`)
  assert.equal(await page.evaluate(() => window.__agentSetupRouter.state.location.search), '?mode=configure')
  assert.equal(await page.locator('#agent-name').inputValue(), 'Team account draft')
  assert.deepEqual(errors, [])
  console.log('Team basename account navigation: one prefix at Accounts and restored draft origin')
  await context.close()
} finally {
  await browser?.close()
  await stopProcess(server)
}
