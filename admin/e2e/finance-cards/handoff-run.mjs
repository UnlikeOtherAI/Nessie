import assert from 'node:assert/strict'

import { ADMIN_URL } from '../navigation/lib/config.mjs'

/**
 * Open computer and secure entry (docs/plans/2026-10-05-finance-agent/ui.md §2–3).
 *
 * What it pins: the sign-in card names the pages, says the person is not
 * watched while they sign in and whose browser keeps the sign-in, and its one
 * primary action follows the hand-off — Open computer until they have signed
 * in, Done after; the `here` doorway is this conversation's own Browser tool
 * carrying the card; arriving there brings the agent's browser back exactly
 * once and the address lets go of the card when it closes; and a secret typed
 * on a card is in the posted body and nowhere in the page afterwards.
 */

const PAGE = `${ADMIN_URL}/e2e/finance-cards/index.html`
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()
const isPrimary = (locator) => locator.evaluate((node) => node.className.includes('bg-[var(--accent)]'))

export const runHandoffChecks = async ({ browser, shot }) => {
  const context = await browser.newContext({ deviceScaleFactor: 2, locale: 'en-GB', viewport: { height: 1000, width: 1280 } })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  const waiting = page.getByTestId('sign-in-waiting')
  await waiting.getByTestId('agent-card-sign-in').waitFor({ timeout: 180_000 })

  // Arriving from a card's Open computer: the bar says what the visit is for
  // and the agent's browser is brought back once, with no second press.
  const host = page.getByTestId('handoff-host')
  assert.equal(
    await text(host.getByTestId('browser-handoff-bar')),
    'Sign in to: Amazon · eBay · Screwfix When you are done, hand the computer back to CFO.',
  )
  await host.getByText('99999999-9999-4999-8999-000000000001').waitFor()
  assert.deepEqual(
    await page.evaluate(() => window.__financeCalls),
    ['/api/v1/executors/threads/55555555-5555-4555-8555-555555555555/agents/88888888-8888-4888-8888-888888888888/browser/resume'],
    'one resume of the agent\'s browser, in its own conversation',
  )
  const location = page.getByTestId('location')
  assert.match(await text(location), /\?handoff=/)
  await host.getByTestId('handoff-close-card').click()
  await host.getByTestId('browser-handoff-bar').waitFor({ state: 'detached' })
  await page.waitForFunction(() => !document.querySelector('[data-testid="location"]')?.textContent?.includes('handoff'))
  assert.equal(
    (await page.evaluate(() => window.__financeCalls)).length,
    1,
    'a settled card starts nothing again',
  )

  // The card while it waits.
  assert.deepEqual(
    (await waiting.locator('.agent-card-sites li').allInnerTexts()).map((row) => row.replace(/\s+/g, ' ').trim()),
    ['Amazon www.amazon.co.uk', 'eBay www.ebay.co.uk', 'Screwfix www.screwfix.com'],
  )
  assert.equal(
    await text(waiting.locator('.agent-card-sign-in-notes')),
    'You sign in yourself. CFO can’t see the screen or what you type while you have the controls. '
    + 'Saved in your personal browser — only you and your own agents use it.',
  )
  await waiting.getByText('Waiting for you', { exact: true }).waitFor()
  const openComputer = waiting.getByTestId('agent-card-open-computer')
  const done = waiting.getByTestId('agent-card-action-done')
  assert.equal(await text(openComputer), 'Open computer')
  assert.equal(await isPrimary(openComputer), true, 'Open computer is the next thing to do')
  assert.equal(await isPrimary(done), false)
  await shot(waiting, 'sign-in-waiting')

  // Signed in and closed: Done is now the one thing left.
  const ready = page.getByTestId('sign-in-ready')
  await ready.getByText('Ready to hand back', { exact: true }).waitFor()
  assert.equal(await isPrimary(ready.getByTestId('agent-card-action-done')), true)
  assert.equal(await isPrimary(ready.getByTestId('agent-card-open-computer')), false)

  // A team session, with the computer open elsewhere, and no pages named.
  const team = page.getByTestId('sign-in-team')
  await team.getByText('Computer open', { exact: true }).waitFor()
  assert.equal(await team.locator('.agent-card-sites').count(), 0)
  assert.match(await text(team.locator('.agent-card-sign-in-notes')), /Saved in the team browser — every agent of this team can use this sign-in\.$/)

  // Done before signing in is refused in words that say what to do.
  const refused = page.getByTestId('sign-in-refused')
  await refused.getByTestId('agent-card-action-done').click()
  await refused.getByText('Take the controls and sign in first, then hand the computer back.', { exact: true }).waitFor()
  await refused.getByTestId('agent-card-open-computer').waitFor()

  // Handed back: a record, with nothing left to press.
  const finished = page.getByTestId('sign-in-done')
  await finished.getByText('Handed back', { exact: true }).waitFor()
  assert.equal(await finished.getByRole('button').count(), 0)
  assert.equal(await finished.getByTestId('agent-card-sign-in').count(), 0)

  // The `here` doorway is this conversation's own Browser tool, with the card.
  await openComputer.click()
  await page.waitForFunction(() => document.querySelector('[data-testid="location"]')?.textContent?.includes('handoff='))
  assert.match(
    await text(location),
    /^\/channels\/22222222-2222-4222-8222-222222222222\/tools\/browser\?handoff=77777777-7777-4777-8777-\d{12}$/,
  )

  // A secret for a page: which site, where it goes, and who never sees it.
  const securePage = page.getByTestId('secure-page')
  const field = securePage.getByTestId('agent-card-secure-password')
  assert.equal(await text(field.locator('.agent-card-secure-host')), 'www.amazon.co.uk')
  assert.equal(
    await text(field.locator('.agent-card-help')),
    'Goes straight into the password field on www.amazon.co.uk. CFO never sees it and it is not kept in this chat.',
  )
  const input = field.getByLabel('Amazon password')
  assert.equal(await input.getAttribute('type'), 'password')
  assert.equal(await input.getAttribute('autocomplete'), 'off')
  await shot(securePage, 'secure-entry-page')
  const canary = `Canary-${Date.now()}`
  await input.fill(canary)
  await securePage.getByTestId('agent-card-action-send').click()
  await securePage.locator('.agent-card-value-row').waitFor()
  const sent = await page.evaluate(() => window.__financePosts.at(-1))
  assert.deepEqual(sent.body.secrets, { password: canary }, 'the typed value is in the posted body')
  assert.equal((await page.content()).includes(canary), false, 'and nowhere in the page once the press settles')
  assert.equal(await text(securePage.locator('.agent-card-value-row')), 'Amazon password Provided · www.amazon.co.uk')

  // A secret for a store reads the same, naming the store.
  const stored = page.getByTestId('secure-store').getByTestId('agent-card-secure-client_secret')
  assert.equal(await stored.locator('.agent-card-secure-host').count(), 0)
  assert.equal(
    await text(stored.locator('.agent-card-help')),
    'Stored securely in Xero. CFO never sees it and it is not kept in this chat.',
  )

  await shot(page.getByTestId('sign-in-ready'), 'sign-in-ready')
  assert.deepEqual(errors, [], 'no page error on the hand-off cases')
  await context.close()

  const german = await browser.newContext({ deviceScaleFactor: 2, locale: 'de-DE', viewport: { height: 900, width: 1280 } })
  const germanPage = await german.newPage()
  germanPage.setDefaultNavigationTimeout(180_000)
  await germanPage.goto(PAGE, { waitUntil: 'domcontentloaded' })
  const germanCard = germanPage.getByTestId('sign-in-waiting')
  await germanCard.getByTestId('agent-card-open-computer').waitFor({ timeout: 180_000 })
  assert.equal(await text(germanCard.getByTestId('agent-card-open-computer')), 'Computer öffnen')
  await germanCard.getByText('Wartet auf dich', { exact: true }).waitFor()
  await german.close()
}
