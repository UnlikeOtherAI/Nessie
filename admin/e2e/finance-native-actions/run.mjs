import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hostname } from 'node:os'
import { chromium } from 'playwright-core'
import { createCommsPage } from '../comms/page.mjs'
import { createFinanceDraftFixture } from '../finance-drafts/fixtures.mjs'

if (process.env.CI) throw new Error('Native Finance UI evaluations are local-only')
const fixtureUrl = process.env.FINANCE_NATIVE_ACTIONS_FIXTURE_URL
if (!fixtureUrl || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(fixtureUrl).hostname))
  throw new Error('Set FINANCE_NATIVE_ACTIONS_FIXTURE_URL to the explicitly enabled local fixture entry')
const repo = resolve(import.meta.dirname, '../../..')
const target = process.env.FINANCE_NATIVE_ACTIONS_SHOTS_DIR
const relation = target ? relative(repo, resolve(target)) : ''
if (!target || !isAbsolute(target) || !(relation === '..' || relation.startsWith('..' + sep) || isAbsolute(relation)))
  throw new Error('Set FINANCE_NATIVE_ACTIONS_SHOTS_DIR to an absolute directory outside the checkout')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const evidence = []; const failures = []
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
await mkdir(target, { recursive: true })
try {
  for (const width of [1280, 390]) {
    for (const kind of ['invoice', 'credit']) {
      for (const [scenario, country] of [['blank', 'GB'], ['source-review', 'GB'], ['refused', 'GB'],
        ['recover', 'GB'], ['denied', 'GB'], ['mismatch', 'GB'], ['source-review', 'CZ']]) {
        const { page, context } = await createCommsPage(browser, createFinanceDraftFixture(), width, 900)
        const errors = []; page.on('pageerror', error => errors.push(String(error)))
        const url = new URL(fixtureUrl); url.searchParams.set('nativeCase', scenario); url.searchParams.set('country', country)
        const shot = async name => {
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
          const path = resolve(target, [width, kind, country, scenario, name].join('-') + '.png')
          await page.screenshot({ path, fullPage: true }); evidence.push({ width, kind, scenario, country, name, path })
        }
        try {
          await page.goto(url.href)
          await page.locator('[data-native-actions-fixture]').waitFor()
          await page.getByRole('button', { name: scenario === 'recover' ? 'Continue review'
            : kind === 'invoice' ? 'Review saved invoice' : 'Review credit note', exact: true })
            .nth(scenario === 'recover' && kind === 'credit' ? 1 : 0).click()
          const dialog = page.getByRole('dialog', { name: kind === 'invoice' ? 'Review invoice' : 'Review credit note',
            exact: true }); await dialog.waitFor()
          if (scenario === 'blank') { await shot('first-time'); continue }
          if (scenario === 'denied') {
            await dialog.getByText(/The original source could not be read/).waitFor(); await shot('denied'); continue
          }
          if (scenario === 'recover') {
            await dialog.getByRole('button', { name: 'Check original outcome', exact: true }).click()
            await dialog.getByRole('button', { name: 'Open recorded document', exact: true }).waitFor()
            await shot('recovered'); continue
          }
          await dialog.getByText('Original Debtor Ltd', { exact: true }).waitFor(); await shot('returning')
          for (let n = 0; n < (kind === 'invoice' ? 2 : 1); n++)
            await dialog.getByRole('button', { name: 'Next', exact: true }).click()
          await dialog.getByRole('button', { name: 'Check these facts', exact: true }).click()
          if (scenario === 'refused') {
            await dialog.getByText(/The review could not be checked/).waitFor(); await shot('refused'); continue
          }
          if (scenario === 'mismatch') {
            await dialog.getByText(/The response does not match/).waitFor(); await shot('mismatch'); continue
          }
          await dialog.getByText(kind === 'invoice' ? 'Amounts to review' : 'Net reductions entered',
            { exact: true }).waitFor(); await shot('source-reviewed')
          assert.equal(await dialog.getByRole('button', { name: /^Issue / }).count(), 0)
        } catch (error) { failures.push({ width, kind, scenario, country, error: String(error), errors }) }
        finally { if (errors.length) failures.push({ width, kind, scenario, country, errors }); await context.close() }
      }
    }
  }
} finally {
  await browser.close()
  await writeFile(resolve(target, 'result.json'), JSON.stringify({ host: hostname(), revision,
    environment: 'local synthetic fixture, headless Chromium', evidence, failures }, null, 2))
}
assert.ok(evidence.length, 'No selected UI case executed')
assert.deepEqual(failures, [])
