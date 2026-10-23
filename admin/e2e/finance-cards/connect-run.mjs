import assert from 'node:assert/strict'

import { ADMIN_URL } from '../navigation/lib/config.mjs'

/**
 * Connecting an app that signs in with its own client
 * (docs/plans/2026-10-05-finance-agent/ui.md §5).
 *
 * What it pins: a person's own API app is asked for with the value to
 * register beside it, and its secret is sent once and is nowhere in the page
 * afterwards; a failure a person can fix is said in words with the action
 * that fixes it, and any other failure keeps its raw code in the fold; and a
 * sign-in that authorised several organisations asks which.
 */

const PAGE = `${ADMIN_URL}/e2e/finance-cards/connect.html`
const REDIRECT_URI = 'https://api.nessie.works/api/mcp/oauth/callback'
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()
const recorded = (page) => page.evaluate(() => window.__financeConnect)

export const runConnectChecks = async ({ browser, shot }) => {
  const context = await browser.newContext({ deviceScaleFactor: 2, locale: 'en-GB', viewport: { height: 1000, width: 1280 } })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  const offered = page.getByTestId('connect-offered')
  await offered.getByTestId('app-setup-card').waitFor({ timeout: 180_000 })

  // The managed path is today's card: one button, no form.
  await offered.getByRole('button', { name: 'Connect Xero', exact: true }).click()
  assert.deepEqual((await recorded(page)).connect, ['11111111-1111-4111-8111-111111111111'])
  assert.equal(await offered.getByTestId('app-setup-own-app').count(), 0)

  // A person's own API app: the value to register, the two fields, the promise.
  const own = page.getByTestId('connect-needs-client')
  await own.getByText('Needs your API app', { exact: true }).waitFor()
  await own.getByText('Create a web app in Xero’s developer portal, then paste its details here.').waitFor()
  assert.equal(await text(own.getByTestId('app-setup-redirect-uri').locator('code')), REDIRECT_URI)
  await own.getByTestId('app-setup-redirect-uri').getByRole('button', { name: 'Copy', exact: true }).waitFor()
  const form = own.getByTestId('app-setup-own-app')
  const save = form.getByRole('button', { name: 'Save and connect', exact: true })
  assert.equal(await save.isDisabled(), !expectInlineValidation,
    'before captures keep the disabled button; after captures validate on submit')
  assert.equal(await form.getByLabel('Client secret').getAttribute('type'), 'password')
  assert.equal(await form.getByLabel('Client secret').getAttribute('autocomplete'), 'off')
  await form.getByText('CFO never sees the secret and it is not kept in this chat.').waitFor()
  assert.equal(await own.getByRole('button', { name: /Connect Xero|Try again/ }).count(), 0, 'no sign-in before there is a client')
  await shot(own, 'connect-own-app')
  await save.click()
  if (expectInlineValidation) {
    assert.equal(await form.getByLabel('Client ID').getAttribute('aria-invalid'), 'true')
    assert.equal(await form.getByLabel('Client secret').getAttribute('aria-invalid'), 'true')
    await form.getByRole('alert').getByText('Required', { exact: true }).first().waitFor()
  }
  await shot(own, 'connect-own-app-empty-submit')
  const canary = `Canary-${Date.now()}`
  await form.getByLabel('Client ID').fill('  0A1B2C3D4E5F  ')
  await form.getByLabel('Client secret').fill(canary)
  await save.click()
  assert.deepEqual((await recorded(page)).client, [{ clientId: '0A1B2C3D4E5F', clientSecret: canary }])
  assert.equal(await form.getByLabel('Client secret').inputValue(), '', 'the secret leaves the form with the request')
  assert.equal((await page.content()).includes(canary), false, 'and is nowhere in the page afterwards')

  // A wrong client: said in words, with the form to correct it.
  const invalid = page.getByTestId('connect-invalid-client')
  assert.equal(await text(invalid.getByTestId('app-setup-failure')), 'Xero did not accept that client ID and secret.')
  await invalid.getByTestId('app-setup-own-app').waitFor()

  // A redirect mismatch: the value to copy, and Try again.
  const mismatch = page.getByTestId('connect-redirect-mismatch')
  assert.equal(
    await text(mismatch.getByTestId('app-setup-failure')),
    'The redirect URI in your Xero app does not match. Copy the one below into it, then try again.',
  )
  assert.equal(await text(mismatch.getByTestId('app-setup-redirect-uri').locator('code')), REDIRECT_URI)
  await mismatch.getByRole('button', { name: 'Try again', exact: true }).click()
  assert.equal((await recorded(page)).connect.length, 2)
  assert.equal(await mismatch.locator('details').count(), 0, 'a failure said in words has no raw code fold')
  await shot(mismatch, 'connect-redirect-mismatch')

  // Cancelled, and no organisation: each its own sentence, each Try again.
  const denied = page.getByTestId('connect-access-denied')
  assert.equal(await text(denied.getByTestId('app-setup-failure')), 'The connection was cancelled in Xero.')
  await denied.getByRole('button', { name: 'Try again', exact: true }).waitFor()
  assert.equal(await denied.getByTestId('app-setup-redirect-uri').count(), 0)
  const none = page.getByTestId('connect-no-organisation')
  assert.equal(await text(none.getByTestId('app-setup-failure')), 'No organisation was chosen in Xero.')

  // Several organisations authorised: which one.
  const choose = page.getByTestId('connect-choose-organisation')
  await choose.getByText('Choose which organisation CFO should work in.').first().waitFor()
  await choose.getByRole('button', { name: 'Demo Company (UK)', exact: true }).click()
  assert.deepEqual((await recorded(page)).resource, ['tenant-demo'])

  // A failure nobody can fix from here keeps its raw code in the fold.
  const unknown = page.getByTestId('connect-unknown-failure')
  assert.equal(await unknown.getByTestId('app-setup-failure').count(), 0)
  assert.equal(await unknown.locator('details').count(), 1)

  await page.getByTestId('connect-ready').getByText('Connected', { exact: true }).waitFor()
  await shot(page.locator('#root'), 'connect-desktop')
  assert.deepEqual(errors, [], 'no page error on the connection page')
  await context.close()

  const phone = await browser.newContext({ deviceScaleFactor: 2, locale: 'en-GB', viewport: { height: 844, width: 390 } })
  const phonePage = await phone.newPage()
  phonePage.setDefaultNavigationTimeout(180_000)
  await phonePage.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await phonePage.getByTestId('connect-needs-client').getByTestId('app-setup-own-app').waitFor({ timeout: 180_000 })
  assert.equal(
    await phonePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
    'no horizontal scroll at 390 px',
  )
  const phoneOwn = phonePage.getByTestId('connect-needs-client')
  await shot(phoneOwn, 'connect-own-app-phone')
  const phoneForm = phoneOwn.getByTestId('app-setup-own-app')
  await phoneForm.getByRole('button', { name: 'Save and connect', exact: true }).click()
  if (expectInlineValidation) {
    assert.equal(await phoneForm.getByLabel('Client ID').getAttribute('aria-invalid'), 'true')
    assert.equal(await phoneForm.getByLabel('Client secret').getAttribute('aria-invalid'), 'true')
    await phoneForm.getByRole('alert').getByText('Required', { exact: true }).first().waitFor()
  }
  await shot(phoneOwn, 'connect-own-app-empty-submit-phone')
  await phone.close()
}
