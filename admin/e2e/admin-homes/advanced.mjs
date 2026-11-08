import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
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
const captures = []
const server = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_STORE_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
const tool = {
  id: 'advanced-tabs-tool', toolId: 'documents_read', label: 'Read a document',
  description: 'Read a document shared with the agent.', source: 'builtin', transport: 'internal',
  tags: ['documents'], status: 'active', builtin: true, grants: [], mcpInstanceId: null,
  managedProductSlug: null, enabled: true, requiresExplicitGrant: false,
}

try {
  for (const width of [1280, 390]) {
    for (const role of ['superadmin', 'owner', 'member']) {
      const fixture = createSidebarMenuFixtures({ session: (me) => ({
        ...me, user: { ...me.user, superAdmin: role === 'superadmin',
          roleIds: [role === 'superadmin' ? 'owner' : role] },
      }) })
      const context = await browser.newContext({
        hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: 900 },
      })
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'advanced-tabs-fixture')
        localStorage.setItem('nessie.theme', 'light')
      })
      let registryReads = 0
      await context.route('**/api/**', async (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/themes') return route.fulfill({ json: { data: {
          themes: [], teamDefault: null, organizationDefault: null, effectiveDefault: 'daylight',
          canManageOrganization: role !== 'member', canManageTeam: role !== 'member',
        } } })
        if (url.pathname === '/api/mcp/tools') {
          registryReads += 1
          const source = url.searchParams.get('source')
          return route.fulfill({ json: { data: source && source !== tool.source ? [] : [tool] } })
        }
        return fixture.respond(route)
      })
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(180_000)
      const errors = []
      const diagnostics = []
      page.on('pageerror', (error) => errors.push(String(error)))
      page.on('console', (message) => { if (message.type() === 'error') diagnostics.push(message.text()) })
      page.on('requestfailed', (request) => diagnostics.push(`${request.url()}: ${request.failure()?.errorText}`))
      const capture = async (name) => {
        await page.evaluate(() => document.fonts.ready)
        await page.evaluate(async () => {
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
          await Promise.all(document.getAnimations().filter((animation) =>
            animation.effect?.getComputedTiming().iterations !== Infinity,
          ).map((animation) => animation.finished.catch(() => {})))
        })
        await page.screenshot({ path: resolve(output, `${width}-${role}-${name}.png`) })
        captures.push({ name, width, role, url: page.url() })
      }
      const tabs = page.getByRole('tablist', { name: 'Advanced', exact: true })
      const choose = (name) => tabs.getByRole('tab', { name, exact: true }).click()
      try {
        await page.goto(`${ADMIN_URL}/admin`, { waitUntil: 'domcontentloaded' })
        await page.getByRole('link', { name: 'Agents', exact: true }).first().waitFor()
        const entry = page.getByRole('link', { name: 'Advanced', exact: true }).first()
        if (role === 'member') {
          assert.equal(await entry.count(), 0)
          if (!before) {
            await page.goto(`${ADMIN_URL}/admin/advanced/tools?tab=advanced`)
            await choose('Tool registry')
            await page.getByText('Owner or admin access required', { exact: true }).waitFor()
            assert.equal(registryReads, 0)
          }
          continue
        }
        await entry.click()
        await page.getByText(tool.label, { exact: true }).first().waitFor()
        const initialHistory = await page.evaluate(() => history.length)
        if (role === 'superadmin') await capture('tools')
        if (before) {
          await page.locator('.admin-section-links h2').scrollIntoViewIfNeeded()
          await capture('advanced')
          continue
        }
        assert.equal(await page.locator('.admin-section-links').count(), 0)
        await choose('Advanced')
        await page.locator('.admin-section-links h2').waitFor()
        assert.equal(await page.getByRole('table').count(), 0)
        assert.equal(await page.getByLabel('Search tools', { exact: true }).count(), 0)
        await capture('advanced')
        assert.equal(new URL(page.url()).searchParams.get('tab'), 'advanced')
        assert.equal(await page.evaluate(() => history.length), initialHistory)
        const skills = page.getByRole('link', { name: /Skills/ }).filter({ has: page.locator('.settings-row-title') })
        assert.equal(await skills.count(), role === 'superadmin' ? 1 : 0)
        await page.reload()
        await page.locator('.admin-section-links h2').waitFor()
        assert.equal(await tabs.getByRole('tab', { name: 'Advanced', exact: true }).getAttribute('aria-selected'), 'true')
        const accessRules = page.locator('.admin-section-links a[href="/admin/advanced/access-rules"]')
        await accessRules.click()
        await page.waitForURL('**/admin/advanced/access-rules')
        await page.getByRole('heading', { level: 1, name: 'Access rules', exact: true }).waitFor()
        await page.goBack()
        await page.locator('.admin-section-links h2').waitFor()
        await choose('Tool registry')
        await page.getByText(tool.label, { exact: true }).first().waitFor()
        await page.getByLabel('Search tools', { exact: true }).fill('missing document')
        await page.getByText('No tools match the current filters.', { exact: true }).waitFor()
        await choose('Advanced')
        await choose('Tool registry')
        assert.equal(await page.getByLabel('Search tools', { exact: true }).inputValue(), 'missing document')
        await page.getByLabel('Search tools', { exact: true }).fill('')
        await page.getByText(tool.label, { exact: true }).first().waitFor()
        await page.reload()
        await page.getByText(tool.label, { exact: true }).first().waitFor()
        await page.goto(`${ADMIN_URL}/admin/advanced/tools?tab=unknown&source=builtin&status=active`)
        await page.getByText(tool.label, { exact: true }).first().waitFor()
        assert.equal(await tabs.getByRole('tab', { name: 'Tool registry', exact: true }).getAttribute('aria-selected'), 'true')
        await choose('Advanced')
        await choose('Tool registry')
        assert.equal(new URL(page.url()).searchParams.get('source'), 'builtin')
        assert.equal(new URL(page.url()).searchParams.get('status'), 'active')
        registryReads = 0
        await page.goto(`${ADMIN_URL}/admin/advanced/tools?tab=advanced`)
        await page.locator('.admin-section-links h2').waitFor()
        assert.equal(registryReads, 0, 'the settings tab does not load the tool registry')
        assert.deepEqual(errors, [])
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        console.log(`Advanced tabs ${width}/${role}: entry, tabs, reload, permissions, links and search recovery passed`)
      } catch (error) {
        await capture('failure')
        await writeFile(resolve(output, `${width}-${role}-failure.txt`), `${error}\n${errors.join('\n')}\n${diagnostics.join('\n')}\n${await page.locator('body').innerText()}\n${server.output().slice(-4000)}`)
        throw error
      } finally { await context.close() }
    }
  }
  await writeFile(resolve(output, 'advanced-report.json'), JSON.stringify({
    phase, revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(), captures,
  }, null, 2))
} finally {
  await browser.close()
  await stopProcess(server)
}
