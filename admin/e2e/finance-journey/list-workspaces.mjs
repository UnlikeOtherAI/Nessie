import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { walkUkVat } from './uk-vat.mjs'
import { walkOperationLookup } from './operation-lookup.mjs'

process.env.NESSIE_FINANCE_LISTS_E2E_FIXTURE = '1'
const admin = await startAdmin()
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const shots = process.env.FINANCE_LIST_SHOTS_DIR
if (shots) await mkdir(shots, { recursive: true })
const base = '/finance/live/cash/'
try {
  const fixture = '/e2e/finance-journey/list-workspaces.html'
  const routeUrl = url => new URL(url.hash.slice(1), url.origin)
  await warmAdmin(browser, fixture + '#/finance/live/cash/transactions')
  for (const width of [1280, 390, 320]) {
    const phone = width < 600
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: phone })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('requestfailed', req => errors.push(new URL(req.url()).pathname + ' ' + req.failure()?.errorText))
    page.setDefaultTimeout(30_000)
    const button = name => page.getByRole('button', { name, exact: true }).filter({ visible: true })
    const visit = path => page.goto(adminUrl + fixture + '#' + path, { waitUntil: 'domcontentloaded', timeout: 180_000 })
    const choose = async (label, value, role = 'tab') => {
      const option = page.getByRole(role, { name: value, exact: true })
      await option.or(button(label)).first().waitFor()
      if (await option.isVisible()) await option.click()
      else { await button(label).click(); await page.getByRole('option', { name: value, exact: true }).click() }
    }
    const shot = async name => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      if (shots) await page.screenshot({ animations: 'disabled', path: join(shots, width + '-' + name + '.png') })
    }
    try {
      if (process.argv.includes('--vat-only')) {
        await walkUkVat({ page, button, phone, shot, url: adminUrl + fixture })
        assert.deepEqual(errors.filter(message => !message.includes('net::ERR_ABORTED')), [])
        console.log('UK VAT calendar and payment passed at', width)
        continue
      }
      await walkOperationLookup({ page, button, visit, shot })
      if (process.argv.includes('--operations-only')) {
        assert.deepEqual(errors.filter(message => !message.includes('net::ERR_ABORTED')), [])
        console.log('Finance operation lookup passed at', width)
        continue
      }
      const toggle = text => page.locator('summary').filter({ hasText: text })
      const business = 'North Harbour Restoration and Conservation'
      await visit('/finance/live')
      const entity = page.getByTestId('finance-entity-chip-office-1')
      await entity.waitFor({ state: 'attached' })
      if (phone) {
        assert.equal(await entity.isVisible(), false)
        await toggle('Business entities').click()
      }
      await entity.click()
      await page.waitForURL(url => routeUrl(url).searchParams.has('entityId'))
      await button('Manage entities').waitFor()
      await page.locator('[data-testid="finance-entity-chip-office-1"][aria-checked="true"]').waitFor()
      await shot('businesses')
      if (phone) {
        await toggle(business).click()
        assert.equal(await entity.isVisible(), false)
      }

      await visit('/finance/live/compliance')
      await page.locator('[data-compliance-deadlines]').waitFor()
      const compliance = page.locator('[data-finance-compliance]')
      const add = page.locator('[data-compliance-add-form]')
      await button('Add reminder / deadline').click()
      await add.getByLabel('Title').fill('Local reminder')
      await add.getByLabel('Authority').fill('Test office')
      await add.getByRole('button', { name: 'Save deadline' }).click()
      await add.getByRole('alert').filter({ hasText: 'Check the list before trying again' }).waitFor()
      assert.equal(await add.getByLabel('Title').inputValue(), 'Local reminder')
      assert.equal(await add.getByLabel('Authority').inputValue(), 'Test office')
      await add.getByRole('button', { name: 'Cancel' }).click()
      await add.waitFor({ state: 'detached' })
      assert.equal(await compliance.getByRole('alert').count(), 0)
      await button('Add reminder / deadline').click()
      assert.equal(await add.getByLabel('Title').inputValue(), '')
      assert.equal(await compliance.getByRole('alert').count(), 0)
      await add.getByRole('button', { name: 'Cancel' }).click()
      const year = page.getByLabel('Tax year', { exact: true })
      if (phone) {
        assert.equal(await year.isVisible(), false)
        assert.equal(await page.getByText('Overdue deadlines').isVisible(), false)
        await toggle('Calendar').click()
      }
      await page.getByLabel('Filter by entity', { exact: true }).selectOption({ label: business + ' (GB)' })
      await year.selectOption('2027')
      await page.locator('button:enabled').filter({ hasText: 'Generate 2027 calendar' }).waitFor()
      await page.getByText('Quarterly VAT return').waitFor()
      await shot('calendar')
      if (phone) {
        await toggle(business).click()
        await page.getByText('Overdue deadlines').waitFor()
        const row = page.locator('[data-compliance-obligation-id]')
        assert.equal(await row.getByRole('button', { name: 'Mark submitted' }).isVisible(), false)
        await shot('overdue')
        await row.locator('summary').click()
        await row.getByRole('button', { name: 'Mark submitted' }).waitFor()
      }
      // A deadline marked submitted can be taken back. A phone keeps a row's
      // actions behind its own disclosure.
      const deadline = page.locator('[data-compliance-obligation-id]')
      const reveal = async name => {
        const action = deadline.getByRole('button', { name, exact: true })
        await action.waitFor({ state: 'attached' })
        if (!await action.isVisible()) await deadline.locator('summary').click()
        await action.waitFor()
        return action
      }
      await (await reveal('Adjust date & reminders')).click()
      const adjust = deadline.locator('[data-compliance-adjust-form]')
      await adjust.getByLabel('Reason for adjustment').fill('New filing date')
      await adjust.getByRole('button', { name: 'Save changes' }).click()
      await adjust.getByRole('alert').filter({ hasText: 'A matching record already exists' }).waitFor()
      assert.equal(await adjust.getByLabel('Reason for adjustment').inputValue(), 'New filing date')
      assert.equal(await deadline.evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
      await adjust.getByRole('button', { name: 'Cancel' }).click()
      await adjust.waitFor({ state: 'detached' })
      assert.equal(await compliance.getByRole('alert').count(), 0)
      if (phone) assert.equal(await year.isVisible(), false)
      await (await reveal('Mark submitted')).click()
      await (await reveal('Mark not submitted')).click()
      await reveal('Mark submitted')
      assert.equal(await deadline.getByRole('button', { name: 'Mark not submitted', exact: true }).count(), 0)
      await choose('Compliance & registers', '28-country exports')
      await page.locator('[data-compliance-country="GB"]').waitFor()
      if (phone) {
        assert.equal(await year.isVisible(), false)
        await toggle('Country').click()
      }
      const country = page.getByLabel('Country', { exact: true })
      await country.selectOption('DE')
      await page.locator('[data-compliance-country="GB"]').waitFor({ state: 'detached' })
      await page.locator('[data-compliance-country="DE"]').waitFor()
      if (phone) await toggle('Germany').click()
      await shot('catalogue')

      await visit('/finance/live/payroll/people')
      await page.getByText('Jo Reed · P000').first().waitFor()
      const search = page.getByRole('searchbox')
      if (phone) {
        assert.equal(await search.isVisible(), false)
        await button('More page actions').click()
        await page.getByText('Add a person', { exact: true }).first().waitFor()
        await page.getByText('Import people', { exact: true }).first().waitFor()
        await page.keyboard.press('Escape')
        await toggle('Search by name or pay number').click()
      }
      assert.equal(await page.locator('.admin-expandable-table__viewport').first()
        .evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
      await search.fill('P001')
      await page.getByText('Jo Reed · P000').first().waitFor({ state: 'detached' })
      await page.getByText('Leon Gray · P001').first().waitFor()
      if (phone) await toggle('P001').click()
      await shot('payroll')
      if (phone) await toggle('P001').click()
      await search.fill('')
      await page.getByText('Jo Reed · P000').first().waitFor()

      // Start with a fresh hash router so Back has a known history index after reload.
      await page.goto('about:blank')
      await visit(base + 'transactions')
      await page.getByRole('heading', { name: 'Transactions', exact: true }).waitFor()
      const titleFits = async () => {
        const heading = page.getByRole('heading', { level: 1 }).first()
        await heading.waitFor()
        assert.equal(await heading.evaluate(el => el.scrollWidth <= el.clientWidth + 1
          && el.offsetHeight <= 2 * parseFloat(getComputedStyle(el).lineHeight) + 1), true)
      }
      await titleFits()
      if (width === 320) {
        await button('More page actions').click()
        await page.getByRole('menuitem', { name: 'Record transaction' }).click()
      } else await button('Record transaction').click()
      await page.waitForURL(url => routeUrl(url).pathname.endsWith('/edit/entry'))
      await page.reload()
      await page.getByLabel(/^Description/).fill('Petty cash')
      await button('Cancel').click()
      await page.getByRole('dialog').getByRole('button', { name: 'Stay' }).click()
      assert.equal(await page.getByLabel(/^Description/).inputValue(), 'Petty cash')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await page.goBack()
      await page.getByRole('dialog').getByRole('button', { name: 'Discard changes' }).click()
      await page.waitForURL(url => routeUrl(url).pathname === base + 'transactions')
      await button('Filters').click()
      const filters = page.getByRole('dialog', { name: 'Filters' })
      await filters.getByLabel('From', { exact: true }).fill('2026-01-05')
      assert.equal(routeUrl(new URL(page.url())).searchParams.has('since'), false)
      await filters.getByRole('button', { name: 'Apply period' }).click()
      await page.waitForURL(url => routeUrl(url).searchParams.get('since') === '2026-01-05')
      await page.keyboard.press('Escape')
      await filters.waitFor({ state: 'hidden' })
      await visit(base + 'receipts')
      await page.getByText('Printing', { exact: true }).first().waitFor()
      if (phone) {
        await titleFits()
        await button('Add receipt').waitFor()
        await page.getByText('Status · Awaiting entry').waitFor()
        await page.getByRole('cell').filter({ hasText: 'Date' }).first().waitFor()
        await button('Filters (1)').click()
      }
      await choose('Status', 'Recorded', 'radio')
      await page.waitForURL(url => routeUrl(url).searchParams.get('status') === 'posted')
      if (phone) {
        await filters.getByRole('button', { name: 'Clear filters' }).click()
        await page.waitForURL(url => routeUrl(url).searchParams.get('status') === 'all')
        await page.keyboard.press('Escape')
        await filters.waitFor({ state: 'hidden' })
      }
      await visit(base + 'reconciliation')
      await choose('Bank reconciliation', 'Statements')
      await page.waitForURL(url => routeUrl(url).searchParams.get('tab') === 'statements')
      await page.getByRole('tabpanel', { name: 'Statements', exact: true }).waitFor()
      await button('Filters').waitFor()
      if (phone) {
        await titleFits()
        await button('More page actions').click()
        await page.getByText('Import statement', { exact: true }).first().waitFor()
        await page.keyboard.press('Escape')
      }
      await shot('bank')
      await visit(base + 'reports')
      await page.locator('.admin-page-footer').getByRole('button', { name: 'Next page' }).waitFor()
      await choose('Reports', 'Accounting statements')
      await choose('Accounting statements', 'Balance sheet')
      await page.getByRole('tabpanel', { name: 'Balance sheet', exact: true }).waitFor()
      await shot('reports')
      await visit('/finance/live/general-ledger/history')
      const footer = page.locator('.admin-page-footer')
      for (const cursor of ['150', '100']) {
        await footer.getByRole('button', { name: 'Next page' }).click()
        await page.waitForURL(url => routeUrl(url).searchParams.get('before') === cursor)
      }
      await page.reload()
      await footer.getByRole('button', { name: 'Previous page' }).click()
      await page.waitForURL(url => routeUrl(url).searchParams.get('before') === '150')
      assert.equal(routeUrl(new URL(page.url())).searchParams.get('throughSequence'), '200')
      assert.deepEqual(errors.filter(message => !message.includes('net::ERR_ABORTED')), [])
      console.log('Finance list editor, filters, tabs and paging passed at', width)
    } catch (error) {
      console.error(width, page.url(), await page.locator('body').innerText(), errors.slice(-15))
      throw error
    } finally { await context.close() }
  }
} finally { await browser.close(); await admin.stop() }
