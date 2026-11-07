import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'
import { inventoryFinanceSource } from './adversarial-source.mjs'

// Local, headless review replay. Deliberately outside the CI/package-test path.
// It reports every failed expectation instead of stopping at the first defect.
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR to a dedicated audit artifact directory')
await mkdir(output, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const inventory = await inventoryFinanceSource(output)
const cases = [{ id: 'source-parity', passed: inventory.pages === 1094 && inventory.parityErrors.length === 0,
  expected: 'All 1,094 source layouts, hashes, nodes and image bytes survive compilation', observed: inventory }]
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const capture = async (page, id) => {
  const screenshot = `${id}.png`
  await page.screenshot({ path: resolve(output, screenshot), animations: 'disabled' })
  await writeFile(resolve(output, `${id}.txt`), await page.locator('body').ariaSnapshot())
  return screenshot
}
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const requests = [], errors = []
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    page.on('pageerror', error => errors.push(String(error)))
    const at = async id => {
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`)
      await at(id)
    }
    const click = async (label, id) => {
      await page.getByRole('button', { name: label, exact: true }).click()
      await at(id)
    }
    if (width === 390) {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html`)
      await page.getByRole('navigation', { name: 'Main navigation', exact: true })
        .getByRole('button', { name: 'Finance', exact: true }).click()
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: 'Overview', exact: true }).click()
      await at('overview')
      await click('Switch team', 'team_switch')
      await click('Discard edits and switch to Retail', 'team_other')
      await click('Start Retail setup', 'retail_empty')
    } else {
      await start('access_lost')
      await click('Choose another team', 'permitted_teams')
      await click('Open Retail', 'retail_empty')
    }
    await page.getByRole('button', { name: 'Reset mock data', exact: true }).click()
    const retailBefore = await capture(page, `retail-before-${width}`)
    if (width === 390) {
      await page.getByRole('navigation', { name: 'Main navigation', exact: true })
        .getByRole('button', { name: 'Finance', exact: true }).click()
    }
    const receiptLink = page.getByRole('navigation', { name: 'Finance', exact: true })
      .getByRole('link', { name: 'Receipts', exact: true })
    const destination = await receiptLink.getAttribute('href')
    await receiptLink.click()
    await at(destination.split('/').at(-1))
    cases.push({ id: 'retail-menu-continuity', width, passed: destination === '/finance/retail_receipts',
      expected: '/finance/retail_receipts', observed: destination,
      screenshots: [retailBefore, await capture(page, `retail-after-${width}`)] })
    if (width === 1280) {
      await start('permission_readonly')
      const readOnlyLink = page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: 'Receipts', exact: true })
      const readOnlyDestination = await readOnlyLink.getAttribute('href')
      await readOnlyLink.click()
      await at(readOnlyDestination.split('/').at(-1))
      cases.push({ id: 'readonly-menu-continuity', width, passed: readOnlyDestination === '/finance/readonly_receipts',
        expected: '/finance/readonly_receipts', observed: readOnlyDestination,
        screenshots: [await capture(page, `readonly-after-${width}`)] })
    }
    await start('office_email_review')
    await click('View retained original', 'office_email_source')
    const sourceBack = page.getByRole('button', { name: /^Back(?: |$)/ })
    const hiddenBack = await sourceBack.count() > 1
    const before = await capture(page, `conditional-back-before-${width}`)
    if (hiddenBack) {
      await page.getByRole('button', { name: 'Back', exact: true }).last().click()
      await at('office_email_ready')
    }
    cases.push({ id: 'conditional-header-back', width, passed: !hiddenBack,
      expected: 'Only the shared Back is available while office_email_is_ready is false',
      observed: hiddenBack ? 'An extra Back opens office_email_ready without marking ready' : 'No extra Back',
      screenshots: [before, await capture(page, `conditional-back-after-${width}`)] })
    if (!hiddenBack) {
      await sourceBack.click()
      await at('office_email_review')
      cases.push({ id: 'conditional-header-back-target', width, passed: true,
        expected: 'office_email_review', observed: 'office_email_review' })
    }

    await start('agent_request')
    await page.getByLabel('Message', { exact: true }).fill('Review this sample receipt')
    await click('Send message', 'agent_received')
    const actorBack = page.getByRole('button', { name: /^Back(?: |$)/ })
    const wrongActor = await actorBack.count() > 1
    if (wrongActor) {
      await page.getByRole('button', { name: 'Back', exact: true }).last().click()
      await at('agent_personal')
    }
    cases.push({ id: 'conditional-agent-back', width, passed: !wrongActor,
      expected: 'CFO conversation has no personal-assistant Back action',
      observed: wrongActor ? 'Extra Back opens agent_personal from the CFO conversation' : 'No extra Back',
      screenshots: [await capture(page, `cfo-back-after-${width}`)] })
    if (!wrongActor) {
      await actorBack.click()
      await at('agent_request')
      cases.push({ id: 'conditional-actor-back-target', width, passed: true,
        expected: 'agent_request', observed: 'agent_request' })
    }

    await start('receipt_review')
    await page.getByLabel('Supplier', { exact: true }).fill('THIS EDIT MUST BE DISCARDED')
    await click('Leave without saving', 'unsaved_receipt')
    await click('Discard my edits', 'review_queue')
    await click('Review OfficeLab', 'receipt_review')
    const supplier = await page.getByLabel('Supplier', { exact: true }).inputValue()
    cases.push({ id: 'discard-local-edits', width, passed: supplier === 'OfficeLab', expected: 'OfficeLab',
      observed: supplier, screenshots: [await capture(page, `discard-after-${width}`)] })
    await page.getByLabel('Supplier', { exact: true }).fill('Saved local supplier')
    await click('Save changes', 'receipt_saved')
    await click('Continue reviewing', 'receipt_review')
    await page.getByLabel('Supplier', { exact: true }).fill('Later unsaved supplier')
    await click('Leave without saving', 'unsaved_receipt')
    await click('Discard my edits', 'review_queue')
    await click('Review OfficeLab', 'receipt_review')
    const restored = await page.getByLabel('Supplier', { exact: true }).inputValue()
    cases.push({ id: 'discard-restores-last-save', width, passed: restored === 'Saved local supplier',
      expected: 'Saved local supplier', observed: restored })

    await start('receipt_filters')
    await page.getByLabel('Supplier', { exact: true }).fill('CLEARED FILTER')
    await click('Apply filters', 'receipt_filtered')
    await click('Clear filters', 'receipts')
    await click('Filters', 'receipt_filters')
    const filter = await page.getByLabel('Supplier', { exact: true }).inputValue()
    cases.push({ id: 'clear-filter-edits', width, passed: filter !== 'CLEARED FILTER',
      expected: 'Cleared/default filter state', observed: filter,
      screenshots: [await capture(page, `clear-filters-after-${width}`)] })
    cases.push({ id: 'mock-boundary', width, passed: requests.length === 0 && errors.length === 0, requests, errors })
    await context.close()
  }
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 }, locale })
    await context.addInitScript(language => localStorage.setItem('nessie.language', language), locale)
    const page = await context.newPage()
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=overview`)
    const catalogue = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/finance.json`), 'utf8'))
    await page.getByRole('button', { name: catalogue.reset, exact: true }).waitFor()
    await page.locator('[data-finance-node="button_16270"]').waitFor()
    const menu = await page.locator('[data-finance-node="button_16270"]').innerText()
    const team = await page.locator('[data-finance-node="button_16269"]').innerText()
    cases.push({ id: 'translated-mock-navigation', locale,
      passed: menu === catalogue.financeMenu && team === catalogue.switchTeam,
      expected: 'Translated navigation and mock-team controls; imported financial copy may stay English',
      observed: { menu, team, reset: catalogue.reset },
      screenshots: [await capture(page, `locale-${locale}`)] })
    await context.close()
  }
} finally {
  await browser.close()
  await server.close()
  await writeFile(resolve(output, 'adversarial-results.json'), JSON.stringify({ revision, inventory, cases }, null, 2))
}
const failures = cases.filter(result => !result.passed)
console.log(JSON.stringify({ revision, inventory, cases: cases.length, failures: failures.length }, null, 2))
process.exitCode = failures.length ? 1 : 0
