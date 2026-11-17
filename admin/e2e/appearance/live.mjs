// Real API, PostgreSQL and production router; use an exclusive disposable database.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { seedTeam, call } from '../navigation/lib/seed.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

if (!process.env.DATABASE_URL?.includes('/appearance_navigation_live')) {
  throw new Error('Use an exclusive appearance_navigation_live database')
}
const api = await startApi({ reuseExisting: false })
let admin
let browser
try {
  admin = await startAdmin({ workspaceSources: true })
  const seed = await seedTeam(api)
  await call('/api/auth/me/navigation-sections', { token: seed.token, method: 'PATCH',
    body: { teamId: seed.team.id, order: [] } })
  browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  await warmAdmin(browser, '/settings/appearance')
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await context.addInitScript(token => localStorage.setItem('nessie.admin.token', token), seed.token)
  await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204,
    headers: { 'access-control-allow-origin': '*' } }))
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  await page.goto(`${adminUrl}/settings/profile`)
  await page.getByRole('link', { name: 'Appearance', exact: true }).click()
  await page.getByRole('tab', { name: 'Sections', exact: true }).click()
  await page.getByRole('button', { name: 'Move Clients up', exact: true }).click()
  await page.getByText('Saved', { exact: true }).waitFor()
  const saved = await call('/api/auth/me', { token: seed.token })
  assert.equal(saved.user.preferences.navigationSections[seed.team.id][0], 'comms')
  await page.reload()
  await page.getByRole('button', { name: 'Move Clients up', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Move Clients up', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: 'Add project', exact: true }).click()
  await page.getByRole('button', { name: 'Choose a project', exact: true }).click()
  await page.getByRole('option', { name: seed.project.name, exact: true }).click()
  await page.getByRole('button', { name: 'Add shortcut', exact: true }).click()
  await page.getByText('Saved', { exact: true }).waitFor()
  const shortcut = page.locator('.admin-sidebar-rail nav').getByRole('link', { name: seed.project.name, exact: true })
  await shortcut.waitFor()
  await shortcut.click()
  await page.waitForURL(`**/projects/${seed.project.id}`)
  await page.getByRole('heading', { name: seed.project.name, exact: true }).waitFor()
  await page.getByRole('navigation', { name: 'Project sections', exact: true }).getByRole('link')
    .filter({ hasText: 'The knowledge this project writes down and searches.' }).waitFor()
  assert.equal(await shortcut.getAttribute('aria-current'), 'page')
  const updated = await call('/api/auth/me', { token: seed.token })
  assert.ok(updated.user.preferences.navigationSections[seed.team.id].includes(`project:${seed.project.id}`))
  console.log('Real Appearance doorway, order save/reload and project shortcut navigation passed on Maxis.')
  await context.close()
} finally { await browser?.close(); await admin?.stop(); await stopProcess(api) }
