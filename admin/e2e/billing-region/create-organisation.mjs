import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

// Creating an organisation sets its billing region (docs/standards/customer-billing.md, "Billing region") against
// a mocked API: the region is prefilled from the country /api/auth/me saw (CZ, so Europe, although the browser's
// time zone is Tokyo), set as the new owner right after the switch, and, when UOA refuses the set, the person
// lands on Credits and billing, which asks for the region under an alert. Nothing reaches UOA.
const proofDir = process.env.NESSIE_BILLING_REGION_PROOF_DIR ?? join(homedir(), '.nessie/testing/billing-region')
const packageRoot = new URL('../../../packages/billing-statement-protocol/', import.meta.url)
const creditsFixture = JSON.parse(await readFile(new URL('fixtures/billing-credits-v1.example.json', packageRoot)))
const statement = JSON.parse(await readFile(new URL('fixtures/billing-statement-v2.example.json', packageRoot)))
const addonsFixture = JSON.parse(await readFile(new URL('fixtures/billing-recurring-addons-v1.example.json', packageRoot)))
const firstCreated = { externalOrgId: 'uoa-org-acme', externalTeamId: 'uoa-team-acme' }
const firstOrg = { org: '33333333-3333-4333-8333-000000000500', team: '33333333-3333-4333-8333-000000000501',
  project: '33333333-3333-4333-8333-000000000502' }
const expiry = Math.floor(Date.now() / 1000) + 3600
const jwt = (team) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ exp: expiry,
  team })).toString('base64url')}.fixture`
const credits = (org) => ({ ...creditsFixture, storefront: { ...creditsFixture.storefront, identifier: 'nessie' },
  subject: { ...creditsFixture.subject, user_id: ids.user, organisation_id: org.org, team_id: org.team } })

const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  await mkdir(proofDir, { recursive: true })
  for (const viewport of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
    for (const refused of [false, true]) {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB',
        timezoneId: 'Asia/Tokyo' })
      await context.addInitScript(() => { window.localStorage.setItem('nessie.admin.token', 'region-fixture') })
      let created = firstCreated
      let newOrg = firstOrg
      let ownerToken = jwt(newOrg.team)
      const owner = (request) => request.headers().authorization === `Bearer ${ownerToken}`
      // A UOA session in the fixture organisation until the switch, and in the new one after it.
      let switched = false
      let statementUnavailable = refused
      let account
      const uoaSession = () => ({ ...account, detectedCountry: 'CZ',
        auth: { ...account.auth, providerId: 'uoa', providerType: 'uoa' },
        ...(switched ? { context: { ...account.context, organizationId: newOrg.org, projectId: newOrg.project,
          teamId: newOrg.team } } : {}) })
      const shell = createSidebarMenuFixtures({ session: (fixture) => { account = fixture; return uoaSession() } })
      const steps = []
      // A new organisation has no invoice billing country, so UOA's US default names no source.
      let region = { region: null, currency: null, suggested_region: 'US', suggested_currency: 'USD',
        suggested_from: null, can_set: true }
      await context.route('**/api/**', async (route) => {
        const request = route.request()
        const path = new URL(request.url()).pathname
        const method = request.method()
        const data = (value, status = 200) => route.fulfill({ status, json: { data: value } })
        if (path === '/api/auth/providers') return data([{ providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI',
          enabled: true, autoRedirect: false }])
        if (path === '/api/teams/slug-available') return data({ available: true, slug: 'acme-europe' })
        if (path === '/api/teams/organizations') {
          const { idempotencyKey, ...body } = request.postDataJSON()
          assert.ok(idempotencyKey)
          // The region is not UOA's create field: it is set afterwards, as the new owner.
          if (steps.some((step) => step.startsWith('create '))) {
            created = { externalOrgId: 'uoa-org-second', externalTeamId: 'uoa-team-second' }
            newOrg = { org: '33333333-3333-4333-8333-000000000600', team: '33333333-3333-4333-8333-000000000601',
              project: '33333333-3333-4333-8333-000000000602' }
            ownerToken = jwt(newOrg.team)
            region = { ...region, region: null, currency: null, can_set: true }
          }
          steps.push(`create ${JSON.stringify(body)}`)
          return data(created)
        }
        if (path === '/api/auth/uoa/team') {
          steps.push(`switch ${JSON.stringify(request.postDataJSON())}`)
          switched = true
          return data({ token: ownerToken, me: uoaSession() })
        }
        if (path === '/api/billing/region' && method === 'POST') {
          const body = request.postDataJSON()
          steps.push(`region ${body.region} ${owner(request) ? 'as the new owner' : 'with the old bearer'}`)
          if (refused && region.region === null && steps.filter((step) => step.startsWith('region')).length === 1) {
            return route.fulfill({ status: 503, json: { error: { code: 'BILLING_UNAVAILABLE', message: 'down' } } })
          }
          region = { ...region, region: body.region, currency: { UK: 'GBP', US: 'USD', EUROPE: 'EUR' }[body.region],
            can_set: false }
          return data(region)
        }
        if (path === '/api/billing/region') return data(region)
        if (path === '/api/hosts/address') {
          steps.push('land')
          return data({ url: null })
        }
        if (path === '/api/billing/capability' && owner(request)) return data({ canManageBilling: true,
          canReadStatement: true, scope: { organisationId: newOrg.org, teamId: newOrg.team, tokenVersion: 3,
            userId: ids.user } })
        if (path === '/api/billing/credits') return data(credits(newOrg))
        if (path === '/api/billing/statement' && owner(request) && statementUnavailable) {
          return route.fulfill({ status: 503, json: { error: { code: 'BILLING_UNAVAILABLE', message: 'Statement unavailable' } } })
        }
        if (path === '/api/billing/statement' && owner(request)) return data({ ...statement,
          subscription: null, plan: { ...statement.plan, usage_payment_mode: refused ? 'pay_as_you_go' : 'prepaid', monthly_subscription: {
            amount: '2.99', amount_minor: '299', currency: 'EUR', display: '€2.99',
            charge_basis: 'per_seat', seat_policy: 'automatic', seat_timing: 'prorated', amount_role: 'per_seat_unit',
          } }, actions: statement.actions.map((action) => ({ ...action, enabled: true, disabled_reason: null })) })
        if (path === '/api/billing/actions/upgrade' && owner(request)) {
          steps.push('checkout as the new owner')
          return route.fulfill({ status: 503, json: { error: { code: 'BILLING_UNAVAILABLE', message: 'Payment unavailable' } } })
        }
        if (path === '/api/billing/recurring-addons') return data(addonsFixture.recurring_addons)
        return shell.respond(route)
      })
      const page = await context.newPage()
      const errors = []
      const diagnostics = []
      const pending = new Set()
      page.on('pageerror', (error) => errors.push(error.stack ?? String(error)))
      page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') diagnostics.push(message.text())
      })
      page.on('request', (request) => pending.add(request))
      page.on('requestfinished', (request) => pending.delete(request))
      page.on('requestfailed', (request) => {
        pending.delete(request)
        diagnostics.push(`${new URL(request.url()).pathname}: ${request.failure()?.errorText}`)
      })
      const name = `${viewport.name}-${refused ? 'refused' : 'created'}`
      const until = async (check, what) => {
        for (let tries = 0; tries < 300 && !check(); tries += 1) await page.waitForTimeout(100)
        assert.ok(check(), `Timed out waiting for ${what}`)
      }
      const shot = (step) => page.screenshot({ path: resolve(proofDir, `${name}-${step}.png`), fullPage: true })
      try {
        // A fresh Vite transforms every module on the first load; on a busy machine that outlasts 30 s.
        await page.goto(`${ADMIN_URL}/channels`, { timeout: 300_000 })
        // A wide landing opens the first channel; a menu opened before that move would close with it.
        await page.waitForURL(viewport.width < 768 ? (url) => url.pathname === '/channels'
          : (url) => /^\/channels\/[^/]+$/u.test(url.pathname))
        await page.getByRole('button', { name: 'Switch team', exact: true }).filter({ visible: true }).click()
        await page.getByRole('menu', { name: 'Teams', exact: true })
          .getByRole('button', { name: 'Add team', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Create an organisation' })
        await dialog.getByPlaceholder('e.g. Acme Ltd').fill('Acme Europe')
        const europe = dialog.getByRole('radio', { name: 'Europe · EUR' })
        assert.equal(await europe.isChecked(), true, 'The country the API saw prefills Europe over the browser\'s')
        await dialog.getByText('Prices and charges will be in EUR. This can’t be changed later.', { exact: true })
          .waitFor()
        await dialog.getByText('United Kingdom · GBP', { exact: true }).click()
        await dialog.getByText('Prices and charges will be in GBP. This can’t be changed later.', { exact: true })
          .waitFor()
        await dialog.getByText('Europe · EUR', { exact: true }).click()
        assert.equal(await europe.isChecked(), true)
        await shot('form')
        await dialog.getByRole('button', { name: 'Create organisation', exact: true }).click()
        if (!refused) {
          // The switch remounts the shell under the dialog, so the landing is the flow's own last step.
          await until(() => steps.includes('land'), 'the landing in the new team')
          await page.waitForURL((url) => url.pathname === '/admin/billing')
          assert.deepEqual(steps, [
            'create {"name":"Acme Europe","slug":"acme-europe"}',
            `switch ${JSON.stringify({ organizationId: created.externalOrgId, teamId: created.externalTeamId })}`,
            'region EUROPE as the new owner',
            'land',
          ])
        } else {
          await page.waitForURL((url) => url.pathname === '/admin/billing' && !url.search.includes('billing_region'))
          assert.deepEqual(steps.slice(2), ['region EUROPE as the new owner', 'land'])
          const alert = page.getByRole('alert').filter({ hasText: 'Choose the billing region' })
          await alert.getByText('The organisation was created, but its billing region couldn’t be set. Choose it '
            + 'below.', { exact: true }).waitFor()
          const choice = page.getByRole('button', { name: 'Bill in euros (EUR)', exact: true })
          assert.match(await choice.getAttribute('class'), /admin-button-primary/, 'The billing page leads with it')
          // The region comes first, ahead of the credits.
          const regionTop = await page.getByRole('heading', { name: 'Billing region' }).boundingBox()
          const creditsTop = await page.getByTestId('uoa-billing-credits').boundingBox()
          assert.ok(regionTop && creditsTop && regionTop.y < creditsTop.y, 'The region section leads the page')
          await shot('unset')
          await choice.click()
          await page.getByTestId('billing-region-currency').getByText('Billed in EUR', { exact: true }).waitFor()
          assert.equal(await alert.count(), 0, 'The alert goes once the region is chosen')
          assert.deepEqual(steps.slice(-1), ['region EUROPE as the new owner'])
          const unavailable = page.getByTestId('billing-setup-unavailable')
          await unavailable.waitFor()
          await shot('statement-unavailable')
          statementUnavailable = false
          await unavailable.getByRole('button', { name: 'Retry' }).click()
        }
        const setup = page.getByRole('dialog', { name: 'Register a card for your organisation' })
        await setup.getByText(/Each seat costs €2.99 per month, including yours/).waitFor()
        assert.equal(await setup.getByText('You can buy AI credits separately and track their use here.').count(), refused ? 0 : 1)
        await shot('register-card')
        await setup.getByRole('button', { name: 'Register card with Stripe' }).click()
        await until(() => steps.includes('checkout as the new owner'), 'the new owner’s checkout request')
        await setup.getByRole('alert').waitFor()
        // Dismissal belongs to this organisation. A second creation must open its own payment setup.
        await setup.getByRole('button', { name: 'Close', exact: true }).click()
        await setup.waitFor({ state: 'hidden' })
        if (viewport.width < 768) {
          await page.getByRole('button', { name: 'Channels', exact: true }).filter({ visible: true }).click()
          await page.waitForURL((url) => url.pathname === '/channels')
        }
        await page.getByRole('button', { name: 'Switch team', exact: true }).filter({ visible: true }).click()
        await page.getByRole('menu', { name: 'Teams', exact: true })
          .getByRole('button', { name: 'Add team', exact: true }).click()
        await dialog.getByPlaceholder('e.g. Acme Ltd').fill('Acme Second')
        await dialog.getByRole('button', { name: 'Create organisation', exact: true }).click()
        await until(() => steps.filter((step) => step === 'land').length === 2, 'the second organisation landing')
        await setup.getByText(/Each seat costs €2.99 per month, including yours/).waitFor()
        await shot('second-register-card')
        const checkouts = steps.filter((step) => step === 'checkout as the new owner').length
        await setup.getByRole('button', { name: 'Register card with Stripe' }).click()
        await until(() => steps.filter((step) => step === 'checkout as the new owner').length === checkouts + 1,
          'checkout authorised by the second organisation')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        assert.deepEqual(errors, [])
        console.log(`PASS ${viewport.name} ${refused ? 'refused set lands on Credits and billing' : 'created and set'}`)
      } catch (error) {
        await writeFile(resolve(proofDir, `${name}-document.html`), await page.content())
        await writeFile(resolve(proofDir, `${name}-diagnostic.txt`),
          `${page.url()}\n${steps.join('\n')}\n${await page.locator('body').innerText()}\n${errors.join('\n')}\n`
          + `${diagnostics.join('\n')}\nPending: ${[...pending].map((request) => new URL(request.url()).pathname).join('\n')}`)
        throw error
      } finally { await context.close() }
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
