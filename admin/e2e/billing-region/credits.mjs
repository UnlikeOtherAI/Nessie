import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

// Admin › Credits and billing › Buy credits against a mocked API (credits protocol 2.1.0): a Europe organisation's
// offers in EUR, each reading as about what the payment buys at today's rate, and a checkout refused while no rate
// can be read; a USD organisation's offers exactly as before. Nothing reaches UOA.
const proofDir = process.env.NESSIE_BILLING_REGION_PROOF_DIR ?? join(homedir(), '.nessie/testing/billing-region')
const packageRoot = new URL('../../../packages/billing-statement-protocol/', import.meta.url)
const creditsFixture = JSON.parse(await readFile(new URL('fixtures/billing-credits-v1.example.json', packageRoot)))
const addonsFixture = JSON.parse(await readFile(new URL('fixtures/billing-recurring-addons-v1.example.json', packageRoot)))
const usdCredits = { ...creditsFixture, storefront: { ...creditsFixture.storefront, identifier: 'nessie' },
  subject: { ...creditsFixture.subject, user_id: ids.user, organisation_id: ids.org, team_id: ids.team } }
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
const eurCredits = { ...usdCredits, funding_policy: { ...usdCredits.funding_policy,
  offers: ['10', '25', '50', '100', '1000'].map(eurOffer) } }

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
        if (path === '/api/billing/capability') return data({ canManageBilling: true, canReadStatement: false,
          scope: { organisationId: ids.org, teamId: ids.team, tokenVersion: 7, userId: ids.user } })
        if (path === '/api/billing/credits') return data(region === 'EUROPE' ? eurCredits : usdCredits)
        if (path === '/api/billing/recurring-addons') return data(addonsFixture.recurring_addons)
        if (path === '/api/billing/region') return data({ region, currency: region === 'EUROPE' ? 'EUR' : 'USD',
          suggested_region: region, suggested_currency: region === 'EUROPE' ? 'EUR' : 'USD', can_set: false })
        if (path.startsWith('/api/billing/credits/top-ups/')) {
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
        await page.goto(`${ADMIN_URL}/admin/billing`)
        await page.getByRole('button', { name: 'Buy credits', exact: true }).click()
        const dialog = page.getByRole('dialog')
        if (region === 'EUROPE') {
          for (const [price, credits, usd] of [['10', '11,464', '11.46'], ['50', '57,320', '57.32'],
            ['1000', '1,146,400', '1146.40']]) {
            await dialog.getByText(`€${price}.00 buys ≈${credits} credits (≈ US$${usd})`).waitFor()
          }
          await dialog.getByText(rate.display, { exact: true }).waitFor()
          assert.equal(await dialog.getByText('Price: ', { exact: false }).count(), 0)
          await shot('offers')
          await dialog.getByText('EUR 50', { exact: true }).click()
          await dialog.getByRole('button', { name: 'Pay €50.00', exact: true }).click()
          await dialog.getByText('Today’s exchange rate can’t be read right now, so this top-up can’t start. '
            + 'Try again in a few minutes.', { exact: true }).waitFor()
          assert.deepEqual(checkouts, ['eur_50'])
          await shot('rate-unavailable')
        } else {
          await dialog.getByText('Price: US$20.00 · receive 20,000 credits', { exact: false }).waitFor()
          assert.equal(await dialog.getByText('≈', { exact: false }).count(), 0, 'USD offers are exact')
          assert.equal(await dialog.getByText('today’s rate', { exact: false }).count(), 0)
          await shot('offers')
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        assert.deepEqual(errors, [])
        console.log(`PASS ${viewport.name} ${region === 'EUROPE' ? 'EUR offers at today\'s rate' : 'USD offers unchanged'}`)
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
