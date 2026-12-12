import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'
import { createClientsFinanceFixture } from '../clients-finance/fixtures.mjs'

// Local-only real router journey. Financial answers are synthetic, read-only fixture responses.
process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'
const repo = resolve(import.meta.dirname, '../../..')
const target = process.env.FINANCE_NATIVE_SUMMARY_SHOTS_DIR
const rel = target ? relative(repo, resolve(target)) : ''
if (!target || !isAbsolute(target) || !(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)))
  throw new Error('Set FINANCE_NATIVE_SUMMARY_SHOTS_DIR to an absolute directory outside the checkout')
await mkdir(target, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const evidence = []
const openFinanceHome = async (page, width) => {
  await page.goto(adminUrl + '/finance')
  if (width === 390) await page.locator('a[href="/finance/live"]:visible').click()
  const home = page.locator('[data-finance-live="home"]:visible')
  await home.waitFor({ timeout: 60_000 })
  return home
}
let completed = false
try {
  await warmAdmin(browser, '/finance')
  for (const width of [1280, 390]) for (const state of ['empty', 'unconfigured', 'denied', 'unavailable']) {
    const base = createClientsFinanceFixture()
    const ledgerId = '13000000-0000-4000-8000-000000000004'
    const point = { ledgerId, organizationId: base.binding.organizationId, teamId: base.binding.teamId,
      throughSequence: '0', knownThrough: '2026-11-08T12:00:00.000Z', effectiveThrough: '2026-11-08T12:00:00.000Z' }
    const admittedActions = ['finance_issuer', 'finance_invoice', 'finance_credit', 'finance_settlement']
      .map(resourceType => ({ resourceType, action: 'view' }))
    admittedActions.push({ resourceType: 'finance_issuer', action: 'admin' })
    const calls = []
    const fixture = { ...base, async respond(route, request) {
      const url = new URL(request.url())
      if (!url.pathname.startsWith('/api/v1/finance/native/')) return base.respond(route, request)
      calls.push({ path: url.pathname, method: request.method(), query: Object.fromEntries(url.searchParams) })
      assert.ok(request.method() === 'GET' || (request.method() === 'POST'
        && url.pathname === '/api/v1/finance/native/invoices/query'), 'Only the actual read-only POST query is admitted')
      const reply = data => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ data }) })
      if (state === 'denied' || state === 'unavailable') return route.fulfill({
        status: state === 'denied' ? 403 : 503, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'FINANCE_NATIVE_UNAVAILABLE', message: 'Synthetic refusal' } }),
      })
      if (url.pathname === '/api/v1/finance/native/context') return reply({ contractVersion: 1,
        organizationId: point.organizationId, teamId: point.teamId,
        ledger: state === 'unconfigured' ? null : { id: ledgerId }, admittedActions,
        effects: 'unavailable', customerAvailability: 'not_asserted' })
      if (url.pathname === '/api/v1/finance/native/invoices/query') return reply({
        page: { documents: [], nextAfterId: null, coverage: 'exhausted', throughSequence: '0' },
        snapshot: point, sourceIdentity: 'a'.repeat(64), filter: request.postDataJSON().filter ?? null, labels: 'historical_document_evidence',
        coverage: { basis: 'native_recorded_only', point, externalBooks: 'not_assessed', disputes: 'unavailable',
          principal: 'complete', payments: 'complete', credits: 'complete', associations: 'complete', refunds: 'complete' },
        nextCursor: null,
      })
      throw new Error('Unexpected native summary request: ' + url.pathname)
    } }
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    try {
      const errors = []
      page.on('pageerror', error => errors.push(String(error)))
      const home = await openFinanceHome(page, width)
      await home.getByText(state === 'empty' ? 'No invoices are recorded in Nessie for this selection.'
        : state === 'unconfigured' ? 'Set up invoicing when you are ready to bill a client'
          : state === 'denied' ? 'Invoice drafts'
            : 'Finance records could not be read. Try again.', { exact: true }).waitFor()
      await settled(page)
      assert.equal(await home.locator('table').count(), 0, 'No invented zero balances')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.screenshot({ path: resolve(target, width + '-' + state + '.png'), fullPage: true })
      if (state === 'empty') {
        await page.goto(adminUrl + '/finance')
        await page.locator('[data-nessie-finance-navigation]:visible').getByRole('link', { name: 'Invoices', exact: true }).click()
        await page.waitForURL(url => url.pathname === '/finance/live/invoices')
        assert.equal(await page.locator('[data-finance-screen]').count(), 0, 'Native inventory must never use demo')
        await page.getByRole('button', { name: 'Filters', exact: true }).click()
        await page.getByRole('dialog', { name: 'Filters' }).getByRole('button', { name: 'Choose client' }).click()
        const picker = page.getByRole('dialog', { name: 'Choose client' })
        await picker.getByRole('searchbox').fill('Live Harbour')
        await picker.getByRole('button', { name: /two@example.invalid/ }).click()
        await page.waitForURL(url => JSON.parse(url.searchParams.get('client'))?.nativeRecordId === 'record-2')
        await page.getByRole('button', { name: 'Filters (1)', exact: true }).click()
        await page.getByRole('dialog', { name: 'Filters' }).getByRole('button', { name: 'Clear filters' }).click()
        await page.waitForURL(url => !url.searchParams.has('client'))
        await page.goto(adminUrl + '/finance')
        await page.locator('[data-nessie-finance-navigation]:visible').getByRole('link', { name: 'Clients', exact: true }).click()
        await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
        await page.getByRole('searchbox').waitFor()
      }
      assert.deepEqual(errors, [])
      evidence.push({ width, state, revision, nativeReadCalls: calls })
    } finally { await context.close() }
  }
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const fixture = createClientsFinanceFixture(); fixture.setLocale(locale)
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    try {
      const copy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales', locale,
        'financeNativeSummary.json'), 'utf8'))
      const home = await openFinanceHome(page, 390)
      await home.getByText(copy.state.unavailable, { exact: true }).waitFor()
      await page.evaluate(() => { document.documentElement.style.zoom = '2' })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.screenshot({ path: resolve(target, '390-unavailable-' + locale + '.png'), fullPage: true })
      assert.equal((await page.locator('body').innerText()).includes('state.unavailable'), false)
      evidence.push({ width: 390, locale, state: 'unavailable', zoom: 2 })
    } finally { await context.close() }
  }
  completed = true
} finally {
  await writeFile(resolve(target, 'evidence.json'), JSON.stringify({ revision, host: process.env.COMPUTERNAME,
    fixture: 'finance-native-summary-read-only-v1', completed, evidence }, null, 2))
  await browser.close(); await admin.stop()
}
