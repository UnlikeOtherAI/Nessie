import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { CHROME_BASE, startChromeServer } from './chrome-server.mjs'
import { financePageIcon } from '../../../src/components/features/finance/finance-navigation.ts'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const base = process.env.FINANCE_CHROME_BASE === '1'
const flowsOnly = process.env.FINANCE_CHROME_FLOWS_ONLY === '1'
const executionRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const executionTree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim()
const startingWorkingTree = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' })
const server = await startChromeServer(base)
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.equal(health.status, 200)
assert.match(await health.text(), /@vite\/client/)
if (process.argv.includes('--serve')) {
  console.log(`Finance chrome fixture ready: ${ADMIN_URL}`)
  await new Promise(done => {
    process.on('SIGINT', done)
    process.on('SIGTERM', done)
    process.stdin.once('data', done)
    process.stdin.resume()
  })
  await server.close()
  process.exit(0)
}
await mkdir(output, { recursive: true })
const sourceDir = resolve(REPO_ROOT, 'admin/src/components/features/finance/data')
const desktop = JSON.parse(await readFile(resolve(sourceDir, 'desktop.json'), 'utf8'))
const mobile = JSON.parse(await readFile(resolve(sourceDir, 'mobile.json'), 'utf8'))
const navigation = JSON.parse(await readFile(resolve(sourceDir, 'navigation.json'), 'utf8'))
const baseline = execFileSync('git', ['show', `${CHROME_BASE}:admin/src/components/features/finance/finance-navigation.ts`],
  { cwd: REPO_ROOT, encoding: 'utf8' })
const oldIcon = runInNewContext(stripTypeScriptTypes(baseline).replace(/^import .+$/gm, '').replace(/^export /gm, '')
  + '; financePageIcon', { navigation })
const changedIcons = Object.entries(desktop).filter(([id, screen]) => !id.startsWith('review_')
  && oldIcon(id) !== financePageIcon(id, screen.content[0]?.children?.find(node => node.component === 'icon')?.props?.name))
  .map(([id]) => id)
// The business foundation intentionally normalizes this legacy result address to its canonical bill.
const normalizedAliases = { supplier_bill_paid: 'supplier_bill' }
const captures = flowsOnly ? [] : [...new Set([...changedIcons, 'finance_menu', 'retail_menu', 'readonly_menu', 'readonly_finance',
  'readonly_receipts', 'readonly_source', 'readonly_source_2', 'readonly_source_download', 'readonly_source_2_download',
  'readonly_agent', 'clients_customer', 'invoice_settings', 'invoice_preview', 'invoice_issued_preview',
  'retail_switch', 'rollout_review', 'account_locale', 'receipts', 'overview', 'statements',
  'receipt_source', 'evidence_view_edit', 'transaction_evidence', 'new_transaction_evidence'])]
  .filter(id => !Object.hasOwn(normalizedAliases, id))
const browser = await launchBrowser()
const receipts = [], runtimeErrors = [], financialRequests = [], consoleErrors = []
let currentPage
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
    const newPage = async () => {
      const next = await context.newPage()
      currentPage = next
      next.setDefaultTimeout(15000)
      next.on('pageerror', error => runtimeErrors.push(String(error)))
      next.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
      next.on('request', request => {
        if (/\/api\/(finance|invoices|receipts|transactions|payments|accounts)(\/|\?|$)/.test(request.url())) {
          financialRequests.push(request.url())
        }
      })
      return next
    }
    let page = await newPage()
    const screen = id => page.locator(`[role="dialog"]:has([data-finance-screen="${id}"]:not([inert] *)), `
      + `[data-finance-screen="${id}"]:not([inert] *):not([hidden] *):not([aria-hidden="true"] *):not([role="dialog"] *)`)
    const back = async () => {
      const dialog = page.getByRole('dialog')
      if (await dialog.count()) await dialog.last().getByRole('button', { name: 'Close', exact: true }).click()
      else await page.getByRole('button', { name: /^Back/ }).first().click()
    }
    const wait = async id => {
      await screen(id).waitFor()
      await screen(id).getByRole('heading').first().waitFor()
      if (width === 1280 || new URL(page.url()).pathname.endsWith('/index.html')) {
        await page.locator('aside nav:has([data-menu-item="row"])').first()
          .waitFor({ state: 'attached', timeout: 120000 })
      }
      await page.waitForFunction(() => document.fonts.status === 'loaded', undefined, { timeout: 15000 })
      await page.evaluate(() => Promise.all([...document.images].map(image => Promise.race([
        image.decode().catch(() => undefined), new Promise((_, reject) => setTimeout(() => reject(
          new Error(`Image decode deadline: ${image.alt}`)), 10000)),
      ]))))
    }
    const start = async (id, extra = '') => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${extra}`,
        { waitUntil: 'domcontentloaded', timeout: 180000 })
      await wait(normalizedAliases[id] ?? id)
    }
    const capture = async (id, name = id) => {
      await wait(id)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, id)
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      receipts.push({ width, screen: id, capture: `${name}-${width}.png`,
        title: await screen(id).getByRole('heading').first().innerText() })
    }
    for (const id of captures) {
      console.log(`${base ? 'Base' : 'Final'} ${width}: ${id}`)
      await page.close()
      page = await newPage()
      await start(id)
      await capture(id)
      if (!base && id === 'rollout_review') {
        assert.equal(await screen(id).getByRole('button', { name: /Preview .*access/ }).count(), 0)
        assert.doesNotMatch(await screen(id).innerText(), /review-only|proposal/i)
      }
      if (!base && id === 'invoice_settings') {
        assert.equal(await screen(id).getByRole('textbox', { name: 'Tax registration' }).inputValue(), 'GB 123 4567 89')
      }
      if (id === 'readonly_source') {
        const image = screen(id).getByRole('img').first()
        if (await image.count()) await image.screenshot({ path: resolve(output, `readonly-original-asset-${width}.png`) })
      }
    }
    await start('supplier_bill_paid')
    await wait('supplier_bill')
    receipts.push({ width, flow: 'retained supplier_bill_paid address opens canonical supplier_bill' })
    if (base) { await context.close(); continue }

    await start('invoice_settings')
    await screen('invoice_settings').getByRole('textbox', { name: 'Legal business name', exact: true }).fill('Sample file')
    await screen('invoice_settings').getByRole('textbox', { name: 'Bank account / IBAN', exact: true })
      .fill('SAMPLE ACCOUNT — not payable')
    await screen('invoice_settings').getByRole('button', { name: 'Save invoice details', exact: true }).click()
    await wait('preferences')
    await page.evaluate(() => window.__fixtureOpenRoute('/finance/invoice_preview'))
    await wait('invoice_preview')
    assert.match(await screen('invoice_preview').innerText(), /Sample file/)
    assert.match(await screen('invoice_preview').innerText(), /SAMPLE ACCOUNT — not payable/)
    receipts.push({ width, flow: 'explicitly entered issuer/payment text survives Save and document readback unchanged' })

    // Ordinary shell entry, then every Studio destination through the shared menu.
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html`, { timeout: 180000 })
    await page.getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).click()
    await page.locator('main[data-pathname="/finance"]').waitFor()
    for (const [id, name] of Object.entries({ overview: 'Overview', receipts: 'Receipts', transactions: 'Transactions',
      accounts: 'Accounts', invoices: 'Invoices', suppliers: 'Suppliers', schedules: 'Scheduled entries',
      reports: 'Reports', preferences: 'Preferences' })) {
      const menu = page.getByRole('navigation', { name: 'Finance', exact: true })
      await menu.getByRole('link', { name, exact: true }).click()
      await wait(id)
      await page.evaluate(() => window.__fixtureHistoryBack())
      await page.locator('main[data-pathname="/finance"]').waitFor()
      await menu.getByRole('link', { name, exact: true }).waitFor()
      receipts.push({ width, flow: `ordinary Finance menu → ${id} → shared history Back` })
    }
    for (const scenario of ['retail_menu', 'readonly_menu']) {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html?path=/finance/${scenario}`, { timeout: 180000 })
      await wait(scenario)
      await screen(scenario).getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link').first().waitFor()
      const origin = width === 1280 ? `/finance/${scenario}` : '/finance'
      if (width === 390) {
        const home = scenario === 'retail_menu' ? 'retail_empty' : 'readonly_finance'
        await screen(scenario).getByRole('button', { name: /Back/ }).first().click()
        await wait(home)
        const doorway = mobile[`m_${home}`].context.find(node => navigation.controls[node.id] === 'financeMenu')
        assert.ok(doorway, `${home} must retain its contextual Finance doorway`)
        await screen(home).locator(`[data-finance-node="${doorway.id}"]`).click()
        await page.locator('main[data-pathname="/finance"]').waitFor()
      }
      const menu = width === 1280 ? page.locator('aside').getByRole('navigation', { name: 'Finance', exact: true })
        : page.getByRole('navigation', { name: 'Finance', exact: true })
      const names = scenario === 'readonly_menu' ? { overview: 'Current access', receipts: 'Shared receipts' }
        : { overview: 'Overview', receipts: 'Receipts', transactions: 'Transactions', accounts: 'Accounts',
          invoices: 'Invoices', suppliers: 'Suppliers', schedules: 'Scheduled entries', reports: 'Reports', preferences: 'Preferences' }
      await menu.getByRole('link', { name: Object.values(names)[0], exact: true }).waitFor()
      assert.equal(await menu.getByRole('link').count(), Object.keys(names).length)
      for (const [key, name] of Object.entries(names)) {
        const target = navigation.destinations[scenario][key]
        await menu.getByRole('link', { name, exact: true }).click()
        await wait(target)
        await page.evaluate(() => window.__fixtureHistoryBack())
        await page.locator(`main[data-pathname="${origin}"]`).waitFor()
        await menu.getByRole('link', { name, exact: true }).waitFor()
        receipts.push({ width, flow: `ordinary ${scenario} root → ${target} → shared Back` })
      }
    }

    // Each authored scenario uses the same flat menu and only its admitted destinations.
    for (const [id, expected] of [['finance_menu', 9], ['retail_menu', 8], ['readonly_menu', 2]]) {
      await start(id)
      const menu = screen(id).getByRole('navigation', { name: 'Finance', exact: true })
      const links = await menu.getByRole('link').evaluateAll(elements => elements.map(element => ({
        name: element.textContent, to: element.getAttribute('href') })))
      assert.equal(links.length, expected)
      assert.equal(await menu.locator('.sidebar-menu-header-label').count(), 0)
      for (const { name, to } of links) {
        const link = menu.getByRole('link', { name: name.trim(), exact: true })
        assert.equal(await link.locator('svg').count(), 1)
        await link.click()
        await wait(to.split('/').at(-1))
        await page.evaluate(() => window.__fixtureHistoryBack())
        await screen(id).waitFor()
      }
      assert.equal(await screen(id).getByRole('button', { name: 'Finance menu', exact: true }).count(), 0)
      receipts.push({ width, flow: `${id}: ${expected} destinations and shared Back` })
      if (id !== 'finance_menu') {
        await back()
        await wait(id === 'retail_menu' ? 'retail_empty' : 'readonly_finance')
        receipts.push({ width, flow: `${id}: authored Back restores the scenario home` })
      }
    }
    await start('access_lost')
    if (width === 1280) {
      const restricted = page.getByRole('navigation', { name: 'Finance', exact: true })
      assert.equal(await restricted.getByRole('link').count(), 1)
      await restricted.getByRole('link', { name: 'Clients', exact: true }).click()
      await wait('clients_finance_off')
    } else {
      assert.equal(await page.getByRole('navigation', { name: 'Finance', exact: true }).count(), 0)
      await screen('access_lost').getByRole('button', { name: 'Choose another team', exact: true }).click()
      await wait('permitted_teams')
    }
    receipts.push({ width, flow: 'retired access exposes its existing permitted recovery only' })

    await start('receipts')
    const footer = screen('receipts').locator('.admin-page-footer')
    assert.equal(await footer.getByRole('button', { name: 'Next page', exact: true }).count(), 1)
    {
      await footer.getByRole('button', { name: 'Next page', exact: true }).click()
      await footer.getByRole('button', { name: 'Previous page', exact: true }).click()
      const geometry = await footer.boundingBox()
      assert.ok(geometry && geometry.y + geometry.height <= 901)
      receipts.push({ width, flow: 'shared footer next/previous and reachable bottom geometry' })
    }
    await screen('receipts').getByRole('button', { name: 'Add receipts', exact: true }).click()
    await wait('upload')
    await back()
    await wait('receipts')

    await start('receipt_source', '&assistant=1')
    assert.equal(await screen('receipt_source').getByRole('button', { name: 'Ask agent', exact: true }).count(), 0)
    await screen('receipt_source').getByRole('button', { name: 'Assistant', exact: true }).click()
    const rail = page.locator('[data-testid="help-rail"]:visible')
    await rail.getByRole('button', { name: 'Try again', exact: true }).waitFor()
    await rail.getByRole('button', { name: /^(Hide help|Close)$/ }).first().click()
    await screen('receipt_source').getByRole('button', { name: 'Assistant', exact: true }).click()
    await rail.getByRole('button', { name: 'Try again', exact: true }).waitFor()
    receipts.push({ width, flow: 'one shared Assistant doorway; connection recovery, close and reopen' })

    // The Finance doorway stages a choice, then commits through the real LocalizationProvider.
    await start('reporting_preferences')
    await screen('reporting_preferences').getByRole('button', { name: 'Open account language', exact: true }).click()
    await wait('account_locale')
    await screen('account_locale').getByRole('combobox').selectOption('cs')
    assert.equal(await page.locator('html').getAttribute('lang'), 'en-GB')
    await screen('account_locale').getByRole('button', { name: 'Cancel', exact: true }).click()
    await wait('reporting_preferences')
    await screen('reporting_preferences').getByRole('button', { name: 'Open account language', exact: true }).click()
    await wait('account_locale')
    assert.equal(await screen('account_locale').getByRole('combobox').inputValue(), 'en-GB')
    await screen('account_locale').getByRole('combobox').selectOption('cs')
    await back()
    await wait('reporting_preferences')
    assert.equal(await page.locator('html').getAttribute('lang'), 'en-GB')

    for (const locale of ['cs', 'de', 'fr', 'it', 'es', 'en-US', 'en-GB']) {
      await screen('reporting_preferences').getByRole('button', { name: 'Open account language', exact: true }).click()
      await wait('account_locale')
      const current = await page.locator('html').getAttribute('lang')
      const common = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${current}/common.json`)))
      await screen('account_locale').getByRole('combobox').selectOption(locale)
      await screen('account_locale').getByRole('button', { name: common.save, exact: true }).click()
      await wait('reporting_preferences')
      await page.waitForFunction(language => document.documentElement.lang === language, locale)
      assert.equal(await page.evaluate(() => localStorage.getItem('nessie.language')), locale)
      const catalog = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/finance.json`)))
      if (width === 1280) {
        const nav = page.getByRole('navigation', { name: catalog.title, exact: true })
        for (const key of ['overview', 'receipts', 'transactions', 'accounts', 'invoices', 'suppliers',
          'schedules', 'reports', 'preferences']) await nav.getByRole('link', { name: catalog.menu[key], exact: true }).waitFor()
      } else {
        await screen('reporting_preferences').getByRole('button', { name: catalog.financeMenu, exact: true }).click()
        const nav = page.getByRole('navigation', { name: catalog.title, exact: true })
        for (const key of ['overview', 'receipts', 'transactions', 'accounts', 'invoices', 'suppliers',
          'schedules', 'reports', 'preferences']) await nav.getByRole('link', { name: catalog.menu[key], exact: true }).waitFor()
        await page.evaluate(() => window.__fixtureHistoryBack())
        await wait('reporting_preferences')
      }
      await screen('reporting_preferences').getByRole('button', { name: 'Open account language', exact: true }).click()
      await wait('account_locale')
      assert.equal(await screen('account_locale').getByRole('combobox').inputValue(), locale)
      await capture('account_locale', `language-saved-${locale}`)
      const nextCommon = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/common.json`)))
      await screen('account_locale').getByRole('button', { name: nextCommon.cancel, exact: true }).click()
      await wait('reporting_preferences')
      receipts.push({ width, flow: `language ${locale}: shared i18n, saved preference, reopen and cancel` })
    }
    await start('reporting_preferences', `&retained=${width === 390 ? '1' : 'split'}`)
    for (const leave of ['Cancel', 'Back']) {
      await screen('reporting_preferences').getByRole('button', { name: 'Open account language', exact: true }).click()
      await wait('account_locale')
      await screen('account_locale').getByRole('combobox').selectOption('cs')
      if (leave === 'Back') await back()
      else await screen('account_locale').getByRole('button', { name: 'Cancel', exact: true }).click()
      await wait('reporting_preferences')
      await screen('reporting_preferences').getByRole('button', { name: 'Open account language', exact: true }).click()
      await wait('account_locale')
      assert.equal(await screen('account_locale').getByRole('combobox').inputValue(), 'en-GB')
      await screen('account_locale').getByRole('button', { name: 'Cancel', exact: true }).click()
      await wait('reporting_preferences')
      receipts.push({ width, flow: `retained navigation: language ${leave} discards the edit before ordinary reopen` })
    }
    await screen('reporting_preferences').getByRole('button', { name: 'Open account language', exact: true }).click()
    await wait('account_locale')
    await screen('account_locale').getByRole('combobox').selectOption('cs')
    await page.evaluate(() => window.__financeFixtureRetireTeam())
    await page.waitForFunction(() => document.querySelector('[data-finance-screen="account_locale"] select')?.value === 'en-GB')
    assert.equal(await page.locator('html').getAttribute('lang'), 'en-GB')
    receipts.push({ width, flow: 'selected-team retirement drops the language edit and preserves the shared language' })

    await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html?path=/finance/account_locale&preferenceError=1`,
      { timeout: 180000 })
    await wait('account_locale')
    await screen('account_locale').getByRole('combobox').selectOption('cs')
    await screen('account_locale').getByRole('button', { name: 'Save', exact: true }).click()
    await wait('reporting_preferences')
    await page.waitForFunction(() => document.documentElement.lang === 'en-GB'
      && localStorage.getItem('nessie.language') === 'en-GB')
    await screen('reporting_preferences').getByRole('button', { name: 'Open account language', exact: true }).click()
    await wait('account_locale')
    assert.equal(await screen('account_locale').getByRole('combobox').inputValue(), 'en-GB')
    await capture('account_locale', 'language-preference-recovery')
    receipts.push({ width, flow: 'shared preference refusal rolls back language; ordinary reopen reads the prior choice' })
    for (const role of ['member', 'owner']) {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html?super=0&role=${role}&path=/finance/overview`,
        { timeout: 180000 })
      await page.locator('main[data-pathname="/channels"]').waitFor()
      assert.equal(await page.locator('[data-finance-screen]').count(), 0)
      assert.equal(await page.getByRole('navigation', { name: 'Main navigation', exact: true })
        .getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).count(), 0)
      receipts.push({ width, flow: `rollout: ${role} without superuser is denied before Finance mounts` })
    }
    await context.close()
  }
  assert.deepEqual(runtimeErrors, [])
  assert.deepEqual(financialRequests, [])
  assert.deepEqual(consoleErrors, [])
  const endingRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (!base) assert.equal(endingRevision, executionRevision, 'Source revision changed during browser verification')
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ base, flowsOnly, sourceRevision: base ? CHROME_BASE
    : executionRevision, executionRevision, endingRevision,
  tree: base ? execFileSync('git', ['rev-parse', `${CHROME_BASE}^{tree}`], { encoding: 'utf8' }).trim() : executionTree,
  workingTree: startingWorkingTree, endingWorkingTree: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }),
  host: process.env.COMPUTERNAME,
  node: process.version, headless: true, browser: await browser.version(), viewportWidths: [1280, 390],
  captures, changedIcons, normalizedAliases, runtimeErrors, financialRequests, consoleErrors, receipts }, null, 2))
  console.log(`${base ? 'Actual base' : 'Final'} Finance chrome: ${receipts.length} receipts, zero runtime/Finance API errors`)
} catch (error) {
  console.error('Finance chrome failure:', String(error), currentPage?.url())
  await writeFile(resolve(output, 'errors.json'), JSON.stringify({ error: String(error), url: currentPage?.url(),
    runtimeErrors, financialRequests, consoleErrors, receipts }, null, 2))
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png'), timeout: 5000 }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), await currentPage.locator('body').innerText({ timeout: 5000 })
      .catch(() => 'No document body became available.'))
  }
  throw error
} finally {
  await browser.close()
  await server.close()
}
