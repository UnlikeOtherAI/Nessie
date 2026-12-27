import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { hostname } from 'node:os'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { ADMIN_URL, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { inspectFinancePrivacy } from '../clients-finance/privacy.mjs'

// Reuse the canonical source-checked Vite lifecycle; never install or build.
const repo = resolve(import.meta.dirname, '../../..')
const base = process.env.FINANCE_BOOKS_FIXTURE_URL || ADMIN_URL + '/e2e/finance-books/index.html'
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Use the local synthetic fixture')
const businessesUrl = new URL('businesses.html', base).href
const output = process.env.FINANCE_BOOKS_SHOTS_DIR
const relation = output ? relative(repo, resolve(output)) : ''
const external = relation === '..' || relation.startsWith('..' + sep) || isAbsolute(relation)
if (!output || !isAbsolute(output) || !external)
  throw Error('Set FINANCE_BOOKS_SHOTS_DIR to an absolute evidence directory outside this checkout')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const copy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales/en-GB/apps.json'), 'utf8')).books
const tabsCopy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales/en-GB/apps.json'), 'utf8')).detail
const chooseAppTab = async (page, id) => {
  const tab = page.getByTestId('app-detail-tab-' + id)
  const collapsed = page.getByRole('button', { name: tabsCopy.tabsAria, exact: true })
  await tab.or(collapsed).waitFor()
  if (!await tab.isVisible()) await collapsed.click()
  await tab.click()
}
const policyCopy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales/en-GB/operations.json'), 'utf8')).policy
const commonCopy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales/en-GB/common.json'), 'utf8'))
const expectPolicyRefusal = async page => {
  const policy = page.getByTestId('policy-home')
  await policy.getByText(commonCopy.superAdminAccessRequired, { exact: true }).waitFor()
  assert.equal(await policy.getByRole('button', { name: policyCopy.createTitle, exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => window.__financeBooksFixture.state.calls
    .some(call => call.path.startsWith('/api/v1/workflows/policy/rules'))), false)
}
const sourceUrl = '/@fs/' + repo.replaceAll('\\', '/') + '/packages/site-agent-browser/src/index.ts'
const evidence = []; const failures = []
let browser; let admin; let completed = false
await mkdir(output, { recursive: true })
const take = async (page, width, name) => {
  const setup = page.getByTestId('finance-books-setup')
  if (!await page.getByRole('dialog').count() && await setup.count()) await setup.scrollIntoViewIfNeeded()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
    width + ' ' + name + ': horizontal overflow')
  await page.screenshot({ path: resolve(output, 'books-' + name + '-' + width + '.png'), fullPage: true })
  evidence.push({ width, name, url: page.url() })
}
try {
  admin = await startAdmin()
  browser = await chromium.launch({ headless: true, executablePath: chromiumPath() })
  await warmAdmin(browser, new URL(base).pathname)
  await warmAdmin(browser, new URL(businessesUrl).pathname + '#/finance/live/cash/suppliers')
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport })
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    try {
      await page.goto(base)
      await chooseAppTab(page, 'accounts')
      await page.getByTestId('finance-books-setup').waitFor({ state: 'detached' })
      await chooseAppTab(page, 'about')
      const setup = page.getByTestId('finance-books-setup')
      await setup.getByText('Synthetic studio books', { exact: false }).waitFor()
      await page.getByRole('heading', { name: 'Xero', exact: true }).first().waitFor()
      assert.equal(await setup.count(), 1)
      await setup.getByText(copy.nativeIndependent, { exact: true }).waitFor()
      const identifiers = setup.locator('details')
      assert.equal(await identifiers.getAttribute('open'), null)
      await take(page, viewport.width, 'ready')
      await identifiers.locator('summary').click()
      await identifiers.getByText('30000000-0000-4000-8000-000000000001', { exact: true }).waitFor()
      await take(page, viewport.width, 'identifiers')
      await identifiers.locator('summary').click()
      await setup.getByRole('button', { name: copy.review, exact: true }).click()
      const checkbox = setup.getByRole('checkbox')
      await checkbox.waitFor()
      assert.equal(await checkbox.isChecked(), false)
      assert.equal(await setup.getByRole('button', { name: copy.save, exact: true }).isEnabled(), false)
      await take(page, viewport.width, 'review')
      await checkbox.check()
      await setup.getByRole('button', { name: copy.save, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      await dialog.getByRole('heading', { name: copy.confirmTitle, exact: true }).waitFor()
      await dialog.getByText(copy.declaration, { exact: true }).waitFor()
      await dialog.getByText(copy.exclusive, { exact: true }).waitFor()
      for (const name of ['Synthetic team', 'Synthetic studio books', 'Xero · This team'])
        await dialog.getByText(name, { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.__financeBooksFixture.state.calls
        .filter(call => call.method === 'PUT').length), 0)
      const privacy = await inspectFinancePrivacy(page, sourceUrl, ['Synthetic studio books',
        'Synthetic team', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001'])
      evidence.push({ width: viewport.width, name: 'confirmation-privacy', disposition: privacy.disposition })
      await take(page, viewport.width, 'declare')
      await dialog.getByRole('button', { name: copy.confirmOwnership, exact: true }).click()
      await setup.getByText(copy.configured, { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.__financeBooksFixture.state.calls
        .filter(call => call.method === 'PUT').length), 1)
      await take(page, viewport.width, 'configured')
      await page.evaluate(() => { window.__financeBooksFixture.state.mode = 'retireRefused' })
      await setup.getByRole('button', { name: copy.retire, exact: true }).click()
      await dialog.getByRole('button', { name: copy.retire, exact: true }).click()
      await setup.getByText(copy.errors.bindingChanged, { exact: true }).waitFor()
      await setup.getByRole('button', { name: copy.checkAgain, exact: true }).click()
      await setup.getByText(copy.configured, { exact: true }).waitFor()
      assert.equal(await dialog.count(), 0)
      assert.equal(await page.evaluate(() => window.__financeBooksFixture.state.calls
        .filter(call => call.path.endsWith('/retire')).length), 1)
      await page.evaluate(() => { window.__financeBooksFixture.state.mode = 'configured' })
      await setup.getByRole('button', { name: copy.retire, exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: copy.retire, exact: true }).click()
      await setup.getByText(copy.retired, { exact: true }).waitFor()
      await take(page, viewport.width, 'retired')
      await page.evaluate(() => window.__financeBooksFixture.signOut())
      await setup.waitFor({ state: 'detached' })
      assert.equal(await setup.count(), 0)
      await page.getByRole('button', { name: /Apps/ }).first().click()
      await page.getByTestId('apps-home').waitFor()
      assert.deepEqual(errors, [])
    } catch (error) {
      await take(page, viewport.width, 'failed-main'); throw error
    } finally { await page.close() }
    const proposal = await browser.newPage({ viewport })
    try {
      await proposal.goto(base + '?mode=proposal')
      const setup = proposal.getByTestId('finance-books-setup')
      await setup.getByRole('heading', { name: copy.requests, exact: true }).waitFor()
      await setup.getByText(copy.requestDeclare, { exact: true }).waitFor()
      await take(proposal, viewport.width, 'paired-request')
      await setup.getByRole('button', { name: copy.reviewRequest, exact: true }).click()
      const checkbox = setup.getByRole('checkbox')
      await checkbox.waitFor()
      assert.equal(await checkbox.isChecked(), false)
      assert.equal(await setup.getByRole('button', { name: copy.save, exact: true }).isEnabled(), false)
      await checkbox.check()
      await setup.getByRole('button', { name: copy.save, exact: true }).click()
      const dialog = proposal.getByRole('dialog')
      await dialog.getByText('Synthetic studio books', { exact: true }).waitFor()
      await dialog.getByRole('button', { name: copy.confirmOwnership, exact: true }).click()
      await setup.getByText(copy.requestStatus.completed, { exact: true }).waitFor()
      await setup.getByText(copy.configured, { exact: true }).waitFor()
      const writes = await proposal.evaluate(() => window.__financeBooksFixture.state.calls
        .filter(call => call.method === 'PUT' || call.path.endsWith('/decision')))
      assert.equal(writes.length, 1)
      assert.equal(writes[0].method, 'POST')
      assert.equal(writes[0].body.exclusiveSalesOwnership, true)
      await take(proposal, viewport.width, 'paired-completed')
    } catch (error) {
      await take(proposal, viewport.width, 'paired-failed'); throw error
    } finally { await proposal.close() }
    for (const mode of ['staleLink', 'teamRefused', 'teamMissing']) {
      const recovery = await browser.newPage({ viewport })
      try {
        await recovery.goto(base + '?mode=' + mode)
        const setup = recovery.getByTestId('finance-books-setup')
        const stale = mode === 'staleLink'
        await setup.getByText(stale ? copy.errors.connectionMissing : copy.errors.unavailable).waitFor()
        assert.equal(await recovery.evaluate(() => window.__financeBooksFixture.state.calls
          .some(call => call.path.startsWith('/api/v1/finance/'))), false)
        assert.equal(await setup.getByRole('button', { name: copy.review, exact: true }).count(), 0)
        await take(recovery, viewport.width, mode)
        if (stale) {
          const picker = setup.getByRole('combobox', { name: copy.connection, exact: true })
          assert.equal(await picker.inputValue(), '')
          await setup.getByRole('button', { name: copy.openAccounts, exact: true }).waitFor()
          await picker.selectOption('20000000-0000-4000-8000-000000000001')
        } else {
          await setup.getByRole('button', { name: copy.checkAgain, exact: true }).click()
        }
        await setup.getByText('Synthetic studio books', { exact: true }).waitFor()
        assert.equal(await recovery.evaluate(() => window.__financeBooksFixture.router.state.location.search), '')
        assert.equal(await recovery.evaluate(() => window.__financeBooksFixture.state.calls
          .some(call => call.method !== 'GET' || call.path.startsWith('/api/v1/finance/proposals/'))), false)
      } finally { await recovery.close() }
    }
    const reasons = { viewDenied: 'viewDenied', adminDenied: 'adminDenied', private: 'connectionMissing',
      missing: 'credentialMissing', rejected: 'credentialRejected', inactive: 'connectionInactive',
      noBooks: 'booksMissing', unauthorized: 'booksNotAuthorized', providerDenied: 'providerDenied', expired: 'preparationExpired' }
    for (const [mode, reason] of Object.entries(reasons)) {
      const state = await browser.newPage({ viewport })
      const errors = []
      state.on('pageerror', error => errors.push(String(error)))
      try {
        await state.goto(base + '?mode=' + mode)
        const setup = state.getByTestId('finance-books-setup')
        await setup.waitFor()
        if (mode === 'expired') await setup.getByRole('button', { name: copy.review, exact: true }).click()
        await setup.getByText(copy.errors[reason], { exact: true }).waitFor()
        if (['viewDenied', 'adminDenied', 'private', 'missing', 'providerDenied', 'expired'].includes(mode))
          await take(state, viewport.width, mode)
        else evidence.push({ width: viewport.width, name: mode, captured: false })
        assert.equal(await setup.getByRole('checkbox').count(), 0)
        if (mode === 'viewDenied') {
          await setup.getByRole('button', { name: copy.accessRules, exact: true }).click()
          await expectPolicyRefusal(state)
        } else if (mode !== 'adminDenied') {
          if (mode !== 'expired') {
            assert.equal(await setup.getByRole('button', { name: copy.accessRules, exact: true }).count(), 0)
            await setup.getByRole('button', { name: copy.openAccounts, exact: true }).click()
            await state.getByRole('tabpanel').and(state.locator('#app-detail-tabpanel-accounts')).waitFor()
            assert.equal(await state.evaluate(() => window.__financeBooksFixture.router.state.location.search),
              '?tab=accounts')
            await chooseAppTab(state, 'about')
            await setup.getByText(copy.errors[reason], { exact: true }).waitFor()
            evidence.push({ width: viewport.width, name: mode + '-accounts-doorway' })
          }
          await state.evaluate(() => { window.__financeBooksFixture.state.mode = 'ready' })
          await setup.getByRole('button', { name: copy.checkAgain, exact: true }).click()
          await setup.getByText('Synthetic studio books', { exact: false }).waitFor()
          assert.equal(await setup.getByRole('checkbox').count(), 0)
          evidence.push({ width: viewport.width, name: mode + '-retry-recovered' })
        }
        assert.deepEqual(errors, [])
      } catch (error) {
        await take(state, viewport.width, mode + '-failed'); throw error
      } finally { await state.close() }
    }
    const sameNames = await browser.newPage({ viewport })
    try {
      await sameNames.goto(base + '?mode=homonyms')
      const setup = sameNames.getByTestId('finance-books-setup')
      const select = setup.getByRole('combobox', { name: copy.connection, exact: true })
      await setup.getByText('Synthetic studio books', { exact: true }).waitFor()
      const options = await select.locator('option').allTextContents()
      assert.ok(options[0].includes('20000000-0000-4000-8000-000000000001'))
      assert.ok(options[1].includes('20000000-0000-4000-8000-000000000002'))
      assert.notEqual(await setup.locator('details').getAttribute('open'), null)
      await take(sameNames, viewport.width, 'homonyms')
      await setup.getByRole('button', { name: copy.review, exact: true }).click()
      await setup.getByRole('checkbox').check()
      await select.selectOption('20000000-0000-4000-8000-000000000002')
      await setup.getByText('30000000-0000-4000-8000-000000000002', { exact: true }).waitFor()
      assert.equal(await setup.getByRole('checkbox').count(), 0)
      await setup.getByRole('button', { name: copy.review, exact: true }).click()
      assert.equal(await setup.getByRole('checkbox').isChecked(), false)
      assert.equal(await sameNames.evaluate(() => window.__financeBooksFixture.state.calls
        .filter(call => call.method === 'PUT').length), 0)
      evidence.push({ width: viewport.width, name: 'homonym-exact-selection', captured: false })
    } catch (error) {
      await take(sameNames, viewport.width, 'homonyms-failed'); throw error
    } finally { await sameNames.close() }
    const policyPage = await browser.newPage({ viewport })
    try {
      const openPolicy = async superAdmin => {
        await policyPage.goto(base + '?mode=viewDenied&role=admin&superAdmin=' + superAdmin)
        await policyPage.getByTestId('finance-books-setup').getByText(copy.errors.viewDenied, { exact: true }).waitFor()
        await policyPage.getByRole('button', { name: copy.accessRules, exact: true }).click()
        await policyPage.getByTestId('policy-home').waitFor()
      }
      await openPolicy(0)
      await expectPolicyRefusal(policyPage)
      await openPolicy(1)
      await policyPage.getByRole('button', { name: policyCopy.createTitle, exact: true }).click()
      const dialog = policyPage.getByRole('dialog')
      await dialog.getByRole('combobox', { name: policyCopy.resourceType }).selectOption('finance_books')
      const action = dialog.getByRole('combobox', { name: policyCopy.actionLabel })
      assert.deepEqual(await action.locator('option').evaluateAll(options => options.map(option => option.value)),
        ['view', 'admin'])
      await action.selectOption('admin')
      await dialog.getByText(policyCopy.financeBooksScope, { exact: true }).waitFor()
      evidence.push({ width: viewport.width, name: 'access-rule-doorway', captured: false })
      await policyPage.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
      assert.equal(await policyPage.evaluate(() => window.__financeBooksFixture.state.calls
        .filter(call => call.method === 'POST').length), 0)
    } catch (error) {
      await take(policyPage, viewport.width, 'access-rule-failed'); throw error
    } finally { await policyPage.close() }
    // A team with two businesses: after switching, suppliers, ledger and bank all ask for the second's books.
    const books = await browser.newPage({ viewport })
    try {
      const errors = []
      books.on('pageerror', error => errors.push(String(error)))
      await books.goto(businessesUrl + '#/finance/live')
      const chip = books.getByTestId('finance-entity-chip-office-1')
      await chip.waitFor({ state: 'attached' })
      if (!await chip.isVisible()) await books.locator('summary').filter({ hasText: 'Business entities' }).click()
      await chip.click()
      await books.locator('[data-testid="finance-entity-chip-office-1"][aria-checked="true"]').waitFor({ state: 'attached' })
      const second = await books.evaluate(() => {
        window.__financeBusinesses.requests.length = 0
        return window.__financeBusinesses.second
      })
      const visit = async (path, endpoint) => {
        await books.evaluate(() => { window.__financeBusinesses.requests.length = 0 })
        await books.goto(businessesUrl + '#' + path)
        await books.waitForFunction(wanted => window.__financeBusinesses.requests
          .some(request => request.split('?')[0] === wanted), endpoint)
        const asked = await books.evaluate(() => window.__financeBusinesses.requests
          .filter(request => /^\/api\/v1\/finance\/(cash|general-ledger|bank-connections|expense-review)/.test(request)))
        for (const request of asked)
          assert.equal(new URL(request, businessesUrl).searchParams.get('entityId'), second, request)
      }
      await visit('/finance/live/cash/suppliers', '/api/v1/finance/cash')
      await books.locator('[data-finance-business="office-1"]').first().waitFor()
      await visit('/finance/live/general-ledger/history', '/api/v1/finance/general-ledger')
      await visit('/finance/live/cash/reconciliation', '/api/v1/finance/cash')
      await books.locator('[data-finance-business="office-1"]').first().waitFor()
      await take(books, viewport.width, 'second-business')
      // The choice survives a reload of a page whose address does not name it.
      await books.reload()
      await books.locator('[data-finance-business="office-1"]').first().waitFor()
      await visit('/finance/live/cash/suppliers', '/api/v1/finance/cash')
      assert.deepEqual(errors, [])
    } catch (error) {
      await take(books, viewport.width, 'second-business-failed'); throw error
    } finally { await books.close() }
  }
  completed = true
} catch (error) { failures.push(error.stack ?? String(error)); throw error }
finally {
  await browser?.close()
  await admin?.stop()
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ revision, hostname: hostname(),
    completed, failures, evidence }, null, 2) + '\n')
}
