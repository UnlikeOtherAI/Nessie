import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from './business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const base = process.env.FINANCE_CONFIGURATION_BASE === '1'
const baseRevision = 'dd698b89b23f20b625c31f68298fd201045b7304'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = { head: base ? baseRevision : git('rev-parse', 'HEAD'),
  tree: git('rev-parse', `${base ? baseRevision : 'HEAD'}^{tree}`), status: git('status', '--short'),
  base, host: process.env.COMPUTERNAME, node: process.version }
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ immutableRevision: base ? baseRevision : undefined,
  cacheName: `configuration-${base ? 'before' : 'after'}` })
const results = []
let browser, active
try {
  const response = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.equal(response.status, 200); assert.match(await response.text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    console.log(`Configuration ${base ? 'baseline observations' : 'acceptance'} at ${width}px`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(), errors = [], requests = []
    active = page; page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const ready = async id => {
      await screen(id).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      await page.evaluate(async () => {
        await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
    }
    const data = () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let value
      updateFinanceMock(current => { value = structuredClone(current); return current })
      return value
    })
    const button = name => page.getByRole('button', { name, exact: true })
    const click = async name => button(name).click()
    const settled = () => page.evaluate(async () =>
      (await import('/src/navigation/transition-state.ts')).whenStackSettled())
    const close = async () => {
      await page.getByRole('dialog').last().getByRole('button', { name: 'Close', exact: true }).click()
      await settled()
    }
    const back = async () => {
      await page.getByRole('button', { name: /^Back from / }).click()
      await settled()
    }
    const menu = async name => {
      for (let i = 0; i < 6 && await page.getByRole('dialog').count(); i++) await close()
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await click('Finance menu')
        await settled()
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
      await ready(name === 'Scheduled entries' ? 'schedules' : name.toLowerCase())
    }
    const start = async name => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu&assistant=1`)
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
      await ready(name === 'Scheduled entries' ? 'schedules' : name.toLowerCase())
    }
    const row = async name => page.getByRole('row').filter({ hasText: name })
      .or(page.getByRole('button').filter({ hasText: name })).first().click()
    const field = label => page.getByLabel(label, { exact: true }).and(page.locator(':not([inert] *)'))
    const capture = async name => {
      await page.mouse.move(0, 0)
      const owner = page.getByRole('dialog').count().then(count => count
        ? page.getByRole('dialog').last().locator('.overflow-y-auto').last() : page.locator('.admin-page-body:visible').last())
      const scroller = await owner
      if (await scroller.count()) await scroller.evaluate(element => { element.scrollTop = 0 })
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      const overflow = await scroller.count() ? await scroller.evaluate(element => element.scrollHeight > element
        .clientHeight + 1) : false
      if (overflow) {
        await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
        await page.screenshot({ path: resolve(output, `${name}-lower-${width}.png`), animations: 'disabled' })
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, name)
      const snapshot = await data()
      results.push({ name, width, overflow, route: await page.locator('main[data-pathname]').getAttribute('data-pathname'),
        text: await page.locator('[data-finance-screen]:not([inert] *)').filter({ visible: true }).innerText(),
        settings: snapshot.records.settings, movements: snapshot.records.movements, rates: snapshot.records.rates,
        report: snapshot.records.reports.current, errors: [...errors], apiRequests: [...requests] })
    }
    const invoke = (name, input = {}) => page.evaluate(async ([name, input]) =>
      window.__financeNativeTools.get(`nessie_site_agent.${name}`).execute(input,
        { signal: new AbortController().signal }), [name, input])
    const webFill = async (name, value) => {
      await field(name).scrollIntoViewIfNeeded()
      await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
      const snapshot = await invoke('page_inspect', { limit: 200 })
      assert.equal(snapshot.status, 'observed')
      const control = snapshot.value.controls.find(control => control.name === name && control.operations.includes('fill'))
      assert.ok(control, JSON.stringify(snapshot.value.controls))
      const result = await invoke('page_fill', { fields: [{ ref: control.ref, value }] })
      assert.equal(result.status, 'dispatched', JSON.stringify(result))
      assert.equal(await field(name).inputValue(), value)
    }

    await start('Preferences'); await row('Categories'); await ready('categories')
    await click('New category'); await ready('category_new')
    await field('Name').fill(''); await click('Save category'); await ready('category_new')
    await page.getByRole('alert').filter({ hasText: 'category' }).waitFor(); await capture('category-invalid')
    await field('Name').fill('Bank interest'); await field('Type').selectOption('Income')
    await capture('income-category-editor'); await click('Save category'); await ready('categories')
    await menu('Transactions'); await click('New transaction'); await ready('transaction_new')
    await field('Type').selectOption('Income'); await field('Category').selectOption({ label: 'Bank interest' })
    await field('Amount · GBP').fill('0'); await click('Save transaction'); await ready('transaction_new')
    await capture('income-invalid'); await field('Amount · GBP').fill('17.29')
    await capture('configured-income-form'); await click('Save transaction')
    await ready(base ? 'transaction_new' : 'transaction'); await capture('configured-income-result')
    if (!base) {
      const current = await data(), movement = current.records.movements[current.records.ledger.selectedMovementId]
      assert.equal(movement.categoryId, 'category-1'); assert.equal(movement.category, 'Bank interest')
      await menu('Preferences'); await row('Categories'); await row('Bank interest'); await ready('category_edit')
      await field('Name').fill('Discard this name'); await close(); await ready('categories')
      await row('Bank interest'); await ready('category_edit'); assert.equal(await field('Name').inputValue(), 'Bank interest')
      await field('Name').fill('Interest received'); await click('Save category'); await ready('categories')
      await menu('Transactions'); await click('New transaction'); await ready('transaction_new')
      await field('Type').selectOption('Income'); await field('Category').selectOption({ label: 'Interest received' })
      await back(); await ready('transactions')
    }

    await start('Scheduled entries'); await row('Software subscription'); await ready('schedule_failed')
    await click('Choose an active account'); await ready('software_schedule_edit')
    await field('Account').selectOption({ label: 'Main account · GBP' }); await click('Save schedule')
    await ready('software_schedule_fixed'); await menu('Accounts'); await row('Main account'); await ready('account')
    await click('Edit account'); await ready('account_edit'); await field('Name').fill('Operating bank')
    await click('Save account'); await ready('account'); await menu('Scheduled entries')
    await row('Software subscription'); await ready('software_schedule_fixed'); await capture('renamed-schedule')
    await click('Review missed entry'); await ready('software_missed_entry'); await capture('renamed-occurrence-form')
    await click('Save transaction'); await ready(base ? 'software_missed_entry' : 'software_missed_saved')
    await capture('renamed-occurrence-result')
    if (!base) {
      assert.equal((await data()).records.movements['schedule-software-2026-11-01'].accountId, 'main')
      await menu('Scheduled entries'); await row('Software subscription'); await click('Review missed entry')
      await ready('software_missed_saved')
      assert.equal(Object.keys((await data()).records.movements).filter(id => id === 'schedule-software-2026-11-01').length, 1)
    }

    await start('Reports'); await field('From').fill('2026-11-02'); await field('To').fill('2026-11-02')
    await field('Reporting currency').selectOption('CZK'); await row('Income and spending'); await ready('report_income')
    await click('Review rates'); await ready('exchange_rates')
    await click('Add or correct a dated rate'); await ready('exchange_rate_edit'); await capture('dated-rate-choices')
    const fromOptions = await field('From currency').locator('option').allTextContents()
    if (base) assert.equal(fromOptions.includes('GBP'), false)
    else {
      await field('From currency').selectOption('GBP'); await field('To currency').selectOption('CZK')
      await field('Rate: 1 GBP in CZK').fill('0'); await click('Save rate'); await ready('exchange_rate_edit')
      await page.getByRole('alert').waitFor(); await capture('dated-rate-invalid')
      await webFill('Rate: 1 GBP in CZK', '29.0000'); await capture('dated-rate-form')
      await click('Save rate'); await ready('report_income'); await capture('dated-rate-report')
      const report = (await data()).records.reports.current
      assert.ok(report.sources.filter(source => source.currency === 'GBP').every(source => !source.exclusion))
      await click('Review rates'); await click('Add or correct a dated rate'); await ready('exchange_rate_edit')
      assert.equal(await field('From currency').inputValue(), 'GBP'); assert.equal(await field('Rate: 1 GBP in CZK').inputValue(), '29.0000')
      await field('Rate: 1 GBP in CZK').fill('99'); await click('Cancel'); await ready('exchange_rates')
      await click('Add or correct a dated rate'); assert.equal(await field('Rate: 1 GBP in CZK').inputValue(), '29.0000')
      await close()
    }

    await start('Preferences'); await row('Reporting currency, year and timezone'); await ready('reporting_preferences')
    await field('Financial year begins').selectOption('April'); await capture('financial-year-form')
    if (!base) {
      await webFill('Financial year start day', '31'); await click('Save preferences'); await ready('reporting_preferences')
      await page.getByRole('alert').waitFor()
      assert.equal(await field('Financial year start day').getAttribute('aria-invalid'), 'true')
      await capture('financial-year-invalid')
      await field('Financial year start day').fill('6')
    }
    await click('Save preferences'); await ready('preferences')
    await row('Reporting currency, year and timezone'); await ready('reporting_preferences')
    if (!base) {
      assert.equal(await field('Financial year start day').inputValue(), '6')
      await field('Financial year start day').fill('1'); await back(); await ready('preferences')
      await row('Reporting currency, year and timezone')
      assert.equal(await field('Financial year start day').inputValue(), '6'); await back()
    } else await back()
    await menu('Reports'); await field('From').fill('2026-04-06'); await field('To').fill('2027-04-05')
    await row('Income and spending'); await ready('report_income'); await capture('financial-year-report')
    if (!base) {
      assert.deepEqual((await data()).records.reports.current.financialYear, { from: '2026-04-06', to: '2027-04-05' })
      await menu('Reports'); await field('To').fill('2027-04-06'); await row('Income and spending')
      await ready('report_income'); assert.equal((await data()).records.reports.current.financialYear, null)
      await capture('financial-year-spanning')
    }
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    results.push({ width, errors, requests, outcome: base ? 'Observed four required-base limitations; not acceptance' : 'Accepted' })
    await context.close()
  }
  if (!base && process.env.FINANCE_CONFIGURATION_DRAFT !== '1') {
    assert.equal(revision.status, '', 'Final acceptance requires clean committed source')
    assert.equal(git('status', '--short'), ''); assert.equal(git('rev-parse', 'HEAD'), revision.head)
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ revision, results }, null, 2))
  console.log(`${base ? 'Baseline observations' : 'Acceptance'} complete: ${results.length} records`)
} catch (error) {
  if (active && !active.isClosed()) {
    await active.screenshot({ path: resolve(output, 'failure.png'), animations: 'disabled' })
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await active.locator('body').innerText()}`)
  }
  throw error
} finally { if (browser) await browser.close(); await server.close() }
