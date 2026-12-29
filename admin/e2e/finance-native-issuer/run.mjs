import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hostname } from 'node:os'
import { chromium } from 'playwright-core'
import { prepareLogoPreview } from './logo-preview.mjs'

// Local-only. Parent owns the flagged Vite process and its dependency closure; this runner never starts a server.
const repo = resolve(import.meta.dirname, '../../..')
const target = process.env.FINANCE_NATIVE_ISSUER_SHOTS_DIR
const base = process.env.FINANCE_NATIVE_ISSUER_BASE_URL
const relation = target ? relative(repo, resolve(target)) : ''
if (!target || !isAbsolute(target) || !(relation === '..' || relation.startsWith('..' + sep) || isAbsolute(relation)))
  throw new Error('Set FINANCE_NATIVE_ISSUER_SHOTS_DIR to an absolute external evidence directory')
if (!base || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname))
  throw new Error('Set FINANCE_NATIVE_ISSUER_BASE_URL to the reserved local flagged Vite origin')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const evidence = []; const failures = []; let completed = false
await mkdir(target, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  for (const width of [1280, 390]) for (const state of ['first', 'returning', 'viewOnly', 'denied']) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage(); const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const take = async name => {
      await page.screenshot({ path: resolve(target, width + '-' + state + '-' + name + '.png'), fullPage: true })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      evidence.push({ width, state, name, url: page.url() })
    }
    const selectTab = async name => {
      await page.locator('[role="tab"], button[aria-haspopup="listbox"]').first().waitFor()
      const tab = page.getByRole('tab', { name, exact: true })
      if (await tab.count() > 0) await tab.click()
      else {
        await page.locator('button[aria-haspopup="listbox"]').first().click()
        await page.getByRole('option', { name, exact: true }).click()
      }
    }
    try {
      const checkLogo = state === 'viewOnly' ? await prepareLogoPreview(page) : null
      await page.goto(base + '/e2e/finance-native-issuer/index.html?state=' + state)
      if (state === 'denied') { await page.getByText(/do not have current access/).waitFor(); await take('denied'); continue }
      const legal = page.getByRole('textbox', { name: 'Legal business name', exact: true }); await legal.waitFor()
      assert.equal(await legal.isDisabled(), state === 'viewOnly')
      await take('identity')
      await selectTab('Tax and rules')
      await page.getByText('Country, currency and rules', { exact: true }).waitFor(); await take('tax')
      await selectTab('Numbering'); await take('series')
      if (state === 'viewOnly') {
        assert.equal(await page.getByRole('button', { name: 'Create numbering series', exact: true }).count(), 0)
        await selectTab('Tax and rules')
        await page.getByText('Country, currency and rules', { exact: true }).waitFor()
        await selectTab('Appearance & logo')
        await checkLogo(take)
        assert.deepEqual(errors, [])
        continue
      }
      if (state === 'first') {
        await selectTab('Appearance & logo')
        await page.getByText('No logo uploaded', { exact: true }).waitFor()
      }
      await selectTab('Business details')
      if (state === 'first') assert.equal(await legal.inputValue(), '')
      else await legal.fill('Fixture saved business')
      await page.evaluate(() => window.__issuerFixture.loseResponse())
      await page.getByRole('button', { name: 'Save issuer details', exact: true }).click()
      await page.getByText(/outcome could not be confirmed/).waitFor(); await take('lost-response')
      await page.evaluate(() => window.__issuerFixture.actions({ configure: false, createSeries: false }))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.getByRole('button', { name: 'Save issuer details', exact: true }).waitFor({ state: 'detached' })
      await page.getByRole('button', { name: 'Check original outcome', exact: true }).click()
      await page.getByText('Recorded by Finance.', { exact: true }).first().waitFor(); await take('recovered-view-only')
      await page.getByRole('button', { name: 'Recent requests on this device' }).click()
      const row = page.getByText('Issuer details request', { exact: true }).locator('..')
      await row.getByText('Recorded by Finance.', { exact: true }).waitFor()
      assert.deepEqual(await row.locator('p').allTextContents(), [
        'Issuer details request', ...(state === 'first' ? [] : ['Fixture saved business']), 'Recorded by Finance.',
      ])
      assert.equal(await page.evaluate(() => window.__issuerFixture.receipts.size), 1)
      assert.equal(await page.evaluate(() => window.__issuerFixture.writes.length), 1)
      assert.deepEqual(errors, [])
    } catch (error) { failures.push({ width, state, message: String(error) }); throw error }
    finally { await context.close() }
  }
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const copy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales', locale, 'financeNativeIssuer.json'), 'utf8'))
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } })
    const page = await context.newPage()
    try {
      await page.goto(base + '/e2e/finance-native-issuer/index.html?locale=' + locale)
      const input = page.getByRole('textbox', { name: copy.fields.legalName, exact: true }); await input.waitFor()
      const control = (role, label) => page.getByRole(role, { name: label.replace('{{number}}', '1'), exact: true })
      for (const group of [copy.registrations, copy.taxRegistrations]) {
        await control('button', group.add).click()
      }
      await control('textbox', copy.registrations.scheme).fill('Company')
      await control('textbox', copy.registrations.value).fill('12345678')
      await control('textbox', copy.taxRegistrations.scheme).fill('VAT')
      const taxNumber = control('textbox', copy.taxRegistrations.value)
      await taxNumber.fill('GB999999973')
      await control('button', copy.registrations.remove).click()
      assert.equal(await control('textbox', copy.registrations.value).count(), 0)
      assert.equal(await taxNumber.inputValue(), 'GB999999973')
      await control('button', copy.taxRegistrations.remove).click()
      assert.equal(await taxNumber.count(), 0)
      assert.equal(await page.evaluate(() => window.__issuerFixture.writes.length), 0)
      await page.evaluate(() => { document.documentElement.style.zoom = '2' })
      await input.focus(); await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      assert.equal((await page.locator('body').innerText()).includes('financeNativeIssuer:'), false)
      await page.screenshot({ path: resolve(target, '390-zoom-' + locale + '.png'), fullPage: true })
      evidence.push({ locale, name: 'phone-zoom-keyboard', url: page.url() })
    } finally { await context.close() }
  }
  completed = true
} finally {
  await browser.close()
  await writeFile(resolve(target, 'evidence.json'), JSON.stringify({ revision, host: hostname(),
    fixture: 'synthetic-native-issuer-local-v1', completed, evidence, failures }, null, 2))
}
