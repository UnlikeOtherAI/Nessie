import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const EXECUTOR = '76000000-0000-4000-8000-000000000001'
const POLICY = '76000000-0000-4000-8000-000000000002'
const TRIGGER = '76000000-0000-4000-8000-000000000003'
const output = resolve(homedir(), '.nessie/testing/admin-audit-20261014/machine-attribution')
const server = await startAdmin({ reuseExisting: false }), browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  const widths = process.env.MACHINE_PEOPLE_VIEWPORTS?.split(',').map(Number) ?? [1280, 390]
  for (const width of widths) for (const [key, person] of [['named', 'Žofie Černá 🍵'], ['null', null]]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      timezoneId: 'UTC', reducedMotion: 'reduce' })
    try {
      const writes = [], errors = [], page = await context.newPage(), label = person ?? 'Unknown user'
      let policies = ['preparing', 'suspended'].map((status, index) => ({ id: index ? TRIGGER : POLICY, status,
        suspendedReason: status === 'suspended' ? 'trigger_changed' : null,
        trigger: { id: TRIGGER, name: status === 'suspended' ? 'Paused research' : 'Research tickets' },
        agentName: 'Research assistant', authorName: person, confirmedAt: null, createdAt: '2026-10-15T00:00:00Z',
        activeTickets: 1, viewerCanEnd: true }))
      page.on('pageerror', (error) => errors.push(error.message))
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === `/api/executors/${EXECUTOR}/standing-policies`) return route.fulfill({ json: { data: { policies } } })
        if (path === `/api/standing-policies/${POLICY}/end`) {
          writes.push({ path, body: route.request().postDataJSON() }); policies = policies.filter((row) => row.id !== POLICY)
          return route.fulfill({ json: { data: { ended: true } } })
        }
        return route.fulfill({ json: { data: [] } })
      })
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=machine-attribution&person=${encodeURIComponent(person ?? 'null')}`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      await page.getByText(`set up by ${label}`, { exact: true }).filter({ visible: true }).first().waitFor()
      await page.getByText(`Nothing runs here until ${label} confirms it.`, { exact: true }).filter({ visible: true }).first().waitFor()
      await page.getByText(`The trigger was edited, so it waits until ${label} confirms again.`, { exact: true }).filter({ visible: true }).first().waitFor()
      const content = await page.locator('body').innerText()
      assert.ok(content.includes(`ticket work under ${label}’s standing access`))
      assert.ok(content.includes(`A ticket’s work under ${label}’s standing access`))
      assert.equal(await page.getByRole('link', { name: 'Review checkout' }).getAttribute('href'),
        '/projects/project/board?task=task')
      for (const [button, expected] of [['Watch Research visible', 'watch:visible'], ['Close Research hidden', 'close:hidden']]) {
        await page.getByRole('button', { name: button, exact: true }).click()
        assert.equal(await page.getByLabel('Last session action').innerText(), expected)
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      const explanation = page.getByText(`The trigger was edited, so it waits until ${label} confirms again.`,
        { exact: true }).filter({ visible: true })
      assert.equal(await explanation.evaluate((element) => element.scrollWidth > element.clientWidth), false)
      assert.equal(await explanation.evaluate((element) => {
        const cell = element.closest('td')
        return Boolean(cell && element.getBoundingClientRect().right > cell.getBoundingClientRect().right)
      }), false)
      assert.equal(await explanation.evaluate((element) => element.getBoundingClientRect().right > innerWidth), false)
      const endButton = page.getByRole('button', { name: 'End standing access for Research tickets', exact: true })
        .filter({ visible: true })
      assert.equal(await endButton.evaluate((element) => element.getBoundingClientRect().right > innerWidth), false)
      await page.screenshot({ path: resolve(output, `${width}-${key}-surfaces.png`), fullPage: true, animations: 'disabled' })
      await endButton.click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      assert.ok((await dialog.innerText()).includes(`${label} must set up access`))
      assert.equal((await page.locator('body').innerText()).includes('null'), false)
      assert.equal((await page.locator('body').innerText()).includes('undefined'), false)
      await page.screenshot({ path: resolve(output, `${width}-${key}-confirm.png`), fullPage: true, animations: 'disabled' })
      await dialog.getByRole('button', { name: 'End standing access', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(writes, [{ path: `/api/standing-policies/${POLICY}/end`, body: {} }])
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
  console.log(`Machine attribution existing surfaces passed: ${output}`)
} finally { await browser.close(); await stopProcess(server) }
