import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'

const phase = process.env.ADMIN_HOMES_PHASE ?? 'after'
const directory = process.env.ADMIN_HOMES_EVIDENCE_DIR
assert.ok(directory, 'Set ADMIN_HOMES_EVIDENCE_DIR outside the checkout')
const output = resolve(directory, phase)
await mkdir(output, { recursive: true })
const before = phase === 'before'
const deniedOnly = process.env.ADMIN_HOMES_DENIED_ONLY === '1'
const captures = []
const server = await startAdmin({
  reuseExisting: false,
  env: { NESSIE_AGENT_STORE_E2E_FIXTURE: '1' },
})
const browser = await launchBrowser()

const selectHome = async (page, name) => {
  const tabs = page.getByTestId('agents-home-tabs')
  const tab = tabs.getByRole('tab', { exact: true, name })
  if (await tab.isVisible()) await tab.click()
  else {
    await tabs.getByRole('button').click()
    await page.getByRole('option', { exact: true, name }).click()
  }
}

try {
  for (const width of [1280, 390]) {
    for (const role of deniedOnly ? ['member'] : ['owner', 'member']) {
      const fixture = createSidebarMenuFixtures({ session: (me) => ({
        ...me, user: { ...me.user, roleIds: [role] },
      }) })
      const errors = []
      const consoleErrors = []
      const context = await browser.newContext({
        hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: 900 },
      })
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'admin-homes-fixture')
        localStorage.setItem('nessie.theme', 'light')
      })
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/agent-store/listings') return route.fulfill({ json: { data: {
          audienceCounts: { all: 0, global: 0, organization: 0, team: 0 }, categories: [], listings: [],
        } } })
        if (path === '/api/agent-store/mine') return route.fulfill({ json: new URL(route.request().url())
          .searchParams.has('limit')
          ? { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } }
          : { data: { listings: [] } } })
        return fixture.respond(route)
      })
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(600_000)
      page.on('pageerror', (error) => errors.push(String(error)))
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text())
      })
      page.on('response', (response) => {
        if (response.status() >= 500) errors.push(`${response.status()} ${response.url()}`)
      })
      const open = async (path) => {
        await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
        await page.locator('h1:visible').first().waitFor()
        await page.evaluate(() => document.fonts.ready)
      }
      const capture = async (name) => {
        await page.screenshot({ path: resolve(output, `${width}-${role}-${name}.png`) })
        captures.push({ name, role, width, url: page.url() })
      }
      try {
        console.log(`admin homes ${phase}: loading ${width}/${role}`)
        if (deniedOnly) {
          await open('/admin/site-agents')
          await page.getByText('Administrators only', { exact: true }).waitFor()
          await capture('site-agents-denied')
          assert.deepEqual(errors, [])
          console.log(`admin homes ${phase}: ${width}/${role} refusal passed`)
          continue
        }
        await open(before ? '/admin/agents?scope=shared' : '/admin/agents')
        await page.getByTestId(before ? 'agents-tab-note' : 'agents-list-note').waitFor()
        const tabHistoryLength = await page.evaluate(() => history.length)
        if (!before) {
          await page.getByTestId('agents-home-tabs').waitFor()
          assert.equal(await page.getByRole('link', { exact: true, name: 'Automations' }).count(), 0)
          const siteTab = page.getByTestId('agents-home-tabs').getByRole('tab', { exact: true, name: 'Site agents' })
          assert.equal(await siteTab.count(), role === 'owner' ? 1 : 0)
        }
        await capture('agents')
        if (role === 'owner') {
          if (before) await open('/admin/site-agents')
          else await selectHome(page, 'Site agents')
          await page.getByText('No site setups yet', { exact: true }).waitFor()
          await capture('site-agents')
          await page.reload()
          await page.getByText('No site setups yet', { exact: true }).waitFor()
        }
        if (before) await open('/admin/agent-store')
        else await selectHome(page, 'Agents for hire')
        await page.getByTestId('agent-store-page').waitFor()
        await page.getByRole('tab', { exact: true, name: 'Yours' }).waitFor()
        await page.getByTestId('agent-store-empty').waitFor()
        await capture('store')
        if (!before) {
          assert.equal(await page.evaluate(() => history.length), tabHistoryLength)
          await page.getByRole('tab', { exact: true, name: 'Yours' }).click()
          assert.equal(new URL(page.url()).searchParams.get('view'), 'yours')
          await selectHome(page, 'Agents for hire')
          assert.equal(new URL(page.url()).searchParams.get('view'), 'yours')
          await page.reload()
          await page.getByRole('heading', { level: 1, name: 'Agents', exact: true }).waitFor()
          assert.equal(await page.getByRole('tab', { exact: true, name: 'Yours' }).getAttribute('aria-selected'), 'true')
          await selectHome(page, 'Agents')
          // One list with a search box; there is no tab to keep in the address.
          await page.getByTestId('agents-list-note').waitFor()
          await page.getByTestId('agents-search-input').waitFor()
          assert.equal(await page.getByRole('radio').count(), 0)
          assert.equal(new URL(page.url()).searchParams.has('scope'), false)
          await open('/admin')
          const workflows = page.getByRole('link', { exact: true, name: /Workflows/ }).first()
          await workflows.waitFor()
          if (width === 390 && role === 'owner') await capture('admin-menu')
          await workflows.click()
          if (width === 1280) await page.getByRole('tab', { exact: true, name: 'Workflows' }).waitFor()
          else await page.getByText('No workflows yet. Build one on a tablet or a computer.', { exact: true }).waitFor()
          assert.equal(new URL(page.url()).searchParams.get('tab'), 'workflows')
          if (role === 'owner' && width === 1280) {
            await page.getByRole('button', { exact: true, name: 'New workflow' }).click()
            await page.getByLabel('Workflow designer', { exact: true }).waitFor({ timeout: 120_000 })
          }
          if (role === 'member') {
            await open('/admin/site-agents')
            await page.getByText('Administrators only', { exact: true }).waitFor()
            assert.equal(await page.getByRole('button', { name: 'Add site agent', exact: true }).count(), 0)
            await capture('site-agents-denied')
          }
        } else if (role === 'member') {
          await open('/admin/site-agents')
          await page.getByText('Administrators only', { exact: true }).waitFor()
          await capture('site-agents-denied')
        } else if (width === 390) {
          await open('/admin')
          await page.getByRole('link', { name: 'Computers', exact: true }).waitFor()
          await capture('admin-menu')
        }
        assert.deepEqual(errors, [], `${width}/${role} browser errors`)
        console.log(`admin homes ${phase}: ${width}/${role} passed`)
      } catch (error) {
        await page.screenshot({ path: resolve(output, `${width}-${role}-failure.png`) })
        await writeFile(resolve(output, `${width}-${role}-failure.json`), JSON.stringify({
          errors, consoleErrors, url: page.url(), body: await page.locator('body').innerText(),
          server: server.output().slice(-8_000),
        }, null, 2))
        throw error
      } finally { await context.close() }
    }
  }
  await writeFile(resolve(output, deniedOnly ? 'denied-report.json' : 'report.json'), JSON.stringify({
    phase, revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(), captures,
  }, null, 2))
} finally {
  await browser.close()
  await stopProcess(server)
}
