import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { launchBrowser } from '../../admin/e2e/navigation/lib/browser.mjs'

/** No product API, WebSocket or event response is intercepted in this evaluation. */
export async function exerciseOriginalTeamPicker({ output, adminUrl, session, projectA, projectB, historyA, historyB }) {
  const browser = await launchBrowser()
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const [cookieName, ...cookieParts] = session.cookie.split('=')
  await context.addCookies([{ name: cookieName, value: cookieParts.join('='), url: adminUrl,
    httpOnly: true, sameSite: 'Lax' }])
  await context.addInitScript(({ token, slot }) => {
    localStorage.setItem('nessie.admin.token', token)
    localStorage.setItem('nessie.admin.account-slot', JSON.stringify({ token, slot }))
  }, session)
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(120_000)
  const errors = []
  const serverErrors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (path.startsWith('/api/') && response.status() >= 500) {
      serverErrors.push({ path: path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '{id}'), status: response.status() })
    }
  })
  try {
    await page.goto(adminUrl, { waitUntil: 'domcontentloaded' })
    await page.getByText(projectA, { exact: true }).first().waitFor()
    await page.getByText(historyA, { exact: true }).first().waitFor()
    assert.equal((await page.locator('body').innerText()).includes(projectB), false)
    assert.equal((await page.locator('body').innerText()).includes(historyB), false)
    await page.screenshot({ path: resolve(output, 'actual-team-A.png') })
    await page.getByRole('button', { name: 'Switch team', exact: true }).click()
    await page.getByRole('button', { name: 'Team 2, Live Org', exact: true }).click()
    await page.getByText(projectB, { exact: true }).first().waitFor()
    await page.getByText(historyB, { exact: true }).first().waitFor()
    assert.equal((await page.locator('body').innerText()).includes(projectA), false)
    assert.equal((await page.locator('body').innerText()).includes(historyA), false)
    await page.screenshot({ path: resolve(output, 'actual-team-B.png') })
    await page.getByRole('button', { name: 'Switch team', exact: true }).click()
    await page.getByRole('button', { name: 'Team 1, Live Org', exact: true }).click()
    await page.getByText(projectA, { exact: true }).first().waitFor()
    await page.getByText(historyA, { exact: true }).first().waitFor()
    assert.equal((await page.locator('body').innerText()).includes(projectB), false)
    assert.equal((await page.locator('body').innerText()).includes(historyB), false)
    assert.deepEqual(errors, [])
    assert.deepEqual(serverErrors, [], 'The actual rendered flow must not hide server failures.')
    await page.screenshot({ path: resolve(output, 'actual-team-A-returned.png') })
  } catch (error) {
    await page.screenshot({ path: resolve(output, 'actual-local-flow-failure.png') })
    throw error
  } finally { await context.close(); await browser.close() }
}
