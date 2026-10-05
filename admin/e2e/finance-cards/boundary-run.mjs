import assert from 'node:assert/strict'

import { ADMIN_URL } from '../navigation/lib/config.mjs'

/**
 * The drafts-only boundary's two surfaces (docs/plans/2026-10-05-finance-agent/ui.md §4).
 *
 * What it pins: a confined agent's Money section is a locked statement with no
 * control; an editor of an unconfined agent turns it on through one
 * confirmation and exactly one write, after which the control is gone; a
 * reader of an unconfined agent sees no section; and a refusal's notice says
 * who tried what, in the reader's language, with nothing to press.
 */

const PAGE = `${ADMIN_URL}/e2e/finance-cards/boundary.html`
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()
const puts = (page) => page.evaluate(() => window.__financePuts)

const open = async (browser, { height, locale = 'en-GB', width }) => {
  const context = await browser.newContext({ deviceScaleFactor: 2, locale, viewport: { height, width } })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('money-confined').getByTestId('agent-money-boundary').waitFor({ timeout: 180_000 })
  return { context, errors, page }
}

export const runBoundaryChecks = async ({ browser, shot }) => {
  const desktop = await open(browser, { height: 1000, width: 1280 })
  const { page } = desktop

  // Confined: a statement, a lock, and nothing to switch.
  const confined = page.getByTestId('money-confined')
  await confined.getByRole('heading', { name: 'Money', exact: true }).waitFor()
  assert.equal(
    await text(confined.getByTestId('agent-money-boundary')),
    'Drafts only This agent can prepare bills and records. It can never approve, pay, buy or send '
    + 'money, and nothing it starts can either. This cannot be turned off.',
  )
  assert.equal(await confined.getByRole('switch').count(), 0, 'a confined agent has no control to turn it off')
  assert.equal(await confined.locator('[data-icon="lock"]').count(), 1)

  // A reader of an unconfined agent has nothing to know or do.
  assert.equal(await page.getByTestId('money-read-only').getByTestId('agent-money-boundary').count(), 0)
  assert.equal((await text(page.getByTestId('money-read-only'))), '')

  // An editor turns it on: one confirmation, one write, and then it is locked.
  const editable = page.getByTestId('money-open')
  const toggle = editable.getByRole('switch', { name: 'Drafts only' })
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Make Ledger Clerk drafts only?', { exact: true }).waitFor()
  await dialog.getByText(
    'Ledger Clerk will never be able to approve, pay, buy or send money, and this cannot be undone for this agent.',
  ).waitFor()
  assert.deepEqual(await puts(page), [], 'opening the question writes nothing')
  await shot(page, 'boundary-confirm')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(await puts(page), [], 'cancelling writes nothing')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')

  await toggle.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click()
  await editable.getByText('This cannot be turned off.', { exact: false }).waitFor()
  assert.deepEqual(await puts(page), [{
    body: { boundary: 'drafts_only' },
    path: '/api/agents/88888888-8888-4888-8888-000000000002/financial-boundary',
  }])
  assert.equal(await editable.getByRole('switch').count(), 0, 'once on, the control is gone')

  // A refused write says so beside the switch and leaves it off.
  const failing = page.getByTestId('money-failing')
  await failing.getByRole('switch', { name: 'Drafts only' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click()
  await failing.getByText('Could not turn this on. Try again.', { exact: true }).waitFor()
  assert.equal(await failing.getByRole('switch').getAttribute('aria-checked'), 'false')

  // The notice: who tried what, the limit, and nothing to press.
  const sentences = {
    'notice-blocked-site': 'CFO tried to open go.xero.com, which it may not use.',
    'notice-payment-page': 'CFO tried to open a payment page on www.amazon.co.uk.',
    'notice-risky-action': 'CFO tried an action on www.screwfix.com that could buy, pay or approve.',
    'notice-write-request': 'CFO tried to send data to api.example-bank.com.',
    'notice-write-tool': 'CFO tried to use Stripe · Create refund, which can change money or records.',
  }
  for (const [testId, sentence] of Object.entries(sentences)) {
    const notice = page.getByTestId(testId).getByTestId('boundary-notice')
    assert.equal(
      await text(notice),
      `Stopped by the drafts-only boundary ${sentence} It can prepare drafts. It can never approve, pay or buy.`,
    )
    assert.equal(await notice.getByRole('button').count(), 0, 'a refusal offers nothing to press')
    assert.equal(await notice.getByRole('link').count(), 0)
  }
  assert.equal(await page.getByTestId('notice-none').getByTestId('boundary-notice').count(), 0)

  await shot(page.locator('#root'), 'boundary-desktop')
  assert.deepEqual(desktop.errors, [], 'no page error on the boundary page')
  await desktop.context.close()

  const phone = await open(browser, { height: 844, width: 390 })
  assert.equal(
    await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
    'no horizontal scroll at 390 px',
  )
  await shot(phone.page.locator('#root'), 'boundary-phone')
  await phone.context.close()

  const german = await open(browser, { height: 900, locale: 'de-DE', width: 1280 })
  assert.equal(
    await text(german.page.getByTestId('notice-payment-page').getByTestId('boundary-notice')),
    'Von der Nur-Entwürfe-Grenze gestoppt CFO wollte eine Zahlungsseite auf www.amazon.co.uk öffnen. '
    + 'Er kann Entwürfe vorbereiten. Er kann niemals freigeben, bezahlen oder kaufen.',
  )
  await german.context.close()
}
