import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../../navigation/lib/config.mjs'
import { startFinanceAuditServer } from './server.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set external FINANCE_EVIDENCE_DIR')
await mkdir(output, { recursive: true })
const results = { revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), observations: [], errors: [] }
const server = await startFinanceAuditServer()
const browser = await launchBrowser()
try {
  assert.equal((await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)).status, 200)
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    page.on('pageerror', error => results.errors.push(String(error)))
    const screen = async id => {
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByText('Loading mock screen', { exact: true }).waitFor({ state: 'detached' })
    }
    const at = async (id, assistant = false) => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${assistant ? '&assistant=1' : ''}`, { timeout: 180_000 })
      await screen(id)
    }
    const body = () => page.locator('[data-finance-screen]')
    const note = async id => results.observations.push({ width, id, actual: await body().innerText() })
    const shot = async name => page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
    for (const [id, label] of [['receipts', 'Search receipts'], ['invoices', 'Search invoices'], ['suppliers', 'Search suppliers']]) {
      await at(id)
      const before = await body().getByRole('button').allTextContents()
      await page.getByLabel(label, { exact: true }).fill('zz-no-existing-entry-04')
      await page.getByLabel(label, { exact: true }).press('Enter')
      results.observations.push({ width, id: '04-004', surface: id,
        rowsUnchanged: JSON.stringify(before) === JSON.stringify(await body().getByRole('button').allTextContents()) })
    }
    await at('report_balances')
    await note('report-balances')
    await shot('report-balances')
    await at('report_activity')
    await note('report-activity')
    await shot('report-activity')
    await page.getByRole('button', { name: 'Inspect transactions', exact: true }).click()
    await screen('transactions')
    await at('report_loading')
    await page.getByRole('button', { name: 'Check report', exact: true }).click()
    await screen('report_income')
    await at('analysis_new')
    await page.getByRole('button', { name: 'Preview chart', exact: true }).click()
    await screen('analysis_chart')
    await page.getByRole('button', { name: 'Save analysis', exact: true }).click()
    await screen('analysis')
    await note('analysis-default-save')
    await at('agent_export_failed')
    await page.getByRole('button', { name: 'Retry this request', exact: true }).click()
    await screen('agent_export_running')
    await note('export-retry')
    await at('agent_file_downloaded')
    await note('04-009')
    await shot('implementation-copy-download')
    await at('agent_denied')
    await page.getByRole('button', { name: 'Choose agent access', exact: true }).click()
    await screen('agent_access')
    const permission = page.getByRole('checkbox', { name: 'Create and edit permitted financial records', exact: true })
    await permission.uncheck()
    await page.getByRole('button', { name: 'Save access', exact: true }).click()
    await screen('preferences')
    await page.locator('[data-finance-node="section_1439"]').click()
    await screen('agent_access')
    assert.equal(await permission.isChecked(), false)
    await note('access-choice-retained')
    await at('receipt_filters', true)
    await page.getByLabel('Supplier', { exact: true }).fill('Scoped audit value')
    await page.evaluate(() => window.__financeFixtureRetireTeam())
    assert.equal(await page.getByLabel('Supplier', { exact: true }).inputValue(), 'OfficeLab')
    await note('team-content-retirement')
    await at('agent_report_request', true)
    await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
    const invoke = (name, input = {}) => page.evaluate(async ([name, input]) =>
      window.__financeNativeTools.get(`nessie_site_agent.${name}`).execute(input, { signal: new AbortController().signal }), [name, input])
    const observed = await invoke('page_inspect')
    const field = observed.value.controls.find(control => control.name === 'Question or requested file')
    const back = observed.value.controls.find(control => control.name === 'Return to report')
    assert.equal((await invoke('page_click', { ref: back.ref })).status, 'dispatched')
    await screen('report_income')
    const stale = await invoke('page_fill', { fields: [{ ref: field.ref, value: 'Retired reference' }] })
    assert.equal(stale.status, 'failed')
    results.observations.push({ width, id: 'webmcp-stale', actual: stale })
    await context.close()
  }
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale })
    await context.addInitScript(language => localStorage.setItem('nessie.language', language), locale)
    const page = await context.newPage()
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`, { timeout: 180_000 })
    const catalogue = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/finance.json`), 'utf8'))
    const nav = page.getByRole('navigation', { name: catalogue.title, exact: true })
    for (const key of ['overview', 'receipts', 'transactions', 'accounts', 'invoices', 'suppliers', 'schedules', 'reports', 'preferences']) {
      await nav.getByRole('link', { name: catalogue.menu[key], exact: true }).waitFor()
    }
    results.observations.push({ id: 'translated-navigation', locale, status: 'verified' })
    await context.close()
  }
  assert.deepEqual(results.errors, [])
} catch (error) {
  results.errors.push({ error: String(error), stack: error.stack })
  throw error
} finally {
  await writeFile(resolve(output, 'remaining-results.json'), JSON.stringify(results, null, 2))
  await browser.close()
  await server.close()
}
