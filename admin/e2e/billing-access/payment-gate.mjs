import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const output = process.env.BILLING_PAYMENT_GATE_PROOF_DIR ?? join(homedir(), '.nessie/testing/billing-payment-gate')
await mkdir(output, { recursive: true })
const subject = { product: 'nessie', organisation_id: ids.org, team_id: ids.team, user_id: ids.user }
const states = [
  { name: 'transition', manager: true, allowed: true, status: 'transition', reason: 'setup_required',
    message: 'Your current members have a 14-day seat allowance.' },
  { name: 'renewal', manager: true, allowed: true, status: 'renewal_grace', reason: 'card_expired',
    message: 'The card used for the seat renewal had expired.' },
  { name: 'held', manager: true, allowed: false, status: 'payment_required', reason: 'payment_required',
    message: 'Seat access is paused until payment is confirmed.' },
  { name: 'credits', manager: true, allowed: true, status: 'paid', reason: null,
    message: 'Platform-funded AI, browser sessions and other consumables need prepaid credits.' },
  { name: 'employee', manager: false, allowed: false, status: 'payment_required',
    message: 'Please contact your organisation administrator to restore access.' },
  { name: 'team-admin', manager: false, allowed: false, status: 'payment_required',
    message: 'Please contact your organisation administrator to restore access.' },
]
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const viewport of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
    for (const state of states) {
      const context = await browser.newContext({ viewport, locale: 'en-GB', hasTouch: viewport.width < 1024 })
      await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'payment-gate-fixture'))
      const shell = createSidebarMenuFixtures({ session: me => ({ ...me,
        auth: { ...me.auth, providerId: 'uoa', providerType: 'uoa' } }) })
      let recovered = false, unavailable = false, writes = 0
      const deadline = new Date(Date.now() + 86400_000).toISOString()
      await context.route('**/api/**', async route => {
        const request = route.request(), path = new URL(request.url()).pathname
        if (path.startsWith('/api/billing/') && request.method() !== 'GET') writes += 1
        if (path === '/api/billing/access') {
          if (unavailable) return route.fulfill({ status: 503, json: { error: { code: 'BILLING_ACCESS_UNAVAILABLE' } } })
          return route.fulfill({ json: { data: { schema_version: 1, generated_at: new Date().toISOString(), subject,
            can_manage_billing: state.manager,
            access: { allowed: recovered || state.allowed, status: recovered ? 'paid' : state.status,
              deadline: !recovered && ['transition', 'renewal_grace'].includes(state.status) ? deadline : null },
            consumables: { available: recovered },
            ...(state.manager ? { manager_reason: recovered ? null : state.reason } : {}),
          } } })
        }
        return shell.respond(route)
      })
      const page = await context.newPage(), errors = []
      page.on('pageerror', error => errors.push(String(error)))
      try {
        await page.goto(`${ADMIN_URL}/channels`, { timeout: 300_000 })
        const dialog = page.getByRole('dialog', { name: 'Access needs attention' })
        await dialog.getByText(state.message, { exact: false }).waitFor()
        assert.equal(await dialog.getByRole('button', { name: 'Open Credits and billing', exact: true }).count(), Number(state.manager))
        if (!state.manager) assert.doesNotMatch(await dialog.innerText(), /card|expired|declined|payment|credits/i)
        if (!state.allowed) assert.equal(await page.locator('[data-phone-navigation-viewport]').count(), 0)
        await page.screenshot({ path: resolve(output, `${viewport.name}-${state.name}-dialog.png`) })
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'hidden' })
        const banner = page.getByRole('status').filter({ hasText: state.message })
        await banner.waitFor()
        await page.screenshot({ path: resolve(output, `${viewport.name}-${state.name}-banner.png`) })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        // The next login/entry must not inherit dismissal from a previous document.
        await page.reload()
        await dialog.waitFor()
        await page.keyboard.press('Escape')
        unavailable = true
        await banner.getByRole('button', { name: 'Check again', exact: true }).click()
        await dialog.getByText('Access could not be checked. Try again.', { exact: true }).waitFor()
        unavailable = false; recovered = true
        await dialog.getByRole('button', { name: 'Check again', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        await page.locator('[data-phone-navigation-viewport]').waitFor()
        assert.equal(writes, 0, 'A notice, retry or reload never submits a payment')
        assert.deepEqual(errors, [])
        console.log(`PASS ${viewport.name} ${state.name}: dialog, banner, entry, outage and paid recovery`)
      } catch (error) {
        console.error({ state: state.name, viewport: viewport.name, url: page.url(), errors,
          text: (await page.locator('body').innerText()).slice(0, 2500) })
        throw error
      } finally { await context.close() }
    }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
