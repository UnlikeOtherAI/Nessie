// Synthetic HTTP boundaries exercise the real screen, query hooks and navigation.
// No Stripe request or payment is made. Run against this checkout's Vite server.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { fixtureContext, sourceFixtures } from './fixture.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'
import { verifyResponsiveBilling } from './responsive.mjs'
import { checkReceiptRecovery } from './receipt-recovery.mjs'
import { organisationPresentation } from '../billing-organisation/presentation.mjs'

const output = process.env.BILLING_E2E_ARTIFACTS_DIR
if (!output) throw new Error('Set BILLING_E2E_ARTIFACTS_DIR to a durable evidence directory outside the worktree')
await mkdir(output, { recursive: true })
const manager = sourceFixtures.cs['credits-manager']
const report = []

let server
let browser
try {
  await assertFreshServersAvailable()
  server = await startAdmin()
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()

  // A failed capability read must be recoverable from the return screen itself.
  const web = await fixtureContext(browser)
  web.state.capabilityError = true
  // A fresh Vite transforms every module on the first load; on a busy machine that outlasts 30 s.
  await web.page.goto(`${ADMIN_URL}/admin/billing?uoa_billing=checkout_complete`, { timeout: 300_000 })
  const notice = web.page.getByTestId('uoa-billing-checkout-return')
  await web.page.getByText('Přístup k fakturaci teď nemůžeme ověřit.', { exact: false }).waitFor()
  web.state.capabilityError = false
  await web.page.getByRole('button', { name: 'Zkusit znovu', exact: true }).click()
  await web.page.getByTestId('remaining-credits').waitFor()
  await notice.getByText('Fakturační údaje jsou aktuální.', { exact: false }).waitFor({ timeout: 35_000 })
  const settledReads = web.state.reads
  await web.page.waitForTimeout(2000)
  assert.equal(web.state.reads, settledReads,
    `return refresh must stop after its bounded checks: ${JSON.stringify(web.state.creditReadTimes)}`)
  assert.equal(web.state.purchases, 0, 'a checkout return cannot create a purchase')
  assert.match(await notice.getByRole('status').getAttribute('class'), /info-soft/)
  await web.page.waitForTimeout(350)
  await web.page.screenshot({ animations: 'disabled', path: resolve(output, 'billing-return-desktop.png'), fullPage: true })
  report.push({ case: 'capability 503 → retry → scoped bounded refresh', passed: true, reads: settledReads })

  // The option must expose both price and credits without hover, using radios.
  await web.page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
  const buy = web.page.getByRole('dialog')
  await buy.getByRole('radio').first().waitFor()
  assert.ok((await buy.innerText()).includes(manager.funding_policy.offers[0].payment_amount.display))
  assert.ok((await buy.innerText()).includes(manager.funding_policy.offers[0].credits_received.display))
  await web.page.waitForTimeout(350)
  await web.page.screenshot({ animations: 'disabled', path: resolve(output, 'billing-buy-desktop.png'), fullPage: true })
  await web.page.keyboard.press('Escape')
  await web.page.getByRole('button', { name: 'Automatické dobíjení', exact: true }).click()
  const auto = web.page.getByRole('dialog')
  await auto.locator('label:has(input[type="radio"])').first().click()
  // Each option is one sentence carrying UOA's threshold, refill charge, refill credits and monthly cap.
  for (const option of manager.automatic_top_up.options.slice(0, 1)) {
    const text = await auto.innerText()
    assert.ok(text.includes(new Intl.NumberFormat('cs').format(Number(option.threshold.credits))), text)
    for (const field of ['refill_payment_amount', 'refill_credits_received', 'monthly_cap']) {
      assert.ok(text.includes(option[field].display), `${field}: ${text}`)
    }
  }
  await web.page.waitForTimeout(350)
  await web.page.screenshot({ animations: 'disabled', path: resolve(output, 'billing-auto-desktop.png'), fullPage: true })
  await web.page.keyboard.press('Escape')
  await web.context.close()
  // A phone has its own shell from first paint. Resizing the desktop shell
  // mid-dialog can legitimately remount its route during the transition.
  const mobileOffers = await fixtureContext(browser, { width: 390, touch: true })
  await mobileOffers.page.goto(`${ADMIN_URL}/admin/billing`)
  await mobileOffers.page.getByTestId('remaining-credits').waitFor()
  await mobileOffers.page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
  const phoneDialog = mobileOffers.page.getByRole('dialog')
  await phoneDialog.getByRole('radio').first().waitFor()
  await mobileOffers.page.screenshot({ animations: 'disabled', path: resolve(output, 'billing-buy-phone.png'), fullPage: true })
  assert.ok(await phoneDialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
  await mobileOffers.page.keyboard.press('Escape')
  await mobileOffers.page.getByRole('button', { name: 'Automatické dobíjení', exact: true }).click()
  await phoneDialog.getByRole('radio').first().waitFor()
  await mobileOffers.page.screenshot({ animations: 'disabled', path: resolve(output, 'billing-auto-phone.png'), fullPage: true })
  assert.ok(await phoneDialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
  report.push({ case: 'visible price, credits and consent terms at desktop and 390px', passed: true })
  await mobileOffers.context.close()

  for (const locale of ['cs', 'de']) {
    const localized = await fixtureContext(browser, { locale })
    const copy = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/billing.json`), 'utf8'))
    await localized.page.goto(`${ADMIN_URL}/admin/billing`)
    const overview = localized.page.getByTestId('organisation-billing-overview')
    await overview.getByRole('heading', { name: copy.overview.billToday, exact: true }).waitFor()
    await overview.getByText(organisationPresentation[locale][1], { exact: true }).waitFor()
    await overview.getByText(sourceFixtures[locale].statement.plan.display_name, { exact: true }).waitFor()
    assert.equal(await overview.getByTestId('accrued-bill').count(), 0, 'a held bill has no amount')
    assert.equal(await localized.page.getByRole('button', { name: copy.credits.viewStatement, exact: true }).count(), 0)
    await localized.page.screenshot({ animations: 'disabled', path: resolve(output, `billing-overview-${locale}.png`), fullPage: true })
    report.push({ case: `organisation overview, source plan and hold use ${locale}`, passed: true })
    await localized.context.close()
  }

  const native = await fixtureContext(browser, { native: true, width: 390 })
  native.state.purchaseStatusSequence = ['processing', 'succeeded']
  await native.page.goto(`${ADMIN_URL}/admin/billing`)
  await native.page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
  await native.page.getByRole('dialog').getByRole('button', {
    name: manager.funding_policy.offers.find((offer) => offer.available && offer.action.enabled).action.label,
    exact: true,
  }).click()
  await native.page.waitForFunction(() => window.__billingOpened.length === 1)
  assert.equal(new URL(native.page.url()).pathname, '/admin/billing', 'native WebView remains in the app')
  assert.equal(native.state.purchases, 1)
  const beforeReturn = native.state.reads
  const refreshedCredits = native.page.waitForResponse((response) => (
    new URL(response.url()).pathname === '/api/v1/billing-platform/billing/overview'
  ))
  await native.page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('nessie:native-app-foreground', { detail: true }))
  })
  await native.page.getByTestId('uoa-billing-checkout-return').waitFor()
  await native.page.getByText('Platba potvrzena', { exact: true }).waitFor({ timeout: 10_000 })
  await refreshedCredits
  assert.ok(native.state.reads > beforeReturn)
  assert.deepEqual(native.state.purchaseStatusReads.map((read) => read.purchaseId), [
    'synthetic-purchase-123', 'synthetic-purchase-123',
  ])
  assert.ok(native.state.purchaseStatusReads.every((read) => read.locale === 'cs'))
  // The capability and the billing region carry no words, so they are the two reads without a locale.
  assert.ok(native.state.billingRequests
    .filter((url) => !['/api/v1/billing-platform/billing/capability', '/api/v1/billing-platform/billing/region'].includes(url.pathname))
    .every((url) => url.searchParams.get('locale') === 'cs'))
  await native.page.waitForTimeout(2000)
  assert.equal(native.state.purchaseStatusReads.length, 2, 'a confirmed status stops the timer')
  await native.page.waitForTimeout(350)
  assert.match(await native.page.getByTestId('uoa-billing-checkout-return')
    .getByRole('status').getAttribute('class'), /success-soft/)
  await native.page.screenshot({ animations: 'disabled', path: resolve(output, 'billing-purchase-confirmed-phone.png'), fullPage: true })
  report.push({ case: 'native handoff retains WebView and refreshes on foreground', passed: true })
  await native.context.close()

  const failedPurchase = await fixtureContext(browser, { native: true, width: 390 })
  failedPurchase.state.purchaseStatusSequence = ['open']
  failedPurchase.state.purchaseStatusFailure = true
  await failedPurchase.page.goto(`${ADMIN_URL}/admin/billing`)
  await failedPurchase.page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
  await failedPurchase.page.getByRole('dialog').getByRole('button', {
    name: manager.funding_policy.offers.find((offer) => offer.available && offer.action.enabled).action.label,
    exact: true,
  }).click()
  await failedPurchase.page.waitForFunction(() => window.__billingOpened.length === 1)
  await failedPurchase.page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('nessie:native-app-foreground', { detail: true }))
  })
  const failedReturn = failedPurchase.page.getByTestId('uoa-billing-checkout-return')
  await failedReturn.getByText('Stav platby teď nemůžeme ověřit.', { exact: false }).waitFor()
  failedPurchase.state.purchaseStatusFailure = false
  await failedReturn.getByRole('button', { name: 'Zkontrolovat znovu' }).click()
  await failedReturn.getByText('Platba čeká na dokončení', { exact: true }).waitFor()
  await failedPurchase.page.waitForTimeout(1800)
  assert.equal(failedPurchase.state.purchaseStatusReads.length, 2, 'an open purchase needs an explicit check')
  failedPurchase.state.purchaseStatusSequence = ['succeeded']
  failedPurchase.state.creditsFailure = true
  await failedReturn.getByRole('button', { name: 'Zkontrolovat znovu' }).click()
  await failedReturn.getByText('Platba potvrzena', { exact: true }).waitFor()
  await failedReturn.getByText('Stav platby je ověřený, ale fakturační údaje se nepodařilo obnovit.', { exact: true }).waitFor()
  assert.equal(await failedReturn.getByText('Stav platby teď nemůžeme ověřit.', { exact: true }).count(), 0,
    'a confirmed purchase stays authoritative when billing projections fail')
  const terminalReads = failedPurchase.state.purchaseStatusReads.length
  await failedPurchase.page.waitForTimeout(2000)
  assert.equal(failedPurchase.state.purchaseStatusReads.length, terminalReads,
    'a source terminal failure stops automatic reads')
  assert.equal(terminalReads, 3, 'unverifiable status requires an explicit retry, and retry keeps the same purchase')
  assert.deepEqual(failedPurchase.state.purchaseStatusReads.map((read) => read.purchaseId), [
    'synthetic-purchase-123', 'synthetic-purchase-123', 'synthetic-purchase-123',
  ])
  failedPurchase.state.creditsFailure = false
  await failedPurchase.page.evaluate(() => {
    // Reload the same opaque return under a new locale.
    localStorage.setItem('nessie.language', 'de')
    window.location.assign('/admin/billing?uoa_billing=checkout_complete')
  })
  await failedPurchase.page.getByText('Zahlung bestätigt', { exact: true }).waitFor()
  assert.equal(failedPurchase.state.purchaseStatusReads.at(-1)?.locale, 'de')
  assert.equal(await failedPurchase.page.getByText('Platba potvrzena', { exact: true }).count(), 0,
    'a locale change hides the previous source presentation before the new read')
  report.push({ case: 'unverifiable status offers explicit retry; later check preserves exact purchase id', passed: true })
  await failedPurchase.context.close()

  await checkReceiptRecovery(browser, ADMIN_URL)
  report.push({ case: 'a new receipt check replaces obsolete payment instructions and handoff errors', passed: true })

  for (const outcome of ['requires_action', 'failed', 'expired', 'needs_review']) {
    const payment = await fixtureContext(browser, { native: true, width: 390 })
    payment.state.purchaseStatusSequence = [outcome]
    payment.state.purchaseStatusContinuations = true
    await payment.page.goto(`${ADMIN_URL}/admin/billing`)
    await payment.page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
    await payment.page.getByRole('dialog').getByRole('button', {
      name: manager.funding_policy.offers.find((offer) => offer.available && offer.action.enabled).action.label,
      exact: true,
    }).click()
    await payment.page.waitForFunction(() => window.__billingOpened.length === 1)
    await payment.page.evaluate(() => window.dispatchEvent(
      new CustomEvent('nessie:native-app-foreground', { detail: true }),
    ))
    const status = payment.page.getByTestId('uoa-billing-checkout-return')
    await status.getByText(sourceFixtures.cs['purchase-status'].states[outcome].title, { exact: true }).waitFor()
    assert.match(await status.getByRole('alert').getAttribute('class'), /warning-soft/)
    const resume = status.getByRole('button', { name: 'Pokračovat v platbě', exact: true })
    if (['requires_action', 'failed'].includes(outcome)) {
      await resume.click()
      await payment.page.waitForFunction(() => window.__billingOpened.length === 2)
      assert.equal(payment.state.purchases, 1, 'continuation must reopen the exact session without another money POST')
    } else {
      assert.equal(await resume.count(), 0, 'non-resumable purchases have no invented payment action')
    }
    await payment.page.screenshot({ animations: 'disabled', path: resolve(output, `billing-purchase-${outcome}-phone.png`), fullPage: true })
    report.push({ case: `exact purchase ${outcome} has truthful copy and only an authorized continuation`, passed: true })
    await payment.context.close()
  }

  const coldReturn = await fixtureContext(browser)
  coldReturn.state.purchaseStatusSequence = ['open', 'open']
  coldReturn.state.purchaseStatusContinuations = true
  await coldReturn.page.goto(`${ADMIN_URL}/admin/billing`)
  await coldReturn.page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
  await coldReturn.page.getByRole('dialog').getByRole('button', {
    name: manager.funding_policy.offers.find((offer) => offer.available && offer.action.enabled).action.label,
    exact: true,
  }).click()
  await coldReturn.page.waitForURL('https://checkout.stripe.com/**')
  await coldReturn.page.goto(`${ADMIN_URL}/admin/billing?uoa_billing=checkout_cancelled`)
  await coldReturn.page.getByText('Platba čeká na dokončení', { exact: true }).waitFor()
  assert.equal(coldReturn.state.purchaseStatusReads[0]?.purchaseId, 'synthetic-purchase-123')
  assert.equal(coldReturn.state.purchases, 1)
  assert.equal(await coldReturn.page.getByText('Platba potvrzena', { exact: true }).count(), 0)
  await coldReturn.page.screenshot({ animations: 'disabled', path: resolve(output, 'billing-cancelled-browser-return.png'), fullPage: true })
  report.push({ case: 'cold browser return after cancellation verifies the same purchase without assuming payment', passed: true })
  await coldReturn.context.close()

  for (const [outcome, errorText] of [
    ['failed', 'Otevření platby se nepodařilo. Zkuste to znovu.'],
    ['unsupported', 'Aktualizujte aplikaci a otevřete platbu znovu.'],
  ]) {
    const failed = await fixtureContext(browser, { native: true, nativeOutcome: outcome, width: 390 })
    await failed.page.goto(`${ADMIN_URL}/admin/billing`)
    await failed.page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
    const dialog = failed.page.getByRole('dialog')
    await dialog.getByRole('button', {
      name: manager.funding_policy.offers.find((offer) => offer.available && offer.action.enabled).action.label,
      exact: true,
    }).click()
    await dialog.getByText(errorText, { exact: true }).waitFor()
    assert.equal(new URL(failed.page.url()).pathname, '/admin/billing')
    assert.equal(failed.state.purchases, 1)
    report.push({ case: `native ${outcome} handoff explains recovery and keeps the dialog`, passed: true })
    await failed.context.close()
  }

  for (const canManage of [true, false]) {
    const designer = await fixtureContext(browser, { canManage, width: 390 })
    // The Assistant tab: New agent itself now opens on Simple setup.
    await designer.page.goto(`${ADMIN_URL}/admin/agents/new?mode=create`)
    const prompt = designer.page.locator('textarea:visible').last()
    await prompt.fill('Pomoz mi připravovat krátké zprávy o novinkách.')
    await prompt.press('Enter')
    const recovery = designer.page.getByTestId('billing-recovery').filter({ visible: true })
    await recovery.waitFor()
    // A manager is sent to add credits; a member is never sent to a page they cannot act on.
    if (canManage) assert.equal(await recovery.getByRole('link').getAttribute('href'), '/admin/billing')
    else assert.equal(await recovery.getByRole('link').count(), 0)
    await designer.page.waitForTimeout(350)
    await designer.page.screenshot({
      path: resolve(output, `designer-credit-${canManage ? 'manager' : 'member'}-notice-phone.png`), fullPage: true,
    })
    await designer.page.getByRole('button', { name: 'Nastavit ručně', exact: true }).click()
    await designer.page.waitForURL(/mode=configure/)
    await designer.page.waitForTimeout(350)
    await designer.page.screenshot({
      path: resolve(output, `designer-credit-${canManage ? 'manager' : 'member'}-phone.png`), fullPage: true,
    })
    await designer.page.reload()
    // Reload preserves the chosen manual mode; return through its real tab
    // before checking that the hidden conversation survived.
    await designer.page.getByRole('tab', { name: 'Vytvořit', exact: true }).click()
    await designer.page.getByText('Pomoz mi připravovat krátké zprávy o novinkách.', { exact: true })
      .filter({ visible: true }).first().waitFor()
    report.push({ case: `Designer ${canManage ? 'manager' : 'member'} recovery, manual configuration and saved conversation`, passed: true })
    await designer.context.close()
  }
  // A verified identity can still be refused or temporarily blocked by team access.
  for (const [code, copy] of [
    ['SERVICE_ACCESS_UNAVAILABLE', 'Přístup k týmu teď nemůžeme ověřit.'],
    ['SERVICE_ACCESS_DENIED', 'Přístup k týmu nebyl povolen.'],
  ]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.language', 'cs')
      sessionStorage.setItem('nessie.pendingExternalAuth', JSON.stringify({
        codeVerifier: 'synthetic-verifier', providerId: 'uoa', state: 'synthetic-state',
      }))
    })
    const baseline = createSidebarMenuFixtures()
    await context.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/providers') return route.fulfill({ json: { data: [{
        providerId: 'uoa', type: 'uoa', enabled: true, autoRedirect: false, label: 'Nessie',
      }] } })
      if (path === '/api/auth/session') return route.fulfill({
        status: code === 'SERVICE_ACCESS_DENIED' ? 403 : 503,
        json: { error: { code, message: 'Private upstream diagnostic' } },
      })
      if (path.includes('/auth/')) return route.fulfill({
        status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Unauthenticated' } },
      })
      return baseline.respond(route)
    })
    const page = await context.newPage()
    await page.goto(`${ADMIN_URL}/login?code=synthetic-code&state=synthetic-state`)
    await page.getByRole('alert').filter({ hasText: copy }).waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /Private upstream diagnostic|\bUOA\b/)
    await page.screenshot({ animations: 'disabled', path: resolve(output, `first-sign-in-${code}.png`), fullPage: true })
    report.push({ case: `first sign-in ${code} explains the actual cause`, passed: true })
    await context.close()
  }
  await verifyResponsiveBilling({ browser, fixtureContext, sourceFixtures, output, report })
} catch (error) {
  const pages = browser?.contexts().flatMap((context) => context.pages()) ?? []
  for (const [index, page] of pages.entries()) {
    if (page.isClosed()) continue
    await page.screenshot({ animations: 'disabled', path: resolve(output, `billing-failure-${index}.png`), fullPage: true })
    await writeFile(resolve(output, `billing-failure-${index}.txt`), await page.locator('body').innerText())
  }
  throw error
} finally {
  if (browser) await browser.close()
  await stopProcess(server)
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2))
}
console.log(JSON.stringify({ output, report }, null, 2))
