import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'

const phase = process.env.ADMIN_MENU_PHASE ?? 'after'
const before = phase === 'before'
assert.ok(process.env.ADMIN_MENU_EVIDENCE_DIR, 'Set ADMIN_MENU_EVIDENCE_DIR outside the checkout')
const output = resolve(process.env.ADMIN_MENU_EVIDENCE_DIR, phase)
await mkdir(output, { recursive: true })
const tools = Array.from({ length: 3 }, (_, index) => ({
  id: `33333333-3333-4333-8333-00000000000${index}`,
  toolId: ['documents_read', 'calendar_list', 'calendar_create'][index],
  label: ['Read a document', 'List calendar events', 'Create a calendar event'][index],
  description: ['Read a shared document.', 'Show upcoming calendar events.', 'Add a calendar event.'][index],
  source: index === 0 ? 'builtin' : 'mcp-remote', transport: index === 0 ? 'internal' : 'mcp',
  tags: [], status: 'active', builtin: index === 0, grants: [],
  mcpInstanceId: index === 0 ? null : 'calendar', managedProductSlug: null,
  enabled: true, requiresExplicitGrant: false,
}))
const captures = [], outcomes = []
const server = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_STORE_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB',
      viewport: { width, height: 900 } })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'admin-menu-fixture')
      localStorage.setItem('nessie.theme', 'daylight')
    })
    let superAdmin = true, failMutation = false
    const writes = [], reads = [], errors = []
    const fixture = createSidebarMenuFixtures({ session: me => ({ ...me,
      auth: { ...me.auth, providerId: 'unlikeotherai', providerType: 'uoa' },
      uoaTeams: [{ active: true, label: 'Product', teamId: 'uoa-team', organizationId: 'uoa-org',
        avatarTeamId: me.context.teamId }],
      user: { ...me.user, superAdmin, roleIds: ['owner'] },
    }) })
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      reads.push(path)
      if (path === '/api/v1/identity/themes') return route.fulfill({ json: { data: { themes: [], teamDefault: null,
        organizationDefault: null, effectiveDefault: 'daylight', canManageOrganization: false, canManageTeam: false } } })
      if (path.endsWith('/archive/access')) return route.fulfill({ json: { data: { visible: true, canArchive: true } } })
      if (path === '/api/v1/integrations/mcp/tools') return route.fulfill({ json: { data: tools } })
      if (path === '/api/v1/integrations/mcp/tools/status') {
        writes.push(route.request().postDataJSON())
        return route.fulfill(failMutation ? { status: 500, json: { error: 'Review unavailable' } }
          : { json: { data: { updated: 2 } } })
      }
      return fixture.respond(route)
    })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    page.on('pageerror', error => errors.push(String(error)))
    const open = async path => {
      await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
      await page.locator('h1:visible').first().waitFor()
    }
    const capture = async name => {
      await page.mouse.move(0, 0)
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
        await Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
          .map(a => a.finished.catch(() => {})))
      })
      await page.screenshot({ path: resolve(output, `${width}-${name}.png`) })
      captures.push({ width, name, url: page.url() })
    }
    const assertDanger = async locator => {
      const colors = await locator.evaluate(node => ({ actual: getComputedStyle(node).color,
        token: getComputedStyle(node).getPropertyValue('--danger-text').trim() }))
      const expected = await page.evaluate(token => {
        const node = document.createElement('span')
        node.style.color = token
        document.body.append(node)
        const color = getComputedStyle(node).color
        node.remove()
        return color
      }, colors.token)
      assert.equal(colors.actual, expected)
    }
    try {
      if (process.env.ADMIN_MENU_SUPER_HOME_ONLY === '1') {
        await open('/admin/advanced/super-users')
        await page.locator('.admin-section-links a[href="/admin/advanced/access-rules"]').waitFor()
        await capture('super-users')
        continue
      }
      await open('/admin')
      await page.getByRole('link', { name: 'Advanced', exact: true }).first().waitFor()
      if (!before) {
        const links = await page.locator('a:visible').allTextContents()
        assert.equal(links.findIndex(label => label.trim() === 'Super users'),
          links.findIndex(label => label.trim() === 'Advanced') + 1)
      }
      await capture('menu')
      await page.getByRole('link', { name: 'Advanced', exact: true }).first().click()
      await page.getByText('Read a document', { exact: true }).first().waitFor()
      if (!before) assert.equal(await page.getByRole('button', { name: 'Review selected tools' }).count(), 0)
      await capture('all')
      await page.getByRole('checkbox', { name: 'Select List calendar events for review', exact: true }).check()
      await page.getByRole('button', { name: before ? 'Approve selected (1)' : 'Review selected tools', exact: true }).waitFor()
      await capture('selected')
      if (!before) {
        const review = page.getByRole('button', { name: 'Review selected tools', exact: true })
        await review.click()
        await page.getByRole('dialog', { name: 'Review 1 selected tool', exact: true }).waitFor()
        await capture('review-dialog')
        await page.getByRole('button', { name: 'Cancel', exact: true }).click()
        assert.equal(writes.length, 0)
        await page.getByRole('checkbox', { name: 'Select all shown', exact: true }).check()
        assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 3)
        await review.click()
        await page.getByRole('button', { name: 'Approve selected', exact: true }).click()
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        assert.deepEqual(writes.at(-1), { status: 'active', toolRegistryEntryIds: [tools[2].id, tools[1].id] })
        await page.getByRole('checkbox', { name: 'Select List calendar events for review', exact: true }).check()
        await review.click()
        failMutation = true
        await page.getByRole('button', { name: 'Disable selected', exact: true }).click()
        await page.getByText('Could not update those tools. Try again.', { exact: true }).waitFor()
        await page.getByRole('dialog').getByText('List calendar events', { exact: true }).waitFor()
        failMutation = false
        await page.getByRole('button', { name: 'Disable selected', exact: true }).click()
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        assert.deepEqual(writes.at(-1), { status: 'disabled', toolRegistryEntryIds: [tools[1].id] })
      }
      await open('/admin/advanced/tools')
      await page.getByText('Read a document', { exact: true }).first().waitFor()
      const danger = page.getByRole('tab', { name: 'Danger', exact: true })
      if (await danger.isVisible()) {
        if (!before) await assertDanger(danger)
        await danger.click()
      } else {
        await page.getByRole('button', { name: 'Advanced', exact: true }).click()
        const option = page.getByRole('option', { name: 'Danger', exact: true })
        if (!before) await assertDanger(option)
        await capture('danger-options')
        await option.click()
      }
      await page.getByTestId('team-danger-delete').waitFor()
      if (!before) await assertDanger(width === 390 ? page.getByRole('button', { name: 'Advanced', exact: true }) : danger)
      await capture('danger')
      reads.length = 0
      await page.reload()
      await page.getByTestId('team-danger-delete').waitFor()
      assert.equal(reads.includes('/api/v1/integrations/mcp/tools'), false)
      if (!before) {
        await open('/admin')
        await page.getByRole('link', { name: 'Super users', exact: true }).first().click()
        await page.getByRole('heading', { name: 'Super users', exact: true }).waitFor()
        await capture('super-users')
        await page.locator('.admin-section-links a[href="/admin/advanced/access-rules"]').click()
        await page.getByRole('heading', { name: 'Access rules', exact: true }).waitFor()
        await page.goBack()
        await page.getByRole('heading', { name: 'Super users', exact: true }).waitFor()
        await page.reload()
        await page.getByRole('heading', { name: 'Super users', exact: true }).waitFor()
        superAdmin = false
        await page.reload()
        await page.getByText('Instance super-admin access required', { exact: true }).filter({ visible: true }).first().waitFor()
        assert.equal(await page.getByRole('link', { name: 'Super users', exact: true }).count(), 0)
      }
      assert.deepEqual(errors, [])
      outcomes.push({ width, result: 'passed', writes })
    } catch (error) {
      await capture('failure')
      await writeFile(resolve(output, `${width}-failure.txt`), `${error}\n${errors.join('\n')}\n${await page.locator('body').innerText()}\n${server.output()}`)
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ phase,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(), captures, outcomes,
  }, null, 2))
} finally {
  await browser.close()
  await stopProcess(server)
}
