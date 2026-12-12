import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

import { ADMIN_URL, REPO_ROOT, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = process.env.AGENT_STORE_SHOTS_DIR?.trim()
  || resolve(REPO_ROOT, 'e2e/screenshots/owned-catalog')
const integrationPage = '/admin/apps/integrations/google-workspace'
const settle = (page) => page.waitForTimeout(300)

/**
 * A built-in app is found by search like any other, and its every doorway —
 * the card's action, its title, its page's Connect and a connect link — opens
 * its connector's Integrations page. Nothing creates a connector account.
 */
const checkBuiltinApp = async (page, fixture, viewportName) => {
  await page.goto(fixture)
  await page.getByTestId('apps-search-input').fill('Gmail')
  await page.getByTestId('apps-search-results').waitFor()
  const card = page.getByTestId('app-card-gmail')
  await card.waitFor()
  assert.equal(await card.getByTestId('app-card-open').getAttribute('href'), integrationPage)
  assert.equal((await card.getByTestId('app-card-action').innerText()).trim(), 'Connect')
  assert.equal(await card.getByText('Always available').count(), 0)
  // Nessie made the connector, not Gmail: the trust chip and the cube badge say so in the same words.
  assert.equal(await card.getByRole('button', { name: /^Built into Nessie/ }).count(), 2)
  assert.equal(await card.getByRole('button', { name: /^(Made by Nessie|Internal)/ }).count(), 0)
  const builtInHint = card.getByTestId('app-trust-made')
  if (viewportName === 'phone') await builtInHint.tap()
  else await builtInHint.focus()
  assert.match(await builtInHint.getByRole('tooltip').innerText(),
    /Nessie connects this with its own connector, so no third-party app is involved\./)
  await settle(page)
  await page.screenshot({ path: resolve(directory, `builtin-${viewportName}-trust-hint.png`), fullPage: true })
  await builtInHint.press('Escape')
  await builtInHint.blur()
  await settle(page)
  await page.screenshot({ path: resolve(directory, `builtin-${viewportName}-search-gmail.png`), fullPage: true })
  await card.getByTestId('app-card-action').click()
  assert.equal(await page.getByTestId('left-to').innerText(), integrationPage)

  await page.goto(`${fixture}&at=/admin/apps/gmail`)
  await page.getByTestId('app-detail-hero').waitFor()
  assert.match(await page.getByTestId('app-detail-hero').innerText(), /Built into Nessie/)
  assert.doesNotMatch(await page.getByTestId('app-detail-hero').innerText(), /Made by Nessie/)
  // Its page says what it does; connecting, accounts and access live on the Integrations page.
  assert.equal(await page.getByTestId('app-detail-tab-connect').count(), 0)
  await page.getByTestId('app-detail-cta').click()
  assert.equal(await page.getByTestId('left-to').innerText(), integrationPage)
  await page.goto(`${fixture}&at=/admin/apps/gmail%3Fconnect%3Dtrue`)
  await page.getByTestId('left-to').waitFor()
  assert.equal(await page.getByTestId('left-to').innerText(), integrationPage)
  assert.equal(await page.getByRole('dialog').count(), 0)

  // Slack is found the same way, and its Connect opens the Slack page.
  await page.goto(fixture)
  await page.getByTestId('apps-search-input').fill('Slack')
  const slack = page.getByTestId('app-card-slack')
  await slack.waitFor()
  assert.equal(await slack.getByTestId('app-card-open').getAttribute('href'), '/admin/apps/integrations/slack')
  assert.equal(await slack.getByRole('button', { name: /^Built into Nessie/ }).count(), 2)
  await settle(page)
  await page.screenshot({ path: resolve(directory, `builtin-${viewportName}-search-slack.png`), fullPage: true })
  await slack.getByTestId('app-card-action').click()
  assert.equal(await page.getByTestId('left-to').innerText(), '/admin/apps/integrations/slack')

  // Somebody who already has the Google account sees it connected, with Manage.
  await page.goto(`${fixture}&viewer=google-connected`)
  await page.getByTestId('apps-search-input').fill('Gmail')
  const connected = page.getByTestId('app-card-gmail')
  await connected.waitFor()
  assert.equal((await connected.getByTestId('app-card-action').innerText()).trim(), 'Manage')
  assert.deepEqual(await page.evaluate(() => window.__agentStore.calls
    .filter((call) => call.path.includes('/connect') || call.path.startsWith('/api/v1/integrations/mcp/instances'))), [])
}

const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: chromiumPath() })
const results = []
const failures = []
// Requests a page started and never finished: what keeps a navigation from reaching `load`.
const inFlight = new Set()
let activePage
try {
  await mkdir(directory, { recursive: true })
  assert.match(await (await fetch(`${ADMIN_URL}/`)).text(), /@vite\/client/)
  for (const [viewportName, viewport] of Object.entries({
    // The desktop width is overridable for evidence captures; the durable check runs at 1280.
    desktop: { width: Number(process.env.AGENT_STORE_DESKTOP_WIDTH ?? 1280), height: 900 },
    phone: { width: 390, height: 844 },
  })) {
    const context = await browser.newContext({
      viewport, locale: 'en-GB', reducedMotion: 'reduce', hasTouch: viewportName === 'phone',
    })
    const page = await context.newPage()
    activePage = page
    page.setDefaultNavigationTimeout(180_000)
    page.on('pageerror', (error) => failures.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') failures.push(message.text()) })
    page.on('request', (request) => inFlight.add(request))
    page.on('requestfinished', (request) => inFlight.delete(request))
    page.on('requestfailed', (request) => inFlight.delete(request))
    const fixture = `${ADMIN_URL}/e2e/agent-store/index.html?scenario=apps`
    await page.goto(fixture)
    await page.getByTestId('app-category-section-communication').waitFor({ timeout: 30_000 })
    await page.screenshot({ path: resolve(directory, `catalog-${viewportName}-shelves.png`), fullPage: true })
    await page.getByTestId('app-category-toggle-communication').click()
    const authoredCard = page.getByRole('article').filter({ has: page.getByRole('link', { name: 'Chatter 4', exact: true }) })
    // One chip says how far Nessie vouches: a reviewed app it also made reads as reviewed.
    const trustExplanation = authoredCard.getByRole('button', { name: /^Reviewed by Nessie/ })
    if (viewportName === 'phone') await trustExplanation.tap()
    else {
      await page.keyboard.press('Tab')
      await trustExplanation.focus()
    }
    assert.match(await trustExplanation.getByRole('tooltip').innerText(), /Nessie checked this version/)
    await page.screenshot({ path: resolve(directory, `catalog-${viewportName}-trust-explanation.png`), fullPage: true })
    await trustExplanation.press('Escape')
    assert.equal(await trustExplanation.getByRole('tooltip').count(), 0)
    await trustExplanation.blur()
    // The existing card doorway opens the actual detail page, not a separate preview implementation.
    await page.getByRole('link', { name: 'Chatter 3', exact: true }).first().click()
    await page.getByTestId('app-detail-hero').waitFor()
    assert.match(await page.getByTestId('catalog-review').innerText(), /Tested/)
    await page.getByTestId('app-detail-cta').click()
    await page.getByRole('dialog').waitFor()
    assert.equal(await page.evaluate(() => window.__agentStore.calls.length), 0,
      'Opening the connection review must not create an account')
    for (const [slug, approved, authored] of [
      ['chatter-1', false, true], ['chatter-2', false, false],
      ['chatter-3', true, false], ['chatter-4', true, true], ['chatter-5', false, false],
    ]) {
      await page.goto(`${fixture}&at=/admin/apps/${slug}`)
      await page.getByTestId('app-detail-hero').waitFor()
      const text = await page.getByTestId('app-detail-hero').innerText()
      assert.equal(text.includes('Reviewed by Nessie'), approved)
      assert.equal(text.includes('Made by Nessie'), authored && !approved)
      assert.equal(text.includes('Not reviewed'), !approved && !authored)
      // The help says why to be careful only where Nessie has not checked; nothing repeats the chip.
      assert.equal(await page.getByTestId('app-trust-help').count(), !approved && !authored ? 1 : 0)
      assert.equal(text.includes('Not currently approved'), false)
      assert.equal(await page.getByTestId('catalog-review').getByRole('link').count(), approved ? 1 : 0)
      assert.ok(await page.getByTestId('app-detail-cta').isEnabled())
      await page.screenshot({ path: resolve(directory, `catalog-${viewportName}-${slug}.png`), fullPage: true })
      results.push({ viewport: viewportName, slug, approved, authored })
    }
    for (const review of ['expired', 'withdrawn']) {
      await page.goto(`${fixture}&at=/admin/apps/chatter-3&review=${review}`)
      await page.getByTestId('app-detail-hero').waitFor()
      assert.equal((await page.getByTestId('app-detail-hero').innerText()).includes('Reviewed by Nessie'), false)
      if (review === 'withdrawn') assert.equal(await page.getByTestId('app-detail-cta').count(), 0)
      await page.screenshot({ path: resolve(directory, `catalog-${viewportName}-${review}.png`), fullPage: true })
    }
    await page.goto(`${fixture}&at=/admin/apps/chatter-3%3Ftab%3Daccounts&review=withdrawn&viewer=returning`)
    await page.getByText('My fixture account', { exact: true }).waitFor()
    assert.ok(await page.getByTestId('app-detail-cta').isEnabled(), 'Existing accounts remain manageable')
    assert.equal(await page.getByTestId('app-connect-another').count(), 0)
    assert.equal(await page.getByTestId('app-detail-tab-connect').count(), 0)
    await page.screenshot({ path: resolve(directory, `catalog-${viewportName}-returning.png`), fullPage: true })
    await page.goto(`${fixture}&at=/admin/apps/chatter-3%3Ftab%3Dconnect&review=withdrawn&viewer=returning`)
    await page.getByTestId('app-detail-hero').waitFor()
    assert.equal(await page.getByTestId('app-connect-for-you').count(), 0)
    await page.goto(`${fixture}&at=/admin/apps/chatter-3%3Fconnect%3Dtrue&review=withdrawn&viewer=returning`)
    await page.getByTestId('app-detail-hero').waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await page.goto(`${fixture}&at=/admin/apps/chatter-3&review=withdrawn&viewer=expired`)
    await page.getByTestId('app-detail-hero').waitFor()
    await page.getByTestId('app-detail-cta').click()
    await page.getByText('My fixture account', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('app-connect-another').count(), 0)
    await page.screenshot({ path: resolve(directory, `catalog-${viewportName}-expired-account.png`), fullPage: true })
    await page.getByTestId('app-reconnect-a0000000-0000-4000-8000-000000000999').click()
    await page.getByRole('dialog').waitFor()
    assert.deepEqual(await page.evaluate(() => window.__agentStore.calls), [{
      body: {}, method: 'POST', path: '/api/v1/integrations/app-connections/a0000000-0000-4000-8000-000000000999/reconnect',
    }], 'Recovery uses the existing account endpoint, never new-account creation')
    await checkBuiltinApp(page, fixture, viewportName)
    assert.deepEqual(failures, [])
    await context.close()
  }
  for (const locale of ['cs', 'de', 'en-US', 'es', 'fr', 'it']) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, locale, reducedMotion: 'reduce',
    })
    const page = await context.newPage()
    activePage = page
    await page.goto(`${ADMIN_URL}/e2e/agent-store/index.html?scenario=apps&at=/admin/apps/chatter-4`)
    await page.getByTestId('catalog-review').waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: resolve(directory, `catalog-phone-${locale}.png`), fullPage: true })
    await context.close()
  }
  await writeFile(resolve(directory, 'catalog-journey.json'), JSON.stringify(results, null, 2) + '\n')
  console.log(`Public catalog: ${results.length} flag combinations, expiry, withdrawal, existing accounts and card doorway passed`)
} catch (error) {
  // The journey's own error first: a failure picture that cannot be taken must not hide it.
  console.error('Catalog journey failed:', error)
  console.error('Catalog browser diagnostics:', failures)
  console.error('Requests still open:', [...inFlight].map((request) => `${request.method()} ${request.url()}`))
  console.error(admin.output().slice(-6000))
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: resolve(directory, 'catalog-failure.png'), fullPage: true })
      .catch((pictureError) => console.error('Failure picture not taken:', pictureError.message))
    console.error((await activePage.locator('body').innerText().catch(() => '')).slice(0, 2000))
  }
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
