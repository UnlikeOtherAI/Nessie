import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { ADMIN_URL, chromiumPath } from '../navigation/lib/config.mjs'

// Adopts root's reserved dev server. This runner never installs, builds or starts services.
const base = process.env.FINANCE_BOOKS_FIXTURE_URL || ADMIN_URL + '/e2e/finance-books/index.html'
const output = process.env.FINANCE_BOOKS_SHOTS_DIR
if (!output) throw Error('Set FINANCE_BOOKS_SHOTS_DIR to a durable directory outside the repository.')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: chromiumPath() })
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport })
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    try {
      await page.goto(base)
      const setup = page.getByTestId('finance-books-setup')
      await setup.getByText('Synthetic studio books', { exact: false }).waitFor()
      assert.equal(await page.getByRole('heading', { name: 'Xero', exact: true }).count(), 1)
      await page.screenshot({ path: resolve(output, 'books-ready-' + viewport.width + '.png'), fullPage: true })
      await setup.getByRole('button', { name: 'Review ownership' }).click()
      const checkbox = setup.getByRole('checkbox')
      assert.equal(await checkbox.isChecked(), false)
      assert.equal(await setup.getByRole('button', { name: 'Save declaration' }).isEnabled(), false)
      await checkbox.check()
      await setup.getByRole('button', { name: 'Save declaration' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      assert.ok((await dialog.textContent()).includes('all relevant sales records'))
      await page.screenshot({ path: resolve(output, 'books-declare-' + viewport.width + '.png'), fullPage: true })
      await dialog.getByRole('button', { name: 'Save declaration' }).click()
      await setup.getByText('Ownership declaration saved.', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.__financeBooksFixture.state.calls
        .filter(call => call.method === 'PUT').length), 1)
      await setup.getByRole('button', { name: 'Retire declaration' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Retire declaration' }).click()
      await setup.getByText('The previous declaration is retired.', { exact: false }).waitFor()
      await page.screenshot({ path: resolve(output, 'books-retired-' + viewport.width + '.png'), fullPage: true })
      await page.evaluate(() => window.__financeBooksFixture.switchPrincipal())
      await setup.waitFor({ state: 'detached' })
      assert.equal(await setup.count(), 0)
      await page.getByRole('button', { name: /Apps/ }).first().click()
      await page.getByTestId('apps-home').waitFor()
      assert.deepEqual(errors, [])
    } finally { await page.close() }
    for (const mode of ['viewDenied', 'adminDenied', 'private', 'missing', 'providerDenied', 'expired']) {
      const state = await browser.newPage({ viewport })
      try {
        await state.goto(base + '?mode=' + mode)
        const setup = state.getByTestId('finance-books-setup')
        await setup.waitFor()
        if (mode === 'expired') await setup.getByRole('button', { name: 'Review ownership' }).click()
        await state.waitForFunction(() => !document.body.textContent.includes('Checking books and access'))
        await state.screenshot({ path: resolve(output, 'books-' + mode + '-' + viewport.width + '.png'), fullPage: true })
        assert.equal(await setup.getByRole('checkbox').count(), 0)
        if (mode === 'viewDenied') {
          await setup.getByRole('button', { name: 'Access rules' }).click()
          await state.getByTestId('policy-home').waitFor()
        }
      } finally { await state.close() }
    }
  }
} finally { await browser.close() }
