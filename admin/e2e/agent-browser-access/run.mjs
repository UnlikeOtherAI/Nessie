import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

// The HTTP regression owns UOA original custody. This local, headless journey
// owns the existing Settings → Access control and the team key-form doorway.
const evidence = process.env.AGENT_BROWSER_EVIDENCE
assert.ok(evidence, 'AGENT_BROWSER_EVIDENCE must name an external evidence directory')
await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const api = await startApi({ reuseExisting: false })
let admin
let browser
let activePage
try {
  admin = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('/@vite/client'))
  browser = await launchBrowser()
  const seed = await seedTeam(api)
  const agents = await call('/api/agents', { token: seed.token })
  const agent = agents.find(row => row.name === 'The Sales Guy')
    ?? await call('/api/agents', { token: seed.token, method: 'POST',
      body: { name: 'The Sales Guy', role: 'Sales research', visibility: 'team' } })
  if (agent.browserEnabled) {
    const tools = await call('/api/mcp/tools', { token: seed.token })
    const entry = tools.find(row => row.toolId === 'browser_open')
    assert.ok(entry)
    await call(`/api/mcp/tools/${entry.id}/policy-targets/${agent.id}`, {
      token: seed.token, method: 'PATCH', body: { enabled: false },
    })
  }
  const me = await call('/api/auth/me', { token: seed.token })
  const self = await call(`/api/dm/${me.user.id}`, { token: seed.token, method: 'POST', body: {} })
  assert.ok(self.defaultThreadId)
  for (const [device, width, height] of [['desktop', 1280, 900], ['phone', 390, 844]]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height } })
    await context.addInitScript(token => {
      localStorage.setItem('nessie.admin.token', token)
      localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token }))
      localStorage.setItem('nessie.language', 'en-GB')
      localStorage.setItem('nessie.theme.choice', 'nebula')
      document.cookie = 'sidebarWidthPercent-admin=35; path=/'
    }, seed.token)
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const capture = name => page.screenshot({ path: resolve(evidence, `${device}-${name}.png`) })
    await page.goto(`${ADMIN_URL}/admin/agents/${agent.id}?tab=settings`)
    await page.getByTestId('agent-tab-settings').waitFor()
    await page.getByRole('button', { name: 'Close Agent Designer', exact: true }).click()
    await capture('agent-settings')
    const access = page.getByRole('tab', { name: 'Access', exact: true })
    if (await access.isVisible()) await access.click()
    else {
      await page.getByRole('button', { name: 'Agent sections', exact: true }).click()
      await page.getByRole('option', { name: 'Access', exact: true }).click()
    }
    const toggle = page.getByRole('switch', { name: 'Browser', exact: true })
    await toggle.waitFor()
    await page.getByText('Loading tools…', { exact: true }).waitFor({ state: 'hidden' })
    await page.waitForFunction(() => !document.querySelector('[role="switch"][aria-label="Browser"]')?.disabled)
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    await toggle.scrollIntoViewIfNeeded()
    await capture('agent-browser-off')
    const save = page.waitForResponse(response => response.request().method() === 'PATCH'
      && response.url().includes(`/policy-targets/${agent.id}`))
    await toggle.click()
    assert.ok((await save).ok(), 'the protected browser grant saves through the real API')
    await page.reload()
    await toggle.waitFor()
    await page.getByRole('button', { name: 'Close Agent Designer', exact: true }).click()
    await page.getByText('Loading tools…', { exact: true }).waitFor({ state: 'hidden' })
    await page.getByText('This team has no shared browser yet.', { exact: false }).waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'the browser grant survives reload')
    await toggle.scrollIntoViewIfNeeded()
    await capture('agent-browser-on')
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="Browser"]')
      ?.getAttribute('aria-checked') === 'false')

    await page.goto(`${ADMIN_URL}/admin/connections?scope=${encodeURIComponent(`team:${me.context.teamId}`)}`)
    const key = page.getByLabel('API key', { exact: false })
    await key.waitFor()
    assert.equal(await key.getAttribute('type'), 'password')
    assert.ok(await key.isEnabled(), 'the selected team has an editable key field')
    await key.scrollIntoViewIfNeeded()
    await capture('team-browser-key')
    await page.getByRole('button', { name: 'Connect', exact: true }).scrollIntoViewIfNeeded()
    await capture('team-browser-key-end')

    await page.goto(`${ADMIN_URL}/channels/${self.id}/threads/${self.defaultThreadId}`)
    const browserDoor = device === 'phone'
      ? page.locator('[data-phone-navigation-layer="current"] [data-page-header-action="chat-tool-browser"]:visible')
      : page.getByRole('button', { name: 'Browser', exact: true })
    await browserDoor.click()
    const directRead = page.waitForResponse(response => response.request().method() === 'GET'
      && response.url().includes(`/api/threads/${self.defaultThreadId}/browser/direct?session=team`))
    await page.getByRole('radio', { name: 'Team', exact: true }).click()
    assert.ok((await directRead).ok(), 'the selected team browser is readable in the person’s own conversation')
    await page.getByText('The team browser. Sites you sign in to here are shared with the whole team:',
      { exact: false }).waitFor()
    assert.ok(await page.getByRole('button', { name: 'Open browser', exact: true }).isEnabled())
    await capture('direct-team-browser')
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Agent browser permissions and team key doorway passed: ${evidence}`)
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    console.error((await activePage.locator('body').innerText()).slice(0, 4000))
    await activePage.screenshot({ path: resolve(evidence, 'failure.png') })
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stopProcess(api)
}
