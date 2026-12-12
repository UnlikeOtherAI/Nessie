import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

// One reminder in Alerts while access continues, one page in place of the work once it is held,
// and neither when the check itself fails. No state opens a dialog, and none submits a payment.
const output = process.env.BILLING_PAYMENT_GATE_PROOF_DIR ?? join(homedir(), '.nessie/testing/billing-payment-gate')
await mkdir(output, { recursive: true })
const subject = { product: 'nessie', organisation_id: ids.org, team_id: ids.team, user_id: ids.user }
const FINANCIAL = /card|expired|declined|payment|invoice|seat/i
const states = [
  { name: 'trial', manager: true, allowed: true, status: 'transition', reason: 'setup_required',
    title: 'Your free trial ends on', body: 'Add a payment method before then to keep using Nessie.',
    extra: 'AI agents and cloud browsers also need credits, which you add on the same page.', action: 'Set up billing', dismiss: true },
  { name: 'card-expired', manager: true, allowed: true, status: 'renewal_grace', reason: 'card_expired', credits: true,
    title: 'Your card has expired', body: 'to keep Nessie running for your team.', action: 'Update payment method' },
  { name: 'bank-confirmation', manager: true, allowed: true, status: 'renewal_grace', reason: 'payment_action_required',
    credits: true, title: 'Your bank needs you to approve a payment', body: 'Approve it by', action: 'Approve payment' },
  { name: 'credits', manager: true, allowed: true, status: 'paid', reason: null,
    title: 'Your organisation is out of credits', body: 'AI agents and cloud browsers are off until you add credits. Everything else still works.',
    action: 'Add credits', dismiss: true },
  { name: 'paused', manager: true, allowed: false, status: 'payment_required', reason: 'payment_required',
    title: 'Nessie is paused', body: 'Your subscription is unpaid. Pay to bring Nessie back for your team.', action: 'Go to billing' },
  { name: 'trial-ended', manager: true, allowed: false, status: 'payment_required', reason: 'transition_ended',
    title: 'Your free trial has ended', body: 'Add a payment method to start using Nessie again.', action: 'Set up billing' },
  { name: 'app-store', manager: true, allowed: false, status: 'payment_required', reason: 'transition_ended', appStore: true,
    title: 'Your free trial has ended', body: 'You can’t pay in this app. To keep using Nessie, open it in a web browser and pay there. Your team’s work is saved.',
    action: 'View billing' },
  { name: 'member-paused', manager: false, allowed: false, status: 'payment_required',
    title: 'Nessie is paused', body: 'Ask an organisation owner or admin to restore access. Your work is saved.' },
  { name: 'member-deadline', manager: false, allowed: true, status: 'renewal_grace', credits: true,
    title: 'Nessie could stop working for your team on', body: 'Ask an organisation owner or admin to keep it running.', dismiss: true },
  { name: 'member-credits', manager: false, allowed: true, status: 'paid',
    title: 'Your organisation is out of credits', body: 'Ask an organisation owner or admin to add credits.', dismiss: true, credit: true },
  { name: 'member-trial', manager: false, allowed: true, status: 'transition', credits: true, quiet: true },
  { name: 'check-failed', manager: true, allowed: true, status: 'paid', credits: true, quiet: true, outage: true },
]
const appStoreTrial = { ...states[0], name: 'app-store-trial', extra: null,
  body: 'You can’t pay in this app. To keep using Nessie, open it in a web browser and pay there.', action: 'View billing' }
const viewports = [
  { name: 'ios', width: 390, height: 844,
    states: [appStoreTrial, { ...appStoreTrial, name: 'app-store-trial-focus', focus: true }] },
  { name: 'desktop', width: 1280, height: 900, states },
  { name: 'phone', width: 390, height: 844, states },
]
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const { name: device, states: cases, ...viewport } of viewports) {
    for (const state of cases) {
      const context = await browser.newContext({ viewport, locale: 'en-GB', hasTouch: viewport.width < 1024 })
      await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'payment-gate-fixture'))
      if (state.appStore) await context.addInitScript(() => { window.__nessieAppStore = true })
      if (device === 'ios') await context.addInitScript(() => {
        window.ReactNativeWebView = { postMessage: () => {} }
        window.__nessieNativeShell = { platform: 'ios', formFactor: 'phone' }
      })
      const shell = createSidebarMenuFixtures({ session: me => ({ ...me,
        auth: { ...me.auth, providerId: 'uoa', providerType: 'uoa' },
        user: { ...me.user, preferences: { ...me.user.preferences, focusModeEnabled: state.focus === true } },
      }) })
      let recovered = false, unavailable = state.outage === true, writes = 0
      const tomorrow = new Date(Date.now() + 86400_000)
      tomorrow.setUTCHours(15, 12, 0, 0)
      const deadline = tomorrow.toISOString()
      await context.route('**/api/**', async route => {
        const request = route.request(), path = new URL(request.url()).pathname
        if (path.startsWith('/api/v1/billing-platform/billing/') && request.method() !== 'GET') writes += 1
        if (path === '/api/v1/billing-platform/billing/access') {
          if (unavailable) return route.fulfill({ status: 502, json: { error: { code: 'UOA_BILLING_UPSTREAM_REJECTED' } } })
          return route.fulfill({ json: { data: { schema_version: 1, generated_at: new Date().toISOString(), subject,
            can_manage_billing: state.manager,
            access: { allowed: recovered || state.allowed, status: recovered ? 'paid' : state.status,
              deadline: !recovered && ['transition', 'renewal_grace'].includes(state.status) ? deadline : null },
            consumables: { available: recovered || state.credits === true },
            ...(state.manager ? { manager_reason: recovered ? null : state.reason } : {}),
          } } })
        }
        if (path === '/api/v1/messaging/alerts') {
          const overlapping = state.reason === 'card_expired' || state.reason === 'payment_action_required'
          const current = {
            id: '33333333-3333-4333-8333-000000000901', kind: 'billing_attention',
            billingAttention: state.reason, readAt: null, createdAt: new Date().toISOString(),
          }
          const other = { ...current, id: '33333333-3333-4333-8333-000000000902', billingAttention: 'low_credits' }
          const data = overlapping ? [current, other] : []
          return route.fulfill({ json: { data, meta: { total: data.length,
            hasMore: false, nextCursor: null, prevCursor: null } } })
        }
        return shell.respond(route)
      })
      const page = await context.newPage(), errors = []
      page.on('pageerror', error => errors.push(String(error)))
      const work = page.locator('[data-phone-navigation-viewport]')
      const banner = page.locator('[data-testid="billing-access-notice"]:visible')
      const hold = page.getByTestId('billing-access-hold')
      const shot = name => page.screenshot({ path: resolve(output, `${device}-${state.name}${name}.png`) })
      const billing = page.getByRole('heading', { name: 'Credits and billing', exact: true })
      const alertsUrl = `${ADMIN_URL}/alerts`
      try {
        await page.goto(`${ADMIN_URL}/channels`, { timeout: 300_000 })
        if (state.quiet) {
          await page.goto(alertsUrl)
          await work.waitFor()
          await page.waitForTimeout(300)
          assert.equal(await banner.count() + await hold.count(), 0,
            state.outage ? 'A check that fails pauses nothing and warns nobody' : 'A member sees nothing during the free trial')
          await shot('')
          await page.reload()
          await work.waitFor()
          assert.equal(await banner.count() + await hold.count(), 0)
        } else if (state.allowed) {
          await work.waitFor()
          assert.equal(await banner.count(), 0, 'The sidebar has no separate billing card')
          if (device === 'desktop') {
            await page.locator('button[title="Alerts"]').click()
            const bellMenu = page.getByRole('menu', { name: 'Alerts', exact: true })
            await bellMenu.getByText(state.title, { exact: false }).waitFor()
            await bellMenu.getByRole('button', { name: 'Show all', exact: true }).click()
          } else {
            if (device === 'ios') {
              await page.waitForFunction(() => typeof window.__nessieToggleAccountMenu === 'function')
              await page.evaluate(() => window.__nessieToggleAccountMenu())
            } else {
              await page.getByRole('button', { name: 'Account menu', exact: true }).click()
            }
            await page.getByRole('link', { name: /^Alerts/ }).click()
          }
          await banner.getByText(state.title, { exact: false }).waitFor()
          await banner.getByText(state.body, { exact: false }).waitFor()
          if (state.extra) await banner.getByText(state.extra, { exact: false }).waitFor()
          await work.waitFor()
          assert.equal(await hold.count(), 0, 'Work continues beside a reminder')
          assert.equal(await banner.count(), 1, 'Alerts shows one current billing reminder')
          if (state.reason === 'card_expired' || state.reason === 'payment_action_required') {
            const list = page.getByRole('list', { name: 'Alerts', exact: true })
            await list.getByRole('button', { name: /credits.*low/i }).waitFor()
            assert.equal(await list.locator('li').count(), 2, 'The matching stored alert is merged into the reminder')
          }
          assert.equal(await banner.getByRole('button', { name: 'Dismiss', exact: true }).count(), Number(state.dismiss === true),
            'A payment deadline stays in front of the person who can meet it')
          if (!state.manager) {
            assert.equal(await banner.getByRole('button').count(), 1, 'A member is offered no billing action')
            if (!state.credit) assert.doesNotMatch(await banner.innerText(), FINANCIAL)
          }
          if (state.focus) await page.locator('.admin-frame.focus-mode').waitFor()
          await shot('')
          if (state.manager) {
            await banner.getByRole('button', { name: state.action, exact: true }).click()
            await billing.waitFor()
            assert.equal(await banner.getByRole('button', { name: state.action, exact: true }).count(), 0,
              'The billing page does not offer a way to itself')
            if (state.dismiss) await page.goto(alertsUrl)
          }
          if (state.dismiss) {
            await banner.getByRole('button', { name: 'Dismiss', exact: true }).click()
            await banner.waitFor({ state: 'hidden' })
            await page.reload()
            await page.waitForTimeout(500)
            assert.equal(await banner.count(), 0, 'A dismissed reminder stays dismissed until its news changes')
          }
          // A check that fails on the next visit pauses nothing either.
          unavailable = true
          await page.reload()
          await page.waitForTimeout(500)
          assert.equal(await hold.count(), 0)
        } else {
          await hold.getByRole('heading', { name: state.title, exact: true }).waitFor()
          await hold.getByText(state.body, { exact: false }).waitFor()
          assert.equal(await work.count(), 0, 'Held access shows no work')
          assert.equal(await banner.count(), 0, 'The page carries the hold; a second notice would repeat it')
          await hold.getByRole('button', { name: 'Sign out', exact: true }).waitFor()
          const area = await hold.boundingBox()
          const heading = await hold.getByRole('heading', { name: state.title, exact: true }).boundingBox()
          assert.ok(area.x + area.width >= viewport.width - 2
            && Math.abs(heading.x + heading.width / 2 - (area.x + area.width / 2)) <= 2,
          'The hold page fills the content area and centres its message')
          if (!state.manager) assert.doesNotMatch(await hold.innerText(), FINANCIAL)
          await shot('')
          if (state.manager) {
            await hold.getByRole('button', { name: state.action, exact: true }).click()
            await billing.waitFor()
            await banner.getByText(state.title, { exact: false }).waitFor()
            await shot('-billing')
            recovered = true
            await page.reload()
            await billing.waitFor()
            await banner.waitFor({ state: 'detached' })
          } else {
            // A failed check after UOA's refusal changes nothing; its next answer does.
            unavailable = true
            await hold.getByRole('button', { name: 'Check again', exact: true }).click()
            await page.waitForTimeout(500)
            await hold.getByRole('heading', { name: state.title, exact: true }).waitFor()
            unavailable = false; recovered = true
            await hold.getByRole('button', { name: 'Check again', exact: true }).click()
            await work.waitFor()
            assert.equal(await hold.count(), 0)
          }
        }
        assert.equal(await page.getByRole('dialog').count(), 0, 'No access state interrupts with a dialog')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        assert.equal(writes, 0, 'A reminder, retry or reload never submits a payment')
        assert.deepEqual(errors, [])
        console.log(`PASS ${device} ${state.name}`)
      } catch (error) {
        console.error({ state: state.name, viewport: device, url: page.url(), errors,
          text: (await page.locator('body').innerText()).slice(0, 2500) })
        throw error
      } finally { await context.close() }
    }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
