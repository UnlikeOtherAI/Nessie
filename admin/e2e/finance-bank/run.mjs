import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, FIRST_PAGE_TIMEOUT_MS, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'
import { bankFixture, csv, ids, originalName } from './fixture.mjs'

process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'
const path = '/finance/live/cash/reconciliation'
const shots = process.env.FINANCE_BANK_SHOTS_DIR
const candidate = 'Recorded printing · Northstar Print Services'
const reviewCandidate = 'Review match with ' + candidate
if (shots) await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/finance')
  for (const width of [1280, 390]) {
    const fixture = bankFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('response', response => {
      if (new URL(response.url()).hostname === '127.0.0.1' && response.status() >= 500) {
        errors.push(response.status() + ' ' + response.url())
      }
    })
    const upload = text => page.getByLabel('Statement CSV file').setInputFiles({
      name: originalName, mimeType: 'text/csv', buffer: Buffer.from(text),
    })
    const button = name => page.getByRole('button', { name, exact: true }).filter({ visible: true })
    const confirm = name => page.getByRole('dialog').getByRole('button', { name, exact: true })
    const review = () => button('Review import').click()
    const shot = async name => {
      await settled(page)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      if (shots) await page.screenshot({ path: resolve(shots, width + '-' + name + '.png'), fullPage: true })
    }
    try {
      await page.goto(adminUrl + '/finance')
      const financeLink = name => page.getByText(name, { exact: true }).filter({ visible: true })
      await financeLink('Accounts').click({ timeout: 120_000 })
      const firstTable = page.getByRole('table').first()
      await firstTable.waitFor()
      const originalTop = (await firstTable.boundingBox()).y
      await button('Filters').focus()
      await page.keyboard.press('Enter')
      const filters = page.getByRole('dialog', { name: 'Filters' })
      await page.waitForFunction(() => Boolean(document.activeElement?.closest('[role="dialog"]')))
      const search = filters.getByRole('searchbox')
      await search.fill('Team')
      await filters.getByRole('button', { name: 'Close', exact: true }).click()
      await button('Filters (1)').click()
      assert.equal(await search.inputValue(), 'Team')
      await filters.getByRole('button', { name: 'Clear filters' }).click()
      await page.keyboard.press('Escape')
      await button('Filters').waitFor()
      assert.ok(Math.abs((await firstTable.boundingBox()).y - originalTop) <= 1)
      // Entering Accounts first loads the Finance detail chunk on the split layout.
      await page.getByRole('button', { name: 'Team current account', exact: true })
        .click({ timeout: FIRST_PAGE_TIMEOUT_MS })
      await page.waitForURL(url => url.pathname === '/finance/live/cash/accounts/' + ids.account)
      await button('Bank reconciliation').click()
      await page.waitForURL(url => url.pathname === path && url.searchParams.get('account') === ids.account)
      await button('Import statement').click()
      await page.waitForURL(url => url.pathname === path + '/import' && url.searchParams.get('account') === ids.account)
      await page.locator('form:visible output').filter({ hasText: 'Team current account' }).waitFor()
      assert.equal(await page.getByRole('combobox', { name: /^Account/ }).count(), 0)
      await page.goBack()
      await page.waitForURL(url => url.pathname === path && url.searchParams.get('account') === ids.account)
      await page.goto(adminUrl + '/finance')
      await financeLink('Bank reconciliation').click({ timeout: 120_000 })
      await page.waitForURL(url => url.pathname === path)
      await page.getByText('No unmatched lines.', { exact: true }).waitFor()
      await button('Import statement').click()
      await page.getByRole('combobox', { name: /^Account/ }).selectOption(ids.account)
      await page.getByLabel(/^Statement end date/).fill('2026-11-03')
      await page.getByLabel(/^Bank closing balance/).fill('77.60')
      await upload(csv.replace('-22.40', 'INVALID'))
      await review()
      await page.getByText('CSV row 2 · Enter a signed amount', { exact: false }).waitFor()
      await page.waitForFunction(() => document.activeElement?.closest('h2')?.textContent === 'Review import')
      assert.equal(await button('Import statement').count(), 0)
      await upload(csv)
      await review()
      await page.getByText('Team printing, November', { exact: true }).waitFor()
      await page.waitForFunction(() => document.activeElement?.closest('h2')?.textContent === 'Review import')
      await shot('review')
      await button('Import statement').click()
      await page.getByText('The cash book could not be reached. Try again.', { exact: true }).waitFor()
      await button('Import statement').click()
      await page.waitForURL(url => url.pathname === path + '/' + ids.statement)
      await page.getByText('Book balance', { exact: true }).waitFor()
      await button('Review unmatched lines').click()
      await page.getByRole('button', { name: 'Team printing, November', exact: true }).click()
      const competing = page.getByRole('button', { name: /Review match with Recorded printing.*Southbank Print Services/ })
      await competing.waitFor()
      await page.getByRole('searchbox', { name: 'Find a transaction' }).fill('Northstar')
      await competing.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: reviewCandidate, exact: true }).click()
      await page.getByRole('dialog').getByText(candidate + ' · 1 Nov 2026 · -22.40 GBP', { exact: true }).waitFor()
      await confirm('Match transaction').click()
      await page.getByText('Recorded printing ·', { exact: false }).waitFor()
      await button('Statement ending 3 Nov 2026 · CSV row 2').click()
      await button('Close statement').click()
      await confirm('Close statement').click()
      await button('Reopen statement').waitFor()
      await shot('closed')
      const download = page.waitForEvent('download')
      await button('Download original CSV').click()
      const saved = await download
      assert.equal(saved.suggestedFilename(), originalName)
      assert.equal(await readFile(await saved.path(), 'utf8'), csv)
      await button('Reopen statement').click()
      await page.getByLabel(/^Reason/).fill('Review this match')
      await confirm('Reopen statement').click()
      await page.getByText('Review this match', { exact: true }).waitFor()
      await page.getByText('Reopened', { exact: true }).waitFor()
      await button('Review matched lines').click()
      await page.getByRole('button', { name: 'Team printing, November', exact: true }).click()
      await button('Remove match').click()
      await confirm('Remove match').click()
      await page.getByRole('button', { name: reviewCandidate, exact: true }).waitFor()
      await button('Combine transactions').click()
      assert.equal(await button('Match selected transactions').isDisabled(), true)
      await page.getByRole('checkbox', { name: 'Reserve transfer', exact: true }).check()
      assert.equal(await button('Match selected transactions').isDisabled(), true)
      await page.getByRole('checkbox', { name: 'Transfer fee', exact: true }).check()
      await shot('combine')
      await button('Match selected transactions').click()
      await confirm('Match selected transactions').click()
      await page.getByText('Reserve transfer · 1 Nov 2026 · -20.00 GBP', { exact: true }).waitFor()
      await page.getByText('Transfer fee · 1 Nov 2026 · -2.40 GBP', { exact: true }).waitFor()
      await button('Remove match').click()
      await confirm('Remove match').click()
      await page.getByRole('button', { name: reviewCandidate, exact: true }).waitFor()
      fixture.readOnly()
      await page.reload()
      await page.getByText('Team printing, November', { exact: true }).waitFor()
      assert.equal(await button('Remove match').count(), 0)
      assert.equal(await page.getByRole('button', { name: reviewCandidate, exact: true }).count(), 0)
      assert.deepEqual(fixture.unhandled, [])
      console.log(`Bank reconciliation browser flow passed at ${width}px`)
    } catch (error) {
      console.error(page.url(), await page.locator('body').innerText({ timeout: 5000 }).catch(() => ''), errors, fixture.seen)
      throw error
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await admin.stop()
}
