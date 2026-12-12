import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fixtureContext } from '../billing-recovery/fixture.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyActionFlows } from './actions.mjs'

const before = process.argv.includes('--before')
const output = process.env.BILLING_MODE_PROOF_DIR
assert.ok(output, 'Set BILLING_MODE_PROOF_DIR outside the worktree')
await mkdir(output, { recursive: true })
const bind = (value, revision) => {
  if (!value || typeof value !== 'object') return
  if (value.request?.body) value.request.body.billing_context = `${revision}:${value.request.path}`
  for (const child of Object.values(value)) bind(child, revision)
}
const report = []
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const [device, width] of [['desktop', 1280], ['phone', 390]]) {
    const fixture = await fixtureContext(browser, { width, touch: width < 500, native: true })
    const { context, page, state } = fixture
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    bind(state.credits, 'display-A')
    let stale = true
    const posts = []
    await context.route('**/api/v1/billing-platform/billing/credits/top-ups/*', async (route) => {
      posts.push(route.request().postDataJSON())
      if (stale) {
        bind(state.credits, 'display-B')
        return route.fulfill({ status: 409, json: { error: {
          code: 'BILLING_CONTEXT_STALE', message: 'Refresh billing details before trying this action again.',
        } } })
      }
      return route.fulfill({ json: { data: { purchase_id: 'synthetic-mode-purchase',
        redirect_url: 'https://checkout.stripe.com/c/pay/synthetic-billing-test' } } })
    })
    try {
      await page.goto(`${ADMIN_URL}/admin/billing`, { timeout: 300_000 })
      await page.getByTestId('remaining-credits').waitFor()
      await page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Koupit 10 000 kreditů', exact: true }).click()
      const copy = before ? 'Něco se pokazilo. Zkuste to znovu.'
        : 'Tyto možnosti platby už nejsou platné. Zkontrolujte aktualizované možnosti a zkuste to znovu.'
      await dialog.getByText(copy, { exact: true }).waitFor()
      await page.screenshot({ path: resolve(output, `billing-${device}-stale-action.png`), fullPage: true })
      if (!before) {
        assert.equal(posts[0].billing_context, 'display-A:/billing/v1/credits/top-up-checkout')
        await page.waitForTimeout(500)
        assert.equal(posts.length, 1, 'a refusal and display refresh must never retry money')
        assert.ok(state.reads > 1, 'stale actions refresh their displayed offers')
        stale = false
        await dialog.getByRole('button', { name: 'Zkontrolovat aktuální možnosti', exact: true }).click()
        await page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
        await dialog.getByRole('button', { name: 'Koupit 10 000 kreditů', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        assert.equal(posts[1].billing_context, 'display-B:/billing/v1/credits/top-up-checkout')
        assert.equal(await page.evaluate(() => localStorage.getItem('nessie.admin.token')), 'synthetic-billing-ux')
        assert.deepEqual(errors, [])
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      }
      report.push({ device, case: 'stale action, session retained, display refresh, deliberate new click',
        status: before ? 'captured' : 'passed' })
    } catch (error) {
      await writeFile(resolve(output, `failure-${device}.txt`), await page.locator('body').innerText())
      throw error
    } finally { await context.close() }
  }
  await verifyActionFlows({ browser, before, output, report })
} finally {
  await browser?.close()
  await stopProcess(server)
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2))
}
console.log(JSON.stringify(report))
