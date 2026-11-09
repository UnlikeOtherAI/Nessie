import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, relative } from 'node:path'
import { createServer } from 'vite'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_PORT, ADMIN_URL, ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the checkout')
const base = process.env.FINANCE_SETTINGS_BASE === '1'
const baseRevision = 'a7fc3f39f6b78f5c4f119d01f241f4ca16827b98'
await mkdir(output, { recursive: true })
const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
  resolve: { alias: { '@nessie/executor-protocol': resolve(REPO_ROOT, 'executor/packages/protocol/src') } },
  cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-settings-${base ? 'base' : 'after'}`),
  optimizeDeps: { entries: ['e2e/finance-mock/index.html'] },
  plugins: base ? [{ name: 'pinned-settings-base', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (path.startsWith('admin/src/components/features/finance/') && /\.tsx?$/.test(path)) {
      return execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
    }
  } }] : [],
  server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
})
await server.listen()
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.equal(health.status, 200)
assert.match(await health.text(), /@vite\/client/)
const browser = await launchBrowser()
const receipts = []
let currentPage
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(), errors = [], requests = []
    currentPage = page
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`)
    const wait = async id => { await screen(id).waitFor(); await page.evaluate(() => document.fonts.ready) }
    const start = async (id, menu = false) => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${menu ? '&entry=menu' : ''}`,
        { waitUntil: 'domcontentloaded', timeout: 120000 })
      if (!menu || width === 1280) await wait(id)
      else await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
    }
    const capture = async name => {
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      receipts.push({ name, width, errors: [...errors], apiRequests: [...requests] })
    }
    const menu = async label => {
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await page.getByRole('button', { name: 'Finance menu', exact: true }).click()
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: label, exact: true }).click()
    }
    const back = async () => page.getByRole('button', { name: /^Back/ }).first().click()
    const row = async text => {
      await page.getByRole('row').filter({ hasText: text })
        .or(page.getByRole('button', { name: new RegExp(text) })).first().click()
    }
    await start('overview', true)
    await menu('Scheduled entries'); await wait('schedules')
    await row('Studio rent'); await wait('schedule')
    await page.getByRole('button', { name: 'Edit schedule', exact: true }).click(); await wait('schedule_new')
    await page.getByLabel('Amount · GBP', { exact: true }).fill('875.00')
    await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait('schedule')
    if (!base) await screen('schedule').getByText('£875.00', { exact: true }).waitFor()
    await capture('rent-saved')
    await page.getByRole('button', { name: 'Pause schedule', exact: true }).click(); await wait('schedule_paused')
    await page.getByRole('button', { name: 'Back to schedules', exact: true }).click(); await wait('schedules')
    await capture('schedules-paused')
    await row('Studio rent'); await wait(base ? 'schedule' : 'schedule_paused')
    if (!base) {
      await page.getByRole('button', { name: 'Review and resume', exact: true }).click(); await wait('schedule_resume')
      await page.getByLabel('Missed entry', { exact: true }).selectOption('Review the missed entry before recording')
      await page.getByRole('button', { name: 'Resume schedule', exact: true }).click(); await wait('software_missed_entry')
      await page.getByLabel('Amount · GBP', { exact: true }).fill('825.00')
      await page.getByRole('button', { name: 'Save transaction', exact: true }).click(); await wait('software_missed_saved')
      await capture('missed-entry-saved')
      await page.getByRole('button', { name: 'View transaction', exact: true }).click(); await wait('transaction')
      await screen('transaction').getByText('-£825.00', { exact: true }).waitFor()
    }
    await start('schedule_custom')
    await page.getByLabel('Every', { exact: true }).fill('0')
    await page.getByRole('button', { name: 'Save schedule', exact: true }).click()
      if (!base) {
        await page.getByRole('alert').filter({ hasText: 'interval of at least 1' }).waitFor()
        assert.equal(await page.getByRole('button', { name: 'Check invalid interval', exact: true }).count(), 0)
      }
    await capture('schedule-invalid')
    if (base) {
      await start('schedule_custom')
      await page.getByLabel('Every', { exact: true }).fill('7')
      await page.getByLabel('Ends', { exact: true }).selectOption('After a number of entries')
      await page.getByLabel('Number of entries when limited', { exact: true }).fill('2')
      await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait('schedule_custom_saved')
      await capture('custom-saved')
    }
    if (!base) {
      await page.getByLabel('Every', { exact: true }).fill('7')
      await page.getByLabel('Ends', { exact: true }).selectOption('After a number of entries')
      await page.getByLabel('Number of entries when limited', { exact: true }).fill('2')
      await page.getByLabel('Ends', { exact: true }).selectOption('Never')
      await page.getByLabel('Ends', { exact: true }).selectOption('After a number of entries')
      assert.equal(await page.getByLabel('Number of entries when limited', { exact: true }).inputValue(), '2')
      await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait('schedule_custom_saved')
      await screen('schedule_custom_saved').getByText(/2026-11-09, 2026-11-16/).first().waitFor()
      await capture('custom-saved')
      await menu('Scheduled entries'); await wait('schedules')
      await page.getByRole('button', { name: 'New schedule', exact: true }).click(); await wait('schedule_new')
      await page.getByLabel('Name', { exact: true }).fill('Cyclic fee')
      await page.getByLabel('Amount · GBP', { exact: true }).fill('50.00')
      await page.getByLabel('Repeats', { exact: true }).selectOption('Yearly'); await wait('schedule_yearly')
      await page.getByLabel('Month', { exact: true }).fill('6')
      await page.getByLabel('Day', { exact: true }).fill('15')
      await page.getByLabel('Ends', { exact: true }).selectOption('After a number of entries')
      await page.getByLabel('Number of entries when limited', { exact: true }).fill('1')
      await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait('schedule_yearly_saved')
      await screen('schedule_yearly_saved').getByText(/2027-06-15/).first().waitFor()
      await capture('yearly-created')
      await menu('Scheduled entries'); await wait('schedules')
      await page.getByRole('button', { name: 'Next page', exact: true }).click()
      await row('Cyclic fee'); await wait('schedule_yearly_saved')
    }
    await start('schedules_no_matches')
    await page.getByLabel('Search', { exact: true }).fill('Studio rent')
    if (!base) {
      await screen('schedules_no_matches').getByText('Studio rent', { exact: true }).waitFor()
      assert.equal(await page.getByLabel('Search', { exact: true }).inputValue(), 'Studio rent')
    }
    await capture('schedule-search-recovered')
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click(); await wait('schedules')
    await row('Weekly entry'); await wait('schedule_weekly_saved')
    await page.getByRole('button', { name: 'Edit schedule', exact: true }).click(); await wait('schedule_weekly')
    await page.getByRole('checkbox', { name: 'Wednesday', exact: true }).uncheck()
    await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait('schedule_weekly_saved')
    if (!base) await screen('schedule_weekly_saved').getByText(/2026-11-09, 2026-11-16, 2026-11-23/).waitFor()
    await capture('weekly-saved')
    await start('schedules')
    await row('Software subscription'); await wait('schedule_failed')
    await page.getByRole('button', { name: 'Choose an active account', exact: true }).click()
    await wait('software_schedule_edit')
    await page.getByLabel('Account', { exact: true }).selectOption('Main account · GBP')
    await page.getByLabel(base ? 'Amount · EUR' : 'Amount · GBP', { exact: true }).fill('41.25')
    await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait('software_schedule_fixed')
    if (!base) await screen('software_schedule_fixed').getByText(/£41.25/).waitFor()
    await capture('software-repaired')
    if (!base) {
      await page.getByRole('button', { name: 'Pause schedule', exact: true }).click(); await wait('software_schedule_paused')
      await menu('Scheduled entries'); await wait('schedules')
      await row('Software subscription'); await wait('software_schedule_paused')
      await capture('software-paused')
      await page.getByRole('button', { name: 'Review and resume', exact: true }).click(); await wait('software_schedule_edit')
      await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait('software_schedule_fixed')
      await page.getByRole('button', { name: 'Review missed entry', exact: true }).click(); await wait('software_missed_entry')
      await page.getByLabel('Type', { exact: true }).selectOption('Transfer')
      await page.getByLabel('Account', { exact: true }).selectOption('Euro account · EUR')
      await page.getByLabel('Amount · EUR', { exact: true }).fill('29.00')
      await page.getByLabel('To', { exact: true }).selectOption('Main account · GBP')
      await page.getByLabel('Amount received', { exact: true }).fill('25.23')
      await page.getByLabel('Note', { exact: true }).fill('Reviewed conversion')
      await page.getByRole('button', { name: 'Save transaction', exact: true }).click(); await wait('software_missed_saved')
      await page.getByRole('button', { name: 'View transaction', exact: true }).click(); await wait('transaction')
      await screen('transaction').getByText('Reviewed conversion', { exact: true }).waitFor()
      await capture('scheduled-transfer-record')
    }
    await start('templates')
    await page.getByRole('button', { name: 'New template', exact: true }).click(); await wait('template_edit')
    await page.getByLabel('Template name', { exact: true }).fill('Annual licence')
    await page.getByLabel('Default amount · GBP', { exact: true }).fill('90.00')
    await page.getByRole('button', { name: 'Save template', exact: true }).click(); await wait('templates')
    await capture('templates-saved')
    if (!base) {
      await page.locator('[data-finance-node="finance-template-edit-template-1"]').click(); await wait('template_edit')
      assert.equal(await page.getByLabel('Template name', { exact: true }).inputValue(), 'Annual licence')
      await page.getByLabel('Template name', { exact: true }).fill('Discard me')
      await back(); await wait('templates')
      await page.locator('[data-finance-node="finance-template-edit-template-1"]').click(); await wait('template_edit')
      await page.getByRole('button', { name: 'Use now', exact: true }).click(); await wait('transaction_new')
      assert.equal(await page.getByLabel('Amount · GBP', { exact: true }).inputValue(), '90.00')
    }
    await start('preferences')
    await row('Categories and tags'); await wait('categories')
    await page.getByRole('button', { name: 'New category', exact: true }).click(); await wait('category_new')
    await page.getByLabel('Name', { exact: true }).fill('Training')
    await page.getByRole('button', { name: 'Save category', exact: true }).click(); await wait('categories')
    if (base) await page.locator('[data-finance-node="local-category-1"]').click()
    else await page.locator('[data-finance-node="finance-category-open-category-1"]').click()
    await wait('category_edit')
    await page.getByRole('button', { name: 'Archive category', exact: true }).click(); await wait('category_archive')
    await capture('category-archive-subject')
    if (!base) {
      await page.getByRole('button', { name: 'Keep category', exact: true }).click(); await wait('categories')
      await page.locator('[data-finance-node="finance-category-open-category-1"]').click(); await wait('category_edit')
      await page.getByRole('button', { name: 'Archive category', exact: true }).click(); await wait('category_archive')
      await page.getByLabel('Replacement for new suggestions', { exact: true }).selectOption('Travel')
      await page.getByRole('button', { name: 'Archive Training', exact: true }).click(); await wait('categories')
      await page.getByText('Training · Archived', { exact: true }).scrollIntoViewIfNeeded()
      await capture('category-archived')
    } else {
      await page.getByRole('button', { name: 'Archive category', exact: true }).click(); await wait('categories')
      await capture('category-archived')
    }
    await start('exchange_rates')
    await page.getByRole('button', { name: 'Add or correct a dated rate', exact: true }).click()
    await wait('exchange_rate_edit')
    await page.getByLabel('Rate: 1 EUR in GBP', { exact: true }).fill('Infinity')
    await page.getByRole('button', { name: 'Save rate', exact: true }).click()
    if (!base) await page.getByRole('alert').filter({ hasText: 'finite positive' }).waitFor()
    await capture('rate-invalid')
    if (base) await start('exchange_rate_edit')
    await page.getByLabel('Rate: 1 EUR in GBP', { exact: true }).fill('0.87')
    await page.getByRole('button', { name: 'Save rate', exact: true }).click()
    await wait(base ? 'report_income' : 'exchange_rates')
    if (base) await page.getByRole('button', { name: 'Review conversion rate', exact: true }).click()
    await wait('exchange_rates'); await capture('rate-corrected-list')
    if (!base) {
      await page.getByRole('button', { name: 'Add or correct a dated rate', exact: true }).click()
      await wait('exchange_rate_edit')
      await page.getByLabel('Rate: 1 EUR in GBP', { exact: true }).fill('0.90')
      await page.getByRole('button', { name: 'Cancel', exact: true }).click(); await wait('exchange_rates')
      await page.getByRole('button', { name: 'Add or correct a dated rate', exact: true }).click()
      await wait('exchange_rate_edit')
      assert.equal(await page.getByLabel('Rate: 1 EUR in GBP', { exact: true }).inputValue(), '0.87')
      await page.getByRole('button', { name: 'Cancel', exact: true }).click(); await wait('exchange_rates')
    }
    await menu('Reports'); await wait('reports')
    await row('Income and spending'); await wait('report_income')
    await capture('rate-converted-report')
    await start('reporting_preferences')
    await page.getByLabel('Reporting currency', { exact: true }).selectOption('CZK')
    await page.getByLabel('Reporting timezone', { exact: true }).selectOption('Europe/Prague')
    await page.getByLabel('Financial year begins', { exact: true }).selectOption('April')
    await page.getByRole('button', { name: 'Save preferences', exact: true }).click(); await wait('preferences')
    await menu('Reports'); await wait('reports')
    if (!base) assert.equal(await page.getByLabel('Reporting currency', { exact: true }).inputValue(), 'CZK')
    await capture('report-preference-default')
    if (!base) {
      await menu('Preferences'); await wait('preferences')
      await row('Reporting'); await wait('reporting_preferences')
      await page.getByLabel('Reporting currency', { exact: true }).selectOption('EUR')
      await back(); await wait('preferences')
      await row('Reporting'); await wait('reporting_preferences')
      assert.equal(await page.getByLabel('Reporting currency', { exact: true }).inputValue(), 'CZK')
    }
    await start('tags')
    await page.getByLabel('New tag', { exact: true }).fill('December')
    await page.getByRole('button', { name: 'Save tag', exact: true }).click(); await wait('tags_saved')
    if (!base) await page.getByRole('status').filter({ hasText: 'December is available' }).waitFor()
    await capture('tag-saved')
    await start('connections')
    await row('Studio mailbox'); await wait('connection_reconnect')
    await page.getByRole('button', { name: 'Reconnect account', exact: true }).click(); await wait('connection_return')
    await page.getByRole('button', { name: 'Check connection', exact: true }).click(); await wait('connections')
    if (!base) await screen('connections').getByText('Connected', { exact: true }).nth(1).waitFor()
    await capture('connection-restored')
    await start('software_missed_entry')
    await page.getByLabel('Type', { exact: true }).selectOption('Balance adjustment')
    await page.getByLabel('Amount · EUR', { exact: true }).fill('-5.00')
    await page.getByRole('button', { name: 'Save transaction', exact: true }).click(); await wait('software_missed_saved')
    if (!base) await screen('software_missed_saved').getByText(/-€5.00/).waitFor()
    await capture('scheduled-adjustment-saved')
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ base, revision: base ? baseRevision
    : process.env.FINANCE_SOURCE_REVISION ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  dirty: !base && Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
  environment: 'Maxis Windows · headless Chrome · local Vite · no API', receipts }, null, 2))
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') })
    await writeFile(resolve(output, 'failure.txt'), `${error}\n${await currentPage.locator('body').ariaSnapshot()}`)
  }
  throw error
} finally { await browser.close(); await server.close() }
