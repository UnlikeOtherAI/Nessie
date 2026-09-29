import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { administrationFixture, ids } from './fixtures.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/organization-admin')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const nav = new Map()
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    for (const role of ['owner', 'admin', 'member']) {
      const fixture = administrationFixture(role)
      const context = await openViewportContext(browser, { name, route: fixture.respond, token: `parity-${role}` })
      const { page, errors } = await context.newPage()
      page.setDefaultTimeout(60_000)
      await page.routeWebSocket('**/api/activity*', (socket) => socket.onMessage(() => {}))
      try {
        if (role !== 'member') {
          await page.goto(`${ADMIN_URL}/admin/teams/${ids.team}?tab=overrides`, { waitUntil: 'domcontentloaded' })
          const doorway = page.getByRole('link', { name: /Available keys/ })
          await doorway.waitFor()
          assert.equal(await doorway.getAttribute('href'), `/admin/keys?scope=team:${ids.team}`)
          await page.screenshot({ path: resolve(output, `${name}-${role}-team-key-doorway.png`) })
          await doorway.click()
        } else {
          await page.goto(`${ADMIN_URL}/admin/keys?scope=team:${ids.team}`, { waitUntil: 'domcontentloaded' })
        }
        await page.getByRole('heading', { name: 'Keys', exact: true }).waitFor()
        if (role === 'member') {
          await page.getByText(/Only the organi[sz]ation owner or admin manages the organi[sz]ation/).waitFor()
          assert.equal(await page.getByRole('button', { name: 'Add a key', exact: true }).count(), 0)
          assert.equal(fixture.writes.length, 0)
        } else {
          const add = page.getByRole('button', { name: 'Add a key', exact: true })
          await add.waitFor()
          if (name === 'desktop') {
            const advanced = page.getByRole('button', { name: /Advanced/ })
            if (await advanced.count()) await advanced.click()
            nav.set(role, await page.locator('[data-menu-part="link"]').evaluateAll((links) =>
              [...new Set(links.map((link) => link.textContent.trim()))].sort()))
            assert.ok(nav.get(role).includes('Keys'))
            assert.ok(nav.get(role).includes('Usage and limits'))
          }
          await add.click()
          const dialog = page.getByRole('dialog')
          await dialog.getByLabel('Secret key', { exact: true }).fill('PARITY_TEAM_KEY')
          await dialog.getByLabel('Value', { exact: true }).fill('parity-fixture-value')
          await page.screenshot({ path: resolve(output, `${name}-${role}-team-key-form.png`) })
          await dialog.getByRole('button', { name: 'Save secret', exact: true }).click()
          await dialog.waitFor({ state: 'hidden' })
          await page.getByText('PARITY_TEAM_KEY', { exact: true }).waitFor()
          assert.deepEqual(fixture.writes[0]?.body, {
            name: 'PARITY_TEAM_KEY', scopeId: ids.team, scopeType: 'team', value: 'parity-fixture-value',
          })
          assert.equal((await page.locator('body').innerText()).includes('parity-fixture-value'), false)
          await page.screenshot({ path: resolve(output, `${name}-${role}-team-key-saved.png`) })
          // Organisation scope must be offered to the admin as it is to the owner.
          await page.goto(`${ADMIN_URL}/admin/keys`)
          await page.getByRole('button', { name: 'Add a key', exact: true }).waitFor()
          assert.equal(await page.getByRole('radio', { name: /Organi[sz]ation/, exact: true }).isDisabled(), false)
          await page.getByRole('button', { name: 'Add a key', exact: true }).click()
          const organisationDialog = page.getByRole('dialog')
          await organisationDialog.getByLabel('Secret key', { exact: true }).fill('PARITY_ORG_KEY')
          await organisationDialog.getByLabel('Value', { exact: true }).fill('parity-org-fixture-value')
          await organisationDialog.getByRole('switch', { name: 'Prevent overrides', exact: true }).click()
          await organisationDialog.getByRole('button', { name: 'Save secret', exact: true }).click()
          await organisationDialog.waitFor({ state: 'hidden' })
          await page.getByText('PARITY_ORG_KEY', { exact: true }).waitFor()
          assert.deepEqual(fixture.writes[1]?.body, {
            name: 'PARITY_ORG_KEY', scopeId: ids.org, scopeType: 'organization',
            value: 'parity-org-fixture-value', locked: true,
          })
          await page.screenshot({ path: resolve(output, `${name}-${role}-organisation-key-saved.png`) })
        }
        assert.deepEqual(errors, [], `${name}/${role}: no application errors`)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      } catch (error) {
        await page.screenshot({ path: resolve(output, `${name}-${role}-failure.png`) })
        throw error
      } finally { await context.close() }
    }
  }
  assert.deepEqual(nav.get('admin'), nav.get('owner'), 'owners and admins have identical administration navigation')
  console.log('Organisation administration: owner/admin navigation and team/organisation key creation match; members refused at both widths.')
} finally {
  await browser.close()
  await stopProcess(admin)
}
