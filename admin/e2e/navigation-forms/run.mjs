import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const selectedSurface = process.argv.find((arg) => arg.startsWith('--surface='))?.slice('--surface='.length)
const productSurfaces = ['sprint', 'custom-app', 'pricing']
if (selectedSurface && !['policy', 'news', 'security', 'all-products', ...productSurfaces].includes(selectedSurface)) {
  throw new Error('Unknown surface')
}
const captureBaseline = process.argv.includes('--before')

await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const artifacts = process.env.NESSIE_FORMS_ARTIFACTS_DIR ?? resolve('e2e/screenshots/navigation-forms')
await mkdir(artifacts, { recursive: true })
const errors = []
const captureProductForm = async (page, surface, width) => {
  const fixtureSurface = surface === 'sprint' ? 'backlog' : surface
  await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=${fixtureSurface}`)
  let form
  if (surface === 'sprint') {
    await page.getByRole('button', { name: 'Add sprint', exact: true }).click()
    const dialog = page.getByRole('dialog')
    form = dialog.locator('form')
    await form.getByLabel('Sprint name').waitFor()
  } else {
    form = page.getByRole('dialog').locator('form')
    await form.waitFor()
  }

  if (surface === 'sprint') {
    await form.evaluate((element) => element.requestSubmit())
    const field = form.getByLabel('Sprint name')
    if (!captureBaseline) {
      assert.equal(await form.evaluate((element) => element.noValidate), true)
      await form.getByRole('alert').first().waitFor()
      assert.equal(await field.getAttribute('aria-invalid'), 'true')
      assert.ok(await field.getAttribute('aria-describedby'))
      assert.equal(await page.evaluate(() => window.formsFixture.calls
        .some((call) => typeof call !== 'string' && call.path.endsWith('/iterations'))), false)
    }
    await page.screenshot({ path: resolve(artifacts,
      `sprint-empty-${captureBaseline ? 'before' : 'after'}-${width}.png`), fullPage: true })
  } else if (surface === 'custom-app') {
    const field = form.getByLabel('App address')
    const invalidAddress = form.getByRole('alert').filter({ hasText: 'Paste the full HTTPS address from the app provider.' })
    const name = form.getByLabel('Name', { exact: false })
    await name.fill('Support tools')
    await field.fill('not a valid URL')
    await form.evaluate((element) => element.requestSubmit())
    if (!captureBaseline) {
      assert.equal(await form.evaluate((element) => element.noValidate), true)
      await invalidAddress.waitFor()
      assert.equal(await form.getByRole('alert').count(), 1)
      assert.equal(await name.inputValue(), 'Support tools')
      assert.equal(await field.getAttribute('aria-invalid'), 'true')
      assert.ok(await field.getAttribute('aria-describedby'))
      assert.equal(await page.evaluate(() => window.formsFixture.calls
        .filter((call) => typeof call !== 'string' && call.path === '/api/v1/integrations/apps/custom').length), 1)
      assert.equal((await page.evaluate(() => window.formsFixture.saved())).customApps, 0,
        'a rejected URL does not create a custom app')
    } else {
      assert.equal(await page.evaluate(() => window.formsFixture.calls
        .some((call) => typeof call !== 'string' && call.path === '/api/v1/integrations/apps/custom')), false)
    }
    await page.screenshot({ path: resolve(artifacts,
      `custom-app-invalid-url-${captureBaseline ? 'before' : 'after'}-${width}.png`), fullPage: true })
    if (!captureBaseline) {
      await field.fill('xx')
      await invalidAddress.waitFor({ state: 'detached' })
      await form.getByRole('button', { name: 'Add app' }).click()
      await invalidAddress.waitFor()
      assert.equal(await form.getByRole('alert').count(), 1)
      assert.equal(await field.inputValue(), 'xx')
      await field.fill('')
      await form.getByRole('button', { name: 'Add app' }).click()
      await form.getByRole('alert').filter({ hasText: 'Enter the app address.' }).waitFor()
      assert.equal(await page.evaluate(() => window.formsFixture.calls
        .filter(call => typeof call !== 'string' && call.path === '/api/v1/integrations/apps/custom').length), 2)
    }
  } else {
    const provider = form.getByLabel('Provider')
    const pattern = form.getByLabel('Model pattern')
    await form.evaluate((element) => element.requestSubmit())
    await form.getByRole('alert').first().waitFor()
    if (!captureBaseline) {
      await form.getByRole('alert').first().waitFor()
      assert.equal(await provider.getAttribute('aria-invalid'), 'true')
      assert.ok(await provider.getAttribute('aria-describedby'))
      assert.equal(await pattern.getAttribute('aria-invalid'), 'true')
      assert.ok(await pattern.getAttribute('aria-describedby'))
      assert.equal(await page.evaluate(() => window.formsFixture.calls
        .some((call) => typeof call !== 'string' && call.path === '/api/v1/billing-platform/ledger/tokens/pricing')), false)
    }
    await page.screenshot({ path: resolve(artifacts,
      `pricing-required-${captureBaseline ? 'before' : 'after'}-${width}.png`), fullPage: true })
    await provider.fill('fixture-provider')
    await pattern.fill('fixture-model')
    await form.getByLabel('Input $/M').fill('-1')
    await form.evaluate((element) => element.requestSubmit())
    if (!captureBaseline) {
      const rate = form.getByLabel('Input $/M')
      await form.locator('input[aria-invalid="true"]').first().waitFor()
      assert.equal(await rate.getAttribute('aria-invalid'), 'true')
      assert.ok(await rate.getAttribute('aria-describedby'))
      assert.equal(await page.evaluate(() => window.formsFixture.calls
        .some((call) => typeof call !== 'string' && call.path === '/api/v1/billing-platform/ledger/tokens/pricing')), false)
    }
    await page.screenshot({ path: resolve(artifacts,
      `pricing-invalid-rate-${captureBaseline ? 'before' : 'after'}-${width}.png`), fullPage: true })
  }
}
try {
  const viewports = selectedSurface ? [[390, 844], [1280, 800]] : [[390, 844], [820, 1180], [1440, 1000]]
  for (const [width, height] of viewports) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000 })
    const page = await context.newPage()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    page.on('pageerror', (error) => errors.push(String(error)))
    if (selectedSurface === 'all-products' || (selectedSurface && productSurfaces.includes(selectedSurface))) {
      for (const surface of selectedSurface === 'all-products' ? productSurfaces : [selectedSurface]) {
        await captureProductForm(page, surface, width)
      }
      await context.close()
      continue
    }
    for (const surface of ['policy', 'news', 'security'].filter((value) => !selectedSurface || value === selectedSurface)) {
      await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=${surface}${surface === 'news' ? '&tab=news' : ''}`)
      const footer = page.locator('.admin-page-footer')
      if (surface === 'news' && !captureBaseline) {
        await footer.getByLabel('Items per page').selectOption('25')
        await footer.getByRole('button', { name: 'Next page' }).click()
        const article = page.getByText('Article 26', { exact: true })
        await article.click()
        const editor = page.getByRole('dialog', { name: 'Edit article' })
        await editor.waitFor()
        assert.equal(await editor.getByLabel('Header').inputValue(), 'Article 26')
        await article.waitFor()
        await page.reload()
        await editor.waitFor()
        assert.equal(await editor.getByLabel('Header').inputValue(), 'Article 26')
        await article.waitFor()
        const direct = new URL(page.url())
        direct.searchParams.delete('tab')
        direct.searchParams.set('newsRead', 'fail')
        await page.goto(direct.href)
        const retry = page.getByRole('button', { name: 'Retry', exact: true })
        await retry.click()
        await editor.waitFor()
        const header = editor.getByLabel('Header')
        assert.equal(await header.inputValue(), 'Article 26', 'a bare article ID selects News after Retry')
        await header.fill('Uncommitted edit')
        await page.evaluate(() => window.formsFixture.refreshAnnouncements(503))
        await page.getByText('Announcements could not be loaded.').waitFor()
        assert.equal(await header.inputValue(), 'Uncommitted edit', 'a temporary outage keeps the editor')
        await page.evaluate(() => window.formsFixture.refreshAnnouncements(403))
        await editor.waitFor({ state: 'hidden' })
        await page.evaluate(() => window.formsFixture.refreshAnnouncements(503))
        await retry.waitFor()
        assert.equal(await editor.count(), 0, 'another outage cannot restore a refused article')
        await retry.click()
        await editor.waitFor()
        assert.equal(await header.inputValue(), 'Article 26', 'after access returns the editor reads the saved version')
        assert.equal(await page.evaluate(() => window.formsFixture.calls.filter((call) => typeof call !== 'string').length), 0)
        await editor.locator('form').getByRole('button', { name: 'Close', exact: true }).click()
        await editor.waitFor({ state: 'hidden' })
        assert.equal(new URL(page.url()).searchParams.get('tab'), 'news')
        assert.equal(new URL(page.url()).searchParams.has('article'), false)
        await footer.getByText('Page 2 of 2', { exact: true }).waitFor()
        await article.waitFor()
      }
      await footer.getByLabel('Items per page').selectOption('10')
      await footer.getByText('Page 1 of 4', { exact: true }).waitFor()
      await footer.getByRole('button', { name: 'Next page' }).click()
      await footer.getByText('Page 2 of 4', { exact: true }).waitFor()
      await footer.getByRole('button', { name: 'Previous page' }).click()
      await footer.getByText('Page 1 of 4', { exact: true }).waitFor()
      const geometry = await page.evaluate(() => ({
        footer: document.querySelector('.admin-page-footer').getBoundingClientRect().bottom,
        width: document.documentElement.scrollWidth,
      }))
      assert.ok(Math.abs(geometry.footer - height) < 2, JSON.stringify(geometry))
      assert.ok(geometry.width <= width, JSON.stringify(geometry))
      await page.screenshot({ path: resolve(artifacts, `${surface}-${width}.png`), fullPage: true })
      const opener = surface === 'policy' ? 'Create rule' : surface === 'news' ? 'New article' : 'Change password'
      if (surface === 'news' && !captureBaseline) {
        await footer.getByRole('button', { name: 'Next page' }).click()
        await footer.getByText('Page 2 of 4', { exact: true }).waitFor()
      }
      await page.getByRole('button', { name: opener, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      if (surface === 'security') {
        const passwords = dialog.locator('input[type="password"]')
        const current = passwords.nth(0)
        const next = passwords.nth(1)
        const confirm = passwords.nth(2)
        if (!captureBaseline) {
          await dialog.getByRole('button', { name: 'Change password', exact: true }).click()
          await dialog.getByText('Enter your current password.', { exact: true }).waitFor()
          await dialog.getByText('At least 8 characters', { exact: true }).waitFor()
          await dialog.getByText('Required', { exact: true }).waitFor()
          for (const field of [current, next, confirm]) {
            assert.equal(await field.getAttribute('aria-invalid'), 'true')
            assert.ok(await field.getAttribute('aria-describedby'))
          }
          assert.equal(await page.evaluate(() => window.formsFixture.calls
            .some((call) => typeof call !== 'string' && call.path === '/api/auth/password')), false)
        }
        await page.screenshot({ path: resolve(artifacts,
          `security-validation-${captureBaseline ? 'before' : 'after'}-${width}.png`), fullPage: true })
      }
      if (surface === 'news') {
        await dialog.getByLabel('Header', { exact: false }).fill('Verified article')
        await dialog.getByLabel('Text', { exact: false }).fill('Retained article body after failed write')
      } else if (surface === 'security') {
        await dialog.locator('input[type="password"]').nth(0).fill('fixture-old')
        await dialog.locator('input[type="password"]').nth(1).fill('fixture-new-long')
        await dialog.locator('input[type="password"]').nth(2).fill('fixture-new-long')
      }
      await page.waitForTimeout(250)
      await page.screenshot({ path: resolve(artifacts, `${surface}-dialog-${width}.png`), fullPage: true, animations: 'disabled' })
      const submit = surface === 'policy' ? 'Create rule' : surface === 'news' ? 'Create article' : 'Change password'
      await dialog.getByRole('button', { name: submit, exact: true }).click()
      await dialog.getByRole('alert').waitFor()
      assert.equal(await dialog.isVisible(), true)
      assert.equal((await page.evaluate(() => window.formsFixture.saved())).rules, 31)
      await page.evaluate(() => window.formsFixture.allowWrite())
      await dialog.getByRole('button', { name: submit, exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      if (surface === 'policy') assert.equal((await page.evaluate(() => window.formsFixture.saved())).rules, 32)
      if (surface === 'news') {
        assert.equal((await page.evaluate(() => window.formsFixture.saved())).articles[0], 'Verified article')
        if (!captureBaseline) await page.getByText('Verified article', { exact: true }).waitFor()
      }
      if (surface === 'security') {
        if (selectedSurface === 'security') {
          await page.screenshot({ path: resolve(artifacts, `security-complete-${width}.png`), fullPage: true })
        } else {
          await page.getByRole('tab', { name: 'Programs signed in as you' }).click()
          await footer.getByText('Page 1 of 1', { exact: true }).waitFor()
          await page.screenshot({ path: resolve(artifacts, `security-programs-${width}.png`), fullPage: true })
        }
      }
    }
    if (selectedSurface) { await context.close(); continue }
    await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=backlog`)
    await page.getByRole('button', { name: 'Add sprint', exact: true }).click()
    const sprintDialog = page.getByRole('dialog')
    await sprintDialog.getByLabel('Sprint name', { exact: false }).fill('Verified sprint')
    await sprintDialog.getByRole('button', { name: 'Add sprint', exact: true }).click()
    await sprintDialog.getByRole('alert').waitFor()
    assert.equal(await sprintDialog.getByLabel('Sprint name', { exact: false }).inputValue(), 'Verified sprint')
    await page.waitForTimeout(250)
    await page.screenshot({ path: resolve(artifacts, `backlog-dialog-${width}.png`), fullPage: true, animations: 'disabled' })
    await page.evaluate(() => window.formsFixture.allowWrite())
    await sprintDialog.getByRole('button', { name: 'Add sprint', exact: true }).click()
    await sprintDialog.waitFor({ state: 'hidden' })
    await page.getByText('Verified sprint', { exact: true }).waitFor()
    await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=replies`)
    await page.getByText('Selected team', { exact: true }).waitFor()
    await page.getByText('Selected reply', { exact: true }).waitFor()
    assert.equal(await page.getByText('Foreign first', { exact: true }).count(), 0)
    assert.equal(await page.getByText('Foreign space', { exact: true }).count(), 0)
    await page.locator('.admin-page-footer').getByRole('button').click()
    await page.getByText('More selected reply', { exact: true }).waitFor()
    assert.equal(await page.locator('.admin-page-footer').count(), 0)
    await page.screenshot({ path: resolve(artifacts, `replies-${width}.png`), fullPage: true })
    if (!selectedSurface) {
      for (const surface of productSurfaces) await captureProductForm(page, surface, width)
    }
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(`Navigation forms passed; screenshots: ${artifacts}`)
} finally { await browser.close(); await stopProcess(admin) }
