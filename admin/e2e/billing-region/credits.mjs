import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

// Admin › Credits and billing › Buy credits and Automatic top-up against a mocked API (credits protocol 2.3.0): a
// Europe organisation's balance, offers and reload options in EUR with no dollar figure, each reading as about the
// credits it buys, today's rate said once in Buy credits, a reload as one sentence with UOA's own threshold value,
// and a checkout refused while no rate can be read; a USD organisation's in exact credits. Nothing reaches UOA.
const proofDir = process.env.NESSIE_BILLING_REGION_PROOF_DIR ?? join(homedir(), '.nessie/testing/billing-region')
const packageRoot = new URL('../../../packages/billing-statement-protocol/', import.meta.url)
const creditsFixture = JSON.parse(await readFile(new URL('fixtures/billing-credits-v1.example.json', packageRoot)))
const addonsFixture = JSON.parse(await readFile(new URL('fixtures/billing-recurring-addons-v1.example.json', packageRoot)))
// Credits protocol 2.3.0 values every view in the region's currency; a USD region's are dollars.
const valuedIn = (credits, currency, symbol, perUnit) => ({ ...credits,
  credit_balance: { ...credits.credit_balance, value: { amount: '29.77', amount_minor: '2977', currency,
    display: `${symbol}29.77`, label: `${symbol}29.77 left` } },
  recent_entries: credits.recent_entries.map((entry, index) => ({ ...entry, value: { amount: `${index + 4}`,
    amount_minor: `${index + 4}00`, currency, display: `${symbol}${index + 4}.00` } })),
  region_rate: { currency, usd_per_unit: perUnit, credits_per_unit: String(Number(perUnit) * 1000),
    source: 'purchase', as_of: '2026-10-12T12:00:00.000Z',
    display: `1 ${currency} ≈ ${(Number(perUnit) * 1000).toLocaleString('en-GB', { maximumFractionDigits: 0 })} credits` } })
const fixtureCredits = { ...creditsFixture, storefront: { ...creditsFixture.storefront, identifier: 'nessie' },
  subject: { ...creditsFixture.subject, user_id: ids.user, organisation_id: ids.org, team_id: ids.team } }
const usdCredits = valuedIn(fixtureCredits, 'USD', 'US$', '1')
const [usdOffer] = usdCredits.funding_policy.offers
const rate = { currency: 'EUR', usd_per_unit: '1.1464', source: 'stripe', as_of: '2026-10-12T12:00:00.000Z',
  display: 'At today’s rate, 1 EUR = 1.1464 USD. Your credits are fixed when you start the payment.' }
const eurOffer = (amount) => {
  const credits = String(Math.floor(Number(amount) * 1146.4))
  const usd = (Number(credits) / 1000).toFixed(2)
  return { ...usdOffer, id: `eur_${amount}`, key: `eur-${amount}`, name: `EUR ${amount}`,
    description: 'Credits for this team, bought in euros.',
    payment_amount: { amount, amount_minor: `${amount}00`, currency: 'EUR', display: `€${amount}.00` },
    credits_received: { credits, display: `${Number(credits).toLocaleString('en-GB')} credits`,
      usd_equivalent: { amount: usd, currency: 'USD', display: `US$${usd}` } },
    credit_rate: rate,
    action: { ...usdOffer.action, label: `Pay €${amount}.00`, request: { ...usdOffer.action.request,
      body: { ...usdOffer.action.request.body, offer_id: `eur_${amount}` } } } }
}
const euros = (amount) => ({ amount, amount_minor: `${amount}00`, currency: 'EUR', display: `€${amount}.00` })
const creditsAt = (amount) => {
  const credits = String(Math.floor(Number(amount) * 1146.4))
  const usd = (Number(credits) / 1000).toFixed(2)
  return { credits, display: `${Number(credits).toLocaleString('en-GB')} credits`,
    usd_equivalent: { amount: usd, currency: 'USD', display: `US$${usd}` } }
}
const reloadRate = { ...rate, display: 'At today’s rate, 1 EUR = 1.1464 USD. Your credits are fixed when each '
  + 'reload is paid.' }
const [usdReload] = usdCredits.automatic_top_up.options
// One reload per refill amount, each below a fifth of its refill, up to four a month.
const eurReload = (amount) => {
  const id = `reload_eur_${amount}`
  const threshold = String(Number(amount) / 5)
  const withId = (action) => ({ ...action, request: { ...action.request,
    body: { ...action.request.body, option_id: id } } })
  return { ...usdReload, selected: amount === '50', description: 'Reloads this team in euros.',
    label: `EUR ${amount} below EUR ${threshold}; EUR ${Number(amount) * 4} monthly cap`,
    threshold: creditsAt(threshold), threshold_value: euros(threshold), refill_offer_id: `eur_${amount}`,
    refill_payment_amount: euros(amount), refill_credits_received: creditsAt(amount), credit_rate: reloadRate,
    monthly_cap: euros(String(Number(amount) * 4)), setup_action: withId(usdReload.setup_action),
    update_action: withId(usdReload.update_action) }
}
const eurCredits = { ...valuedIn(fixtureCredits, 'EUR', '€', '1.1464'),
  funding_policy: { ...usdCredits.funding_policy, offers: ['10', '25', '50', '100', '1000'].map(eurOffer) },
  automatic_top_up: { ...usdCredits.automatic_top_up, threshold: creditsAt('10'), threshold_value: euros('10'),
    refill_offer_id: 'eur_50', monthly_cap: euros('200'), charged_this_month: euros('0'),
    remaining_monthly_cap: euros('200'), options: ['10', '25', '50', '100', '1000'].map(eurReload) } }

const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  await mkdir(proofDir, { recursive: true })
  for (const viewport of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
    for (const region of ['EUROPE', 'US']) {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB' })
      await context.addInitScript(() => { window.localStorage.setItem('nessie.admin.token', 'credits-fixture') })
      const shell = createSidebarMenuFixtures()
      const checkouts = []
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        const data = (value) => route.fulfill({ json: { data: value } })
        if (path === '/api/v1/billing-platform/billing/capability') return data({ canManageBilling: true,
          canReadTeamUsage: false, canReadStatement: false,
          scope: { organisationId: ids.org, teamId: ids.team, tokenVersion: 7, userId: ids.user } })
        if (path === '/api/v1/billing-platform/billing/credits') return data(region === 'EUROPE' ? eurCredits : usdCredits)
        if (path === '/api/v1/billing-platform/billing/recurring-addons') return data(addonsFixture.recurring_addons)
        if (path === '/api/v1/billing-platform/billing/region') return data({ region, currency: region === 'EUROPE' ? 'EUR' : 'USD',
          suggested_region: region, suggested_currency: region === 'EUROPE' ? 'EUR' : 'USD', can_set: false })
        if (path.startsWith('/api/v1/billing-platform/billing/credits/top-ups/')) {
          checkouts.push(path.split('/').pop())
          return route.fulfill({ status: 503, json: { error: { code: 'BILLING_CREDIT_FX_RATE_UNAVAILABLE',
            message: 'no rate' } } })
        }
        return shell.respond(route)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.stack ?? String(error)))
      const name = `${viewport.name}-credits-${region.toLowerCase()}`
      const shot = (step) => page.screenshot({ path: resolve(proofDir, `${name}-${step}.png`), fullPage: true })
      try {
        // A fresh Vite transforms every module on the first load; on a busy machine that outlasts 30 s.
        await page.goto(`${ADMIN_URL}/admin/billing`, { timeout: 300_000 })
        await page.getByTestId('remaining-credits').waitFor()
        if (region === 'EUROPE') {
          // The balance leads in euros, as UOA values it, its credits about what they are; entries keep their value.
          assert.equal(await page.getByTestId('remaining-credits-value').innerText(), '€29.77 left')
          await page.getByTestId('remaining-credits').getByText('(about 34,100 credits)', { exact: true }).waitFor()
          await page.getByText('· −€4.00', { exact: true }).waitFor()
          await page.getByText('· +€5.00', { exact: true }).waitFor()
          // No dollar figure beside a euro balance: neither UOA's credits-to-dollars line nor a rate line.
          assert.equal(await page.getByText(usdCredits.conversion.description, { exact: false }).count(), 0)
          assert.equal(await page.getByTestId('billing-region-rate').count(), 0)
          await shot('balance')
        } else {
          assert.equal(await page.getByTestId('remaining-credits-value').count(), 0, 'No dollar value line')
          assert.equal(await page.getByTestId('billing-region-rate').count(), 0, 'No dollar rate line')
          assert.equal(await page.getByText('US$4.00', { exact: false }).count(), 0, 'No dollar entry values')
          await page.getByText(usdCredits.conversion.description, { exact: true }).waitFor()
          await shot('balance')
        }
        await page.getByRole('button', { name: 'Buy credits', exact: true }).click()
        const dialog = page.getByRole('dialog')
        if (region === 'EUROPE') {
          // Each offer is its price, then about the credits it buys; today's rate is said once, in credits.
          for (const [price, credits] of [['10', '11,500'], ['50', '57,300'], ['1000', '1,150,000']]) {
            await dialog.getByText(`€${price}.00 — about ${credits} credits`, { exact: true }).waitFor()
          }
          await dialog.getByText('Today’s rate: €1 ≈ 1,146 credits', { exact: true }).waitFor()
          assert.equal(await dialog.getByText('US$', { exact: false }).count(), 0, 'No dollar figure beside euros')
          assert.equal(await dialog.getByText(rate.display, { exact: true }).count(), 0)
          await shot('offers')
          await dialog.getByText('€50.00 — about 57,300 credits', { exact: true }).click()
          await dialog.getByRole('button', { name: 'Pay €50.00', exact: true }).click()
          await dialog.getByText('Today’s exchange rate can’t be read right now, so this top-up can’t start. '
            + 'Try again in a few minutes.', { exact: true }).waitFor()
          assert.deepEqual(checkouts, ['eur_50'])
          // Said once, beside the action, and not again as the app's generic toast.
          await page.waitForTimeout(500)
          assert.equal(await page.getByText('Something went wrong', { exact: false }).count(), 0)
          await shot('rate-unavailable')
          // The refused Pay button gave up focus while it was pending, so the dialog is closed with its own button.
          await dialog.getByRole('button', { name: 'Close', exact: true }).click()
          await page.getByRole('button', { name: /^Automatic top-up · / }).click()
          const reload = page.getByRole('dialog', { name: 'Automatic top-up' })
          // Each reload is one sentence in its currency, from UOA's figures; it is on, so this month's charge shows.
          await reload.getByText('When credits fall below €10.00, add €50.00 (about 57,300 credits). At most '
            + '€200.00 a month.', { exact: true }).waitFor()
          await reload.getByText('Charged this month: €0.00', { exact: true }).waitFor()
          assert.equal(await reload.getByText(reloadRate.display, { exact: true }).count(), 0, 'The rate is said once')
          assert.equal(await reload.getByText('US$', { exact: false }).count(), 0)
          await shot('reload')
          await reload.getByText('When credits fall below €20.00, add €100.00 (about 115,000 credits). At most '
            + '€400.00 a month.', { exact: true }).click()
          await reload.getByRole('button', { name: usdReload.update_action.label, exact: true }).waitFor()
          await shot('reload-chosen')
        } else {
          await dialog.getByText('US$20.00 — 20,000 credits', { exact: true }).waitFor()
          assert.equal(await dialog.getByText('≈', { exact: false }).count(), 0, 'USD offers are exact')
          assert.equal(await dialog.getByText('Today’s rate', { exact: false }).count(), 0)
          await shot('offers')
          await page.keyboard.press('Escape')
          await page.getByRole('button', { name: /^Automatic top-up · / }).click()
          const reload = page.getByRole('dialog', { name: 'Automatic top-up' })
          await reload.getByText('When credits fall below 5,000, add US$20.00 (20,000 credits). At most US$100.00 '
            + 'a month.', { exact: true }).waitFor()
          assert.equal(await reload.getByText('about', { exact: false }).count(), 0, 'USD reloads are exact')
          assert.equal(await reload.getByText('today’s rate', { exact: false }).count(), 0)
          await shot('reload')
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        assert.deepEqual(errors, [])
        console.log(`PASS ${viewport.name} ${region === 'EUROPE' ? 'EUR offers and reloads at today\'s rate'
          : 'USD offers and reloads unchanged'}`)
      } catch (error) {
        await writeFile(resolve(proofDir, `${name}-diagnostic.txt`),
          `${page.url()}\n${checkouts.join('\n')}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`)
        throw error
      } finally { await context.close() }
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
