import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of the DeepTest screens over mock data, at 1280 and 390 px, into
 * `~/.nessie/testing/deep-test`. A design-approval suite: it asserts that each
 * state rendered without a page error and shows what it is for, then walks the
 * first-time path as a person would — verify, sign, start a project — and
 * checks that a security project stays closed to somebody who is not verified.
 */
const output = resolve(homedir(), '.nessie/testing/deep-test')
const HOME = '/dev/deeptest'
const ACCESS = 'identity=verified&agreement=signed'
const PAYMENTS = '/projects/payments/security'
const WEBSITE = '/projects/website/architecture'
const SCREENS = [
  { name: 'welcome', testId: 'deep-test-verify' },
  { name: 'welcome-checking', query: 'identity=checking', testId: 'deep-test-identity-checking' },
  { name: 'welcome-refused', query: 'identity=refused&reason=mismatch', testId: 'deep-test-identity-refused' },
  { name: 'welcome-verified', query: 'identity=verified', testId: 'deep-test-sign' },
  { name: 'welcome-asked', query: 'identity=verified&agreement=asked', testId: 'deep-test-agreement-asked' },
  { name: 'welcome-colleague', query: 'agreement=signed', testId: 'deep-test-step-open', text: 'Open Payments service' },
  { name: 'ask-to-sign', query: 'identity=verified&ask=1', testId: 'deep-test-ask-dialog', dialog: true },
  { name: 'agreement-sign', path: `${HOME}/agreement`, query: 'identity=verified', testId: 'deep-test-sign-form' },
  { name: 'agreement-unverified', path: `${HOME}/agreement`, testId: 'deep-test-agreement-draft' },
  { name: 'agreement-signed', path: `${HOME}/agreement`, query: ACCESS, testId: 'deep-test-agreement-signed' },
  { name: 'home', query: ACCESS, testId: 'deep-test-home', text: 'Checkout API' },
  { name: 'home-access', path: `${HOME}?tab=access`, query: ACCESS, testId: 'deep-test-access' },
  { name: 'home-empty', query: `${ACCESS}&projects=none`, testId: 'deep-test-home', text: 'No security projects yet' },
  { name: 'new-repository', query: `${ACCESS}&new=1`, testId: 'deep-test-new-project-dialog', dialog: true },
  { name: 'new-repository-git', query: `${ACCESS}&new=1&host=git`, testId: 'deep-test-new-project-dialog', dialog: true },
  { name: 'new-permission', query: `${ACCESS}&new=1&step=permission`, testId: 'deep-test-new-permission-next', dialog: true },
  { name: 'new-people', query: `${ACCESS}&new=1&step=people`, testId: 'deep-test-new-create', dialog: true },
  { name: 'new-ready', query: `${ACCESS}&new=1&step=ready`, testId: 'deep-test-new-ready', dialog: true },
  { name: 'example', path: `${HOME}/example`, testId: 'deep-test-example-notice' },
  { name: 'project-findings', path: PAYMENTS, query: ACCESS, testId: 'deep-test-decision-bar' },
  { name: 'project-findings-all', path: `${PAYMENTS}?show=all`, query: ACCESS, testId: 'deep-test-review',
    text: 'Order lookup does not check who is asking' },
  { name: 'project-checked', path: `${PAYMENTS}?tab=checked`, query: ACCESS, testId: 'deep-test-coverage' },
  { name: 'project-reviews', path: `${PAYMENTS}?tab=reviews`, query: ACCESS, testId: 'deep-test-review-stopped' },
  { name: 'project-running', path: '/projects/checkout/security', query: ACCESS, testId: 'deep-test-review-progress' },
  { name: 'project-preparing', path: '/projects/gateway/security', query: ACCESS, testId: 'deep-test-review-progress',
    text: 'Fetching git.northwind.example/mobile/gateway' },
  { name: 'project-not-reviewed', path: '/projects/gateway/security', query: `${ACCESS}&review=none`, testId: 'deep-test-review',
    text: 'No review yet' },
  { name: 'project-paused', path: '/projects/checkout/security', query: `${ACCESS}&review=paused`, testId: 'deep-test-track-card-security',
    text: 'is paused. Resume it to carry on.' },
  { name: 'project-stuck', path: '/projects/checkout/security', query: `${ACCESS}&review=stuck`, testId: 'deep-test-review-stuck',
    text: 'DeepTest can no longer read northwind/checkout-api' },
  { name: 'project-clean', path: PAYMENTS, query: `${ACCESS}&review=clean`, testId: 'deep-test-review', text: 'Nothing found' },
  { name: 'finding', path: `${PAYMENTS}/findings/order-lookup`, query: ACCESS, testId: 'deep-test-finding' },
  { name: 'finding-lowered', path: `${PAYMENTS}/findings/webhook-secret`, query: ACCESS, testId: 'deep-test-finding',
    text: 'A second reviewer lowered this from Critical to High.' },
  { name: 'finding-needs-you', path: `${PAYMENTS}/findings/refund-limit`, query: ACCESS, testId: 'deep-test-finding-needs-you',
    text: 'write the answer on ticket PAY-46' },
  { name: 'architecture', path: WEBSITE, testId: 'deep-test-decision-bar', text: 'findings to decide' },
  { name: 'architecture-by-rule', path: `${WEBSITE}?by=rule`, testId: 'deep-test-group-by' },
  { name: 'architecture-group', path: `${WEBSITE}?by=severity&in=${encodeURIComponent('architecture|severity|high')}`, testId: 'deep-test-open-group' },
  { name: 'architecture-ignored', path: `${WEBSITE}?show=ignored`, testId: 'deep-test-findings', text: 'Ignored by' },
  { name: 'architecture-import', path: WEBSITE, query: 'import=1', testId: 'deep-test-import-epics', dialog: true },
  { name: 'architecture-first', path: WEBSITE, query: 'review=none', testId: 'deep-test-start-first' },
  { name: 'architecture-start-first', path: WEBSITE, query: 'review=none&start=1', testId: 'deep-test-repository-fields', dialog: true },
  { name: 'architecture-start-again', path: WEBSITE, query: 'start=1', testId: 'deep-test-repository', dialog: true },
  { name: 'architecture-running', path: WEBSITE, query: 'review=running', testId: 'deep-test-review-progress' },
  { name: 'architecture-reading', path: WEBSITE, query: 'edit=0', testId: 'deep-test-findings' },
  { name: 'gate', path: PAYMENTS, query: 'agreement=signed', testId: 'deep-test-gate-verify' },
  { name: 'gate-checking', path: PAYMENTS, query: 'agreement=signed&identity=checking', testId: 'deep-test-gate-checking' },
  { name: 'projects-menu', path: '/projects', query: ACCESS, testId: 'project-payments', phoneOnly: true, menu: true },
  { name: 'dev-menu', path: '/dev', testId: 'dev-deeptest', phoneOnly: true, menu: true },
]
const address = (screen, extra = '') => `${ADMIN_URL}/e2e/deep-test/index.html?path=${
  encodeURIComponent(screen.path ?? HOME)}${screen.query ? `&${screen.query}` : ''}${extra}`

const admin = await startAdmin({ env: { NESSIE_DEEP_TEST_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  // A dev server that has just started compiles the whole page on its first request, which on a busy
  // machine takes minutes. That one request gets the time; every later one is held to the usual limit.
  const warm = await browser.newPage()
  const warmErrors = []
  warm.on('pageerror', (error) => warmErrors.push(error.stack ?? String(error)))
  warm.on('console', (message) => { if (message.type() === 'error') warmErrors.push(message.text()) })
  await warm.goto(address({}), { timeout: 900_000 })
  await warm.getByTestId('deep-test-verify').first().waitFor({ timeout: 300_000 }).catch((cause) => {
    throw new Error(`The welcome page never drew: ${warmErrors.join('\n') || 'it reported no error'}`, { cause })
  })
  await warm.close()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const screen of SCREENS) {
      if (screen.phoneOnly && width !== 390) continue
      // `shot=1` lets the page grow to its full height, so one picture holds all of it.
      await page.goto(address(screen, '&shot=1'), { timeout: 120_000 })
      const surface = screen.dialog ? page.getByRole('dialog') : screen.menu ? page.getByRole('navigation').first() : page.locator('main')
      await surface.getByTestId(screen.testId).filter({ visible: true }).first().waitFor({ timeout: 90_000 })
      if (screen.text) await surface.getByText(screen.text, { exact: false }).first().waitFor()
      await page.waitForTimeout(400)
      // A dialog is fixed to the window, so its picture is the window; a page's picture is the whole page.
      await page.screenshot({ animations: 'disabled', fullPage: !screen.dialog, path: resolve(output, `${screen.name}-${width}.png`) })
    }
    assert.deepEqual(errors, [], `no page errors at ${width}`)
    await context.close()
  }

  // The first-time path, pressed as a person would press it.
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const main = page.locator('main')
  const dialog = page.getByRole('dialog')

  await page.goto(address({}), { timeout: 120_000 })
  // Nothing past the first step can be done yet.
  await main.getByTestId('deep-test-verify').waitFor({ timeout: 90_000 })
  assert.equal(await main.getByTestId('deep-test-sign').count(), 0)
  assert.equal(await main.getByTestId('deep-test-new-project').count(), 0)

  // The example report opens without access, says it is one, and offers no actions.
  await main.getByTestId('deep-test-example-link').click()
  await main.getByTestId('deep-test-example-notice').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Review again' }).count(), 0)
  await main.getByRole('button', { name: 'Open Order lookup does not check who is asking' }).click()
  await main.getByTestId('deep-test-finding').waitFor()
  assert.equal(await page.getByRole('button', { name: /Open ticket/ }).count(), 0)
  await page.goto(address({}), { timeout: 120_000 })

  // Step 1: Stripe checks, and the page moves on by itself.
  await main.getByTestId('deep-test-verify').click()
  await main.getByTestId('deep-test-identity-checking').waitFor()
  await main.getByTestId('deep-test-sign').waitFor({ timeout: 10_000 })

  // Step 2: signing needs a role and both declarations.
  await main.getByTestId('deep-test-sign').click()
  const sign = main.getByTestId('deep-test-sign-submit')
  await sign.waitFor()
  assert.equal(await sign.isDisabled(), true)
  await main.getByLabel('Your role at Northwind Labs').fill('Head of Engineering')
  await main.getByLabel('I have the authority to sign this agreement for Northwind Labs.').check()
  assert.equal(await sign.isDisabled(), true)
  await main.getByLabel('Northwind Labs will use DeepTest only on software it owns or has written permission to test.').check()
  await sign.click()

  // Access is complete: the projects are listed, and the agreement names its signer.
  await main.getByTestId('deep-test-home').waitFor()
  assert.equal(await main.getAttribute('data-fixture-path'), HOME)
  await main.getByRole('tab', { name: 'Access' }).click()
  await main.getByText('Alex Morgan, Head of Engineering').waitFor()
  await main.getByRole('tab', { name: /Projects/ }).click()

  // Step 3: a repository on another Git server, the declaration, a name, and the project exists.
  await page.getByRole('button', { name: 'New project' }).first().click()
  await dialog.getByText('Another Git server', { exact: true }).click()
  const next = dialog.getByRole('button', { name: 'Continue' })
  assert.equal(await next.isDisabled(), true)
  await dialog.getByLabel('Repository address').fill('https://git.northwind.example/platform/ledger-core.git')
  await dialog.getByLabel('Read-only access token').fill('example-read-only-token')
  await next.click()
  const declared = dialog.getByTestId('deep-test-new-permission-next')
  assert.equal(await declared.isDisabled(), true)
  await dialog.getByRole('checkbox').check()
  await declared.click()
  assert.equal(await dialog.getByLabel('Project name').inputValue(), 'Ledger core')
  await dialog.getByTestId('deep-test-new-create').click()
  await dialog.getByTestId('deep-test-new-ready').waitFor()
  await dialog.getByTestId('deep-test-new-ready').getByRole('button', { name: 'Close' }).click()
  await main.getByText('Ledger core', { exact: true }).waitFor()

  // A finding opens on its own page, and Back returns to the list.
  await main.getByRole('button', { name: 'Open Payments service' }).click()
  await main.getByTestId('deep-test-list-all').click()
  await main.getByRole('button', { name: 'Open Order lookup does not check who is asking' }).click()
  await main.getByTestId('deep-test-finding').waitFor()
  assert.equal(await main.getAttribute('data-fixture-path'), `${PAYMENTS}/findings/order-lookup`)
  await page.getByRole('button', { name: 'Open ticket PAY-41' }).waitFor()
  assert.deepEqual(errors, [], 'no page errors on the first-time path')
  await context.close()

  // Sorting out an architecture review: put one finding aside and take that back, then make tickets of a whole
  // group, sorted into epics, and find them on the list of what has one.
  const sorting = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const review = await sorting.newPage()
  const reviewErrors = []
  review.on('pageerror', (error) => reviewErrors.push(String(error)))
  const list = review.locator('main')
  const undecided = () => list.getByTestId('deep-test-list-new').innerText()
  await review.goto(address({ path: WEBSITE }), { timeout: 120_000 })
  await list.getByTestId('deep-test-decision-bar').waitFor({ timeout: 90_000 })
  const before = await undecided()
  await list.getByRole('checkbox', { name: /^Select A payment that times out/ }).check()
  await list.getByTestId('deep-test-ignore').click()
  await review.waitForFunction((text) => document.querySelector('[data-testid=deep-test-list-new]')?.innerText !== text, before)
  await list.getByTestId('deep-test-list-ignored').click()
  await list.getByRole('checkbox', { name: /^Select A payment that times out/ }).check()
  await list.getByRole('button', { name: 'Stop ignoring' }).click()
  await list.getByTestId('deep-test-list-new').click()
  assert.equal(await undecided(), before, 'a finding taken back is to decide again')

  await list.getByTestId('deep-test-group-by').selectOption('severity')
  await list.getByRole('button', { name: /High/ }).first().click()
  await list.getByTestId('deep-test-open-group').waitFor()
  await list.getByTestId('deep-test-create-tickets').click()
  const importing = review.getByRole('dialog')
  await importing.getByTestId('deep-test-import-group').selectOption('rule')
  await importing.getByTestId('deep-test-import-epics').waitFor()
  await importing.getByTestId('deep-test-import-submit').click()
  await importing.getByTestId('deep-test-import-done').waitFor()
  await importing.getByRole('button', { name: 'Close' }).last().click()
  await list.getByTestId('deep-test-list-ticket').click()
  await list.getByTestId('deep-test-tickets-board').waitFor()
  await list.getByRole('button', { name: /High/ }).first().click()
  await list.getByText('A payment that times out is retried without a key').first().waitFor()

  // A finding opened from the list goes back to the same list.
  const listAddress = await list.getAttribute('data-fixture-path')
  await list.getByRole('button', { name: /^Open / }).first().click()
  await list.getByTestId('deep-test-finding').waitFor()
  assert.notEqual(await list.getAttribute('data-fixture-path'), listAddress)
  assert.deepEqual(reviewErrors, [], 'no page errors while sorting out a review')
  await sorting.close()

  // Somebody added to a security project who is not verified sees that it exists, and nothing in it.
  const locked = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const lockedPage = await locked.newPage()
  for (const path of [PAYMENTS, `${PAYMENTS}/findings/order-lookup`, '/projects/payments/board', '/projects/payments']) {
    await lockedPage.goto(address({ path, query: 'agreement=signed' }), { timeout: 120_000 })
    await lockedPage.locator('main').getByTestId('deep-test-gate-verify').waitFor({ timeout: 90_000 })
    assert.equal(await lockedPage.getByText('Order lookup does not check who is asking').count(), 0, `${path} shows no finding`)
    assert.equal(await lockedPage.getByTestId('project-payments-security').count(), 0, `${path} lists no sections`)
  }
  await lockedPage.locator('main').getByRole('button', { name: 'Set up in Dev › DeepTest' }).click()
  await lockedPage.locator('main').getByTestId('deep-test-verify').waitFor()
  await locked.close()
  console.log(`deep-test: pictures in ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
